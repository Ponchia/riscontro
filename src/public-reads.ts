import type { Resource } from './config.js';
import { RiscontroError } from './errors.js';
import type { DateRange } from './time.js';

const maxEntry = 512 * 1024;
const maxBytes = 4 * 1024 * 1024;
const maxJobs = 128;
const maxAgeMs = 60_000;

type Page = { request: string; bytes: Uint8Array };
type Saved = { pages: Page[]; size: number; expires: number };

/** Logical key for admission only. Every actual request must match too.
 * Local resource IDs and mappings never travel between installations. */
export function publicReadKey(resource: Resource, group: string, window: DateRange) {
  const prefix = [resource.provider, group];
  switch (resource.provider) {
    case 'npm':
      return JSON.stringify([...prefix, resource.package, group === 'downloads' ? window : null]);
    case 'github':
      return ['repository', 'releases'].includes(group)
        ? JSON.stringify([...prefix, resource.repository, resource.repositoryId])
        : undefined;
    case 'pypi':
      return JSON.stringify([...prefix, resource.package]);
    case 'artifacthub':
      return JSON.stringify([...prefix, resource.packageId]);
    case 'dockerhub':
      return JSON.stringify([...prefix, resource.repository]);
    default:
      return undefined;
  }
}

function requestKey(url: string, init: RequestInit) {
  const target = new URL(url);
  if (
    (init.method ?? 'GET') !== 'GET' ||
    init.body ||
    target.username ||
    target.password ||
    target.hash ||
    (init.credentials !== undefined && init.credentials !== 'omit')
  )
    return;
  const headers = new Headers(init.headers);
  if (target.origin === 'https://api.github.com') {
    if (!/^\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/releases)?$/.test(target.pathname)) return;
    if (
      target.search &&
      !(
        target.pathname.endsWith('/releases') &&
        /^\?per_page=100&page=[1-9]\d*$/.test(target.search)
      )
    )
      return;
    if (
      [...headers.keys()].some((k) => !['accept', 'x-github-api-version', 'user-agent'].includes(k))
    )
      return;
  } else {
    if ([...headers.keys()].length) return;
    // The transport already limits PyPI, Artifact Hub and Docker Hub paths.
    // npm has two public reads, both without a query string.
    if (target.origin === 'https://api.npmjs.org') {
      if (
        target.search ||
        !/^\/(?:downloads\/range\/\d{4}-\d\d-\d\d:\d{4}-\d\d-\d\d\/[^/]+|versions\/[^/]+\/last-week)$/.test(
          target.pathname,
        )
      )
        return;
    } else if (
      !['https://pypistats.org', 'https://artifacthub.io', 'https://hub.docker.com'].includes(
        target.origin,
      )
    )
      return;
  }
  return JSON.stringify([url, [...headers.entries()]]);
}

/** One job records a bounded sequence of public response bodies or replays
 * one previously published sequence. The collector re-parses and validates
 * each page for the receiving owner's own window, identity and row limits. */
export class PublicReadJob {
  private cursor = 0;
  private recorded: Saved | undefined;
  constructor(
    private readonly existing: Saved | undefined,
    private readonly now: number,
  ) {
    if (!existing) this.recorded = { pages: [], size: 0, expires: now + maxAgeMs };
  }
  get replaying() {
    return !!this.existing;
  }
  get reused() {
    return this.cursor;
  }
  replay(url: string, init: RequestInit) {
    if (!this.existing) return;
    const page = this.existing.pages[this.cursor];
    if (!page || page.request !== requestKey(url, init))
      throw new RiscontroError('CONFLICT', 'Public request changed during replay.');
    this.cursor++;
    return page.bytes;
  }
  record(url: string, init: RequestInit, response: Response, bytes: Uint8Array) {
    const entry = this.recorded;
    if (!entry) return;
    const request = requestKey(url, init);
    const headers = response.headers;
    const control = headers.get('cache-control') ?? '';
    const age = Number(headers.get('age') ?? 0);
    const date = Date.parse(headers.get('date') ?? '');
    const elapsed = Number.isFinite(date)
      ? Math.max(age, Math.ceil((this.now - date) / 1000))
      : age;
    const size = bytes.byteLength + (request?.length ?? 0) * 2;
    if (
      response.status !== 200 ||
      !request ||
      entry.size + size > maxEntry ||
      headers.has('set-cookie') ||
      headers.has('content-range') ||
      headers.get('vary')?.includes('*') ||
      /no-store|private|no-cache/i.test(control) ||
      !Number.isSafeInteger(age) ||
      age < 0
    ) {
      this.recorded = undefined;
      return;
    }
    for (const directive of control.split(',')) {
      if (!/^\s*(?:max-age|s-maxage)\b/i.test(directive)) continue;
      const seconds = Number(/^\s*(?:max-age|s-maxage)\s*=\s*"?(\d+)"?\s*$/i.exec(directive)?.[1]);
      if (!Number.isSafeInteger(seconds) || seconds <= elapsed) {
        this.recorded = undefined;
        return;
      }
      entry.expires = Math.min(entry.expires, this.now + (seconds - elapsed) * 1000);
    }
    if (headers.has('expires')) {
      const expires = Date.parse(headers.get('expires')!);
      if (!Number.isFinite(expires) || expires <= this.now) {
        this.recorded = undefined;
        return;
      }
      entry.expires = Math.min(entry.expires, expires);
    }
    entry.pages.push({ request, bytes });
    entry.size += size;
  }
  completed() {
    return this.recorded?.pages.length ? this.recorded : undefined;
  }
}

/** Private to one invocation. Never persist provider payloads or refresh
 * the expiry when another installation uses a result. */
export class PublicReadPool {
  private entries = new Map<string, Saved>();
  private bytes = 0;
  constructor(private readonly clock: () => Date) {}
  get size() {
    return this.entries.size;
  }
  start(key: string) {
    const now = this.clock().getTime();
    const entry = this.entries.get(key);
    if (entry && entry.expires <= now) this.remove(key);
    return new PublicReadJob(this.entries.get(key), now);
  }
  private remove(key: string) {
    const entry = this.entries.get(key);
    if (entry) this.bytes -= entry.size;
    this.entries.delete(key);
  }
  publish(key: string, job: PublicReadJob) {
    const entry = job.completed();
    if (!entry || entry.expires <= this.clock().getTime()) return;
    this.remove(key);
    while (this.entries.size >= maxJobs || this.bytes + entry.size > maxBytes)
      this.remove(this.entries.keys().next().value!);
    this.entries.set(key, entry);
    this.bytes += entry.size;
  }
}
