import { createHash } from 'node:crypto';
import type { Config, Project } from './config.js';
import { discussionPosts, discussionSearch } from './collectors/discussions.js';
import { reviewedPosts } from './collectors/reviewed-posts.js';
import { RiscontroError, invariant } from './errors.js';
import { HttpClient, type Fetcher } from './http.js';
import type { Annotation } from './model.js';
import { privateJson } from './private-input.js';
import { SqliteDriver } from './storage/sqlite.js';
import { Store } from './storage/store.js';
import { dateInZone, day } from './time.js';
import { stackRead } from './stack-quota.js';
import { historyPrefix, updateReadings } from './growth-records.js';
import {
  canReviewPost,
  discussionChange,
  describeChange,
  type DiscussionChange,
} from './discussion-changes.js';

interface Options {
  source?: string;
  tag?: string;
  account?: string;
  resource?: string;
  input?: string;
  fetch?: boolean;
  apply?: boolean;
  forget?: string;
  only?: string;
  'quota-root'?: string;
  'observed-on'?: string;
}
const bytes = 2 * 1024 * 1024;
const maximum = 500;
const guidance =
  'Partial discovery only. Check the original discussion. Changes around a post do not establish cause.';
function belongs(project: Project, resource: string, date: string) {
  return project.resources.some(
    (b) =>
      b.resource === resource &&
      (!b.effectiveFrom || b.effectiveFrom <= date) &&
      (!b.effectiveTo || b.effectiveTo >= date),
  );
}
function mappedResource(config: Config, project: Project, options: Options) {
  const resource = config.resources.find((r) => r.id === options.resource);
  if (!resource || !project.resources.some((b) => b.resource === resource.id))
    throw new RiscontroError('CONFIG', 'Choose a resource mapped to this project.');
  return resource;
}
export function prepareSearch(config: Config, project: Project, options: Options) {
  const resource = mappedResource(config, project, options);
  if (
    !options.account &&
    !options.tag &&
    project.resources.some((b) => b.resource === resource.id && b.scope)
  )
    throw new RiscontroError('CONFIG', 'Select an unscoped resource to match public links.');
  const search = discussionSearch(resource, options);
  if (options.fetch && (!resource.enabled || config.demo))
    throw new RiscontroError(
      'CONFIG',
      'Live search requires an enabled resource outside the demo.',
    );
  return { project, resource, search };
}

type Plan = ReturnType<typeof prepareSearch>;

export async function readDiscussionPage(
  config: Config,
  search: Plan['search'],
  now: Date,
  fetcher?: Fetcher,
  input?: string,
  reserve?: () => void,
  quotaRoot?: string,
) {
  const http = new HttpClient(
    fetcher,
    config.settings.requestTimeoutMs,
    undefined,
    bytes,
    1,
    false,
    reserve,
  );
  const data =
    input !== undefined
      ? await privateJson(input, bytes)
      : search.source === 'stack-overflow'
        ? await stackRead(quotaRoot, search.url, () => http.json(search.url))
        : await http.json(search.url);
  const result = discussionPosts(data, search, now, config.settings.maxRows);
  return { ...result, requests: http.requests };
}

export function discussionEntries(
  { project, resource, search }: Pick<Plan, 'project' | 'resource'> & Partial<Pick<Plan, 'search'>>,
  result: ReturnType<typeof discussionPosts> | ReturnType<typeof reviewedPosts>,
  now: Date,
  live: boolean,
  observedOn?: string,
) {
  const posts: Annotation[] = [];
  for (const post of result.posts) {
    if (!belongs(project, resource.id, post.date)) continue;
    const target = 'target' in post ? post.target : search?.target;
    invariant(target, 'Missing discussion match label.');
    const fingerprint = createHash('sha256').update(post.url).digest('hex');
    const title = [
      post.label,
      target,
      ...post.counts,
      observedOn ? 'Reviewed ' + observedOn : live ? 'Checked ' + dateInZone(now) : 'Saved file',
    ].join(' · ');
    invariant(title.length <= 160, 'Discussion summary exceeds its storage limit.');
    posts.push({
      id: 'mention:' + project.id + ':' + fingerprint,
      resourceId: resource.id,
      date: post.date,
      kind: 'note',
      title,
      url: post.url,
    });
  }
  return posts;
}

async function checkDiscussionConfig(store: Store, expected: Config) {
  const raw = await store.getSetting('config');
  const canonical = JSON.stringify(expected);
  if (raw !== canonical && JSON.stringify(await store.getConfig()) !== canonical)
    throw new RiscontroError(
      'CONFLICT',
      'Configuration differs from the installation. Preview the search again.',
    );
}

export async function discussionConfig(path: string, expected?: Config) {
  const read = new SqliteDriver(path, { readOnly: true });
  try {
    const store = new Store(read);
    if ((await store.getSetting('schema_version')) !== '1')
      throw new RiscontroError('CONFIG', 'Use a registered SQLite installation.');
    if (expected) {
      await checkDiscussionConfig(store, expected);
      return expected;
    }
    const registered = await store.getConfig();
    if (!registered) throw new RiscontroError('CONFIG', 'Use a registered SQLite installation.');
    return registered;
  } finally {
    read.close();
  }
}

/** Uses the existing private timeline. The project prefix prevents a
 * discussion on a shared resource from appearing on a different project. */
export async function mentions(
  path: string,
  projectId: string,
  options: Options,
  now: Date,
  expected?: Config,
  fetcher?: Fetcher,
) {
  const observedOn = options['observed-on'];
  const offline = options.source === 'linkedin' || options.source === 'reviewed';
  if (
    observedOn !== undefined &&
    (!offline ||
      !options.input ||
      options.fetch ||
      options.account !== undefined ||
      options.tag !== undefined ||
      day(observedOn) > dateInZone(now))
  )
    throw new RiscontroError(
      'CONFIG',
      'Use --observed-on for reviewed links with a UTC day no later than today.',
    );
  const searching = !!(
    options.source ||
    options.resource ||
    options.tag ||
    options.account ||
    options.input ||
    options.fetch
  );
  if (options.forget && searching)
    throw new RiscontroError('CONFIG', 'Forget a single discussion separately from search.');
  if (options['quota-root'] && (!options.fetch || options.source !== 'stack-overflow'))
    throw new RiscontroError('CONFIG', 'Use --quota-root only for a live Stack Overflow search.');
  if (!searching && !options.forget && options.apply)
    throw new RiscontroError('CONFIG', 'Select a search or --forget before applying.');
  if (searching && !!options.input === !!options.fetch)
    throw new RiscontroError(
      'CONFIG',
      'Choose a saved response with --input or explicitly allow a public search with --fetch.',
    );
  const prefix = 'mention:' + projectId + ':';
  if (
    options.only &&
    (!searching ||
      !options.only.startsWith(prefix) ||
      !/^[a-f0-9]{64}$/.test(options.only.slice(prefix.length)))
  )
    throw new RiscontroError('CONFIG', 'Use --only with a search and an ID from its preview.');
  if (
    options.forget &&
    (!options.forget.startsWith(prefix) ||
      !/^[a-f0-9]{64}$/.test(options.forget.slice(prefix.length)))
  )
    throw new RiscontroError('CONFIG', 'Choose a discussion ID from this project.');
  // Require an existing installation even when applying. Do not initialize
  // or migrate a database in order to discover a public post.
  const config = await discussionConfig(path, expected);
  const project = config.projects.find((p) => p.id === projectId);
  if (!project) throw new RiscontroError('NOT_FOUND', 'Project was not found.');
  let discovery: { posts: Annotation[]; requests: number; scanned: number } | undefined;
  if (offline) {
    if (options.fetch || !options.input)
      throw new RiscontroError(
        'CONFIG',
        'Use --input with a reviewed local file. Live search is unavailable.',
      );
    const resource = mappedResource(config, project, options);
    const page = reviewedPosts(
      await privateJson(options.input, bytes),
      options,
      now,
      config.settings.maxRows,
    );
    if (observedOn && page.posts.some((post) => post.date > observedOn || !post.counts.length))
      throw new RiscontroError(
        'CONFIG',
        'Include at least one count per post and observe it on or after publication.',
      );
    discovery = {
      posts: discussionEntries({ project, resource }, page, now, false, observedOn),
      scanned: page.scanned,
      requests: 0,
    };
  } else if (searching) {
    const plan = prepareSearch(config, project, options);
    const page = await readDiscussionPage(
      config,
      plan.search,
      now,
      fetcher,
      options.input,
      undefined,
      options['quota-root'],
    );
    discovery = {
      posts: discussionEntries(plan, page, now, !!options.fetch),
      scanned: page.scanned,
      requests: page.requests,
    };
  }
  return discussionTimeline(path, config, project, options, discovery);
}

type TimelinePost = Omit<Annotation, 'kind'> & {
  action: 'refresh' | 'add' | 'unchanged' | 'tracked' | 'remove';
  change?: DiscussionChange;
};

export async function discussionTimeline(
  path: string,
  config: Config,
  project: Project,
  options: Options,
  discovery?: { posts: Annotation[]; requests: number; scanned: number },
) {
  const projectId = project.id;
  const observedOn = options['observed-on'];
  const prefix = 'mention:' + projectId + ':';
  const driver = new SqliteDriver(path, { readOnly: !options.apply });
  const db = driver.database;
  try {
    db.exec(options.apply ? 'BEGIN IMMEDIATE' : 'BEGIN');
    await checkDiscussionConfig(new Store(driver), config);
    const rows = db
      .prepare(
        "SELECT id,resource_id,date,title,url FROM annotations WHERE kind='note' AND id GLOB ? ORDER BY date DESC,id LIMIT ?",
      )
      .all(prefix + '*', maximum + 1);
    const previous = new Map(
      rows.map((row) => [
        String(row.id),
        {
          id: String(row.id),
          resourceId: String(row.resource_id),
          date: String(row.date),
          title: String(row.title),
          url: String(row.url),
        },
      ]),
    );
    if (previous.size > maximum)
      throw new RiscontroError('ROW_LIMIT', 'This project exceeds the discussion limit.');
    const mode = options.apply ? 'apply' : discovery || options.forget ? 'preview' : 'list';
    const base = {
      projectId,
      mode,
      requests: discovery?.requests ?? 0,
      scanned: discovery?.scanned ?? 0,
      guidance,
    };
    if (options.forget) {
      const old = previous.get(options.forget);
      if (!old) throw new RiscontroError('NOT_FOUND', 'Discussion was not found.');
      if (options.apply) {
        db.prepare("DELETE FROM annotations WHERE id=? AND kind='note'").run(old.id);
        db.prepare('DELETE FROM metadata WHERE key=?').run(historyPrefix + old.id);
      }
      db.exec('COMMIT');
      const posts: TimelinePost[] = [{ ...old, action: 'remove' }];
      return { ...base, posts };
    }
    if (!discovery) {
      const posts = [...previous.values()]
        .filter((p) => belongs(project, p.resourceId, p.date))
        .map<TimelinePost>((p) => ({ ...p, action: 'tracked' }));
      return { ...base, posts };
    }
    const selected = options.only
      ? discovery.posts.filter((post) => post.id === options.only)
      : discovery.posts;
    if (options.only && !selected.length)
      throw new RiscontroError(
        'NOT_FOUND',
        'The selected discussion is absent from these results. Preview again.',
      );
    const posts = selected.map<TimelinePost>((post) => {
      const old = previous.get(post.id);
      if (old && (old.date !== post.date || old.url !== post.url))
        throw new RiscontroError(
          'CONFLICT',
          'A known post has a different date or link. Check its source.',
        );
      if (
        old &&
        observedOn &&
        (old.resourceId !== post.resourceId || !canReviewPost(old.title, post.title))
      )
        throw new RiscontroError(
          'CONFLICT',
          'Use the same resource and post type, include all known counters and choose a newer observation day.',
        );
      if (
        old &&
        ((!options.fetch && !observedOn) ||
          old.resourceId !== post.resourceId ||
          old.title === post.title)
      )
        return { ...old, action: 'unchanged' };
      if (!old) return { ...post, action: 'add' };
      const change = discussionChange(old.title, post.title);
      return { ...post, action: 'refresh', ...(change ? { change } : {}) };
    });
    if (previous.size + posts.filter((p) => p.action === 'add').length > maximum)
      throw new RiscontroError(
        'ROW_LIMIT',
        'Keep up to 500 public discussions per project. Review older entries first.',
      );
    if (options.apply && posts.length) {
      const insert = db.prepare(
        "INSERT INTO annotations(id,resource_id,date,title,url,kind) VALUES(?,?,?,?,?,'note') ON CONFLICT(id) DO UPDATE SET title=excluded.title WHERE annotations.kind='note' AND annotations.url=excluded.url AND annotations.resource_id=excluded.resource_id AND annotations.date=excluded.date",
      );
      const read = db.prepare('SELECT value FROM metadata WHERE key=?');
      const save = db.prepare(
        'INSERT INTO metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      );
      for (const post of posts)
        if (post.action !== 'unchanged') {
          if (insert.run(post.id, post.resourceId, post.date, post.title, post.url!).changes !== 1)
            throw new RiscontroError('CONFLICT', 'The discussion key is already in use.');
          const key = historyPrefix + post.id;
          const series = updateReadings(
            read.get(key)?.value as string | undefined,
            post.date,
            previous.get(post.id)?.title,
            post.title,
          );
          if (series) save.run(key, series);
        }
    }
    db.exec('COMMIT');
    return { ...base, posts };
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
    driver.close();
  }
}

export function formatMentions(result: Awaited<ReturnType<typeof mentions>>) {
  return [
    result.projectId +
      ' · ' +
      result.mode +
      ' · Discussions ' +
      result.posts.length +
      ' · Provider requests ' +
      result.requests,
    ...result.posts.map((post) =>
      [
        post.date + ' UTC · ' + post.action + ' · ' + post.title,
        ...(post.change ? [describeChange(post.change)] : []),
        post.url,
        post.id,
      ].join('\n'),
    ),
    result.guidance,
    ...(result.mode === 'preview'
      ? ['Preview only. Review each match before adding --apply.']
      : []),
  ].join('\n');
}
