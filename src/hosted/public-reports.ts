import { createHash } from 'node:crypto';
import type { Accounts, Owner } from './accounts.js';
import { readSnapshot, snapshot } from './signals.js';
import type { Fetcher } from '../http.js';
import { retryAfterSeconds, retryNotBefore } from '../retry-after.js';
import { invariant } from '../errors.js';
import type { Snapshot } from './providers.js';

const hour = 3600000;
const allowance = 36;
const worstCase = 9; // one list plus comments and reviews on up to four PRs
const day = 24 * hour;
export const defaultRoles = ['MEMBER', 'OWNER', 'COLLABORATOR'];

export function target(users: Accounts, owner: Owner, source: string) {
  if (source !== 'github' && source !== 'dependents') return;
  const project = readSnapshot<{ github?: string; npm?: string; pypi?: string }>(
    users,
    owner.id,
    'project',
  );
  if (!project) return;
  let parts: string[];
  if (source === 'github') {
    if (!project.github) return;
    const roles = users.invites.get(owner.email)?.tools?.githubRoles ?? defaultRoles;
    parts = [project.github.toLowerCase(), ...[...new Set(roles)].sort()];
  } else {
    const version = readSnapshot<string>(users, owner.id, 'version');
    if (!version || (!project.npm && !project.pypi)) return;
    parts = [project.npm ? 'NPM' : 'PYPI', project.npm ?? project.pypi!, version];
  }
  return createHash('sha256')
    .update(JSON.stringify([1, source, ...parts]))
    .digest('hex');
}

export function linkTarget(users: Accounts, id: string, source: string, key: string) {
  users.db
    .prepare(
      'INSERT INTO public_targets VALUES(?,?,?) ON CONFLICT(workspace,source) DO UPDATE SET key=excluded.key WHERE key<>excluded.key',
    )
    .run(id, source, key);
}

export function cached(users: Accounts, key: string, at: number) {
  const row = users.db
    .prepare(
      'SELECT report,observed,expires FROM public_reports WHERE key=? AND observed<=? AND expires>?',
    )
    .get(key, at, at);
  if (row)
    return {
      report: JSON.parse(String(row.report)) as Snapshot,
      observed: Number(row.observed),
      expires: Number(row.expires),
    };
}

// Share only normalized output from the two fixed anonymous endpoints.
// Every workspace still has its own report, notification state and opt-in.
export function publishPublic(
  users: Accounts,
  key: string,
  source: string,
  report: Snapshot,
  at: number,
) {
  invariant(source === 'github' || source === 'dependents', 'Private source.');
  users.db
    .prepare('INSERT OR REPLACE INTO public_reports VALUES(?,?,?,?)')
    .run(key, JSON.stringify(report), at, at + (source === 'github' ? 1 : 7) * day);
}
export function attachCached(
  users: Accounts,
  id: string,
  source: string,
  entry: NonNullable<ReturnType<typeof cached>>,
) {
  snapshot(users, id, 'report:' + source, entry.report);
  users.db
    .prepare('UPDATE jobs SET last=?,due=?,issue=NULL WHERE workspace=? AND source=?')
    .run(entry.observed, entry.expires, id, source);
}

// Keep room to finish an entire queue without publishing a partial conversation.
// Only actual HTTP attempts count. A failed request is still an attempt.
export function nextPublic(users: Accounts, source: string, at: number) {
  if (source !== 'github' && source !== 'dependents') return 0;
  const provider = Number(
    users.db.prepare('SELECT until FROM public_waits WHERE source=? AND until>?').get(source, at)
      ?.until ?? 0,
  );
  if (source !== 'github') return provider;
  const bound = users.db
    .prepare('SELECT sent FROM github_attempts WHERE sent>? ORDER BY sent DESC LIMIT 1 OFFSET ?')
    .get(at - hour, allowance - worstCase);
  return Math.max(provider, bound ? Number(bound.sent) + hour : 0);
}
export function publicTransport(
  users: Accounts,
  source: string,
  at: () => number,
  fetcher?: Fetcher,
): Fetcher {
  return async (input, init) => {
    const github = source === 'github';
    const url = new URL(input instanceof Request ? input.url : String(input));
    invariant(
      url.origin === (github ? 'https://api.github.com' : 'https://api.deps.dev') &&
        !new Headers(init?.headers).has('authorization'),
      'Expected an anonymous report.',
    );
    const db = users.db;
    const sent = at();
    invariant(
      !db.prepare('SELECT 1 FROM public_waits WHERE source=? AND until>?').get(source, sent),
      'Provider paused.',
    );
    if (github) {
      const charged = db
        .prepare(
          'INSERT INTO github_attempts(sent) SELECT ? WHERE (SELECT count(*) FROM github_attempts WHERE sent>?)<?',
        )
        .run(sent, sent - hour, allowance);
      invariant(charged.changes, 'GitHub request limit.');
    }
    const response = await (fetcher ?? fetch)(input, init);
    const received = at();
    const wait = retryAfterSeconds(response.headers, received, github);
    const limited =
      response.status === 429 ||
      (response.status === 403 && github) ||
      (github && response.headers.get('x-ratelimit-remaining') === '0');
    if (wait || limited) {
      const until = +retryNotBefore(received, wait ?? 60);
      db.prepare(
        'INSERT INTO public_waits VALUES(?,?) ON CONFLICT(source) DO UPDATE SET until=MAX(until,excluded.until)',
      ).run(source, until);
    }
    return response;
  };
}
