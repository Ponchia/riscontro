import * as z from 'zod/mini';
import type { Accounts, Owner } from './accounts.js';
import { discoveryWeeks } from './google.js';
import { fillDiscovery } from './history.js';
import type { Fetcher } from '../http.js';
import { RiscontroError } from '../errors.js';
import { retryNotBefore } from '../retry-after.js';
import { searchGrant } from './oauth.js';

const selection = z.strictObject({ source: z.literal('search'), enabled: z.boolean() });
const interval = 24 * 3600000;
interface Connection {
  enabled: number;
  checked: number | null;
  due: number;
  lastWeek: string | null;
  conflicts: number;
  issue: string | null;
}

function connection(users: Accounts, owner: Owner) {
  const access = searchGrant(users, owner);
  const row = users.db
    .prepare('SELECT * FROM search_sync WHERE owner=?')
    .get(owner.id) as unknown as Connection | undefined;
  return {
    row,
    grant: access?.host === owner.host && owner.kind === 'website' ? access : undefined,
  };
}
export function discoveryStatus(users: Accounts, owner: Owner) {
  const { row, grant } = connection(users, owner);
  if (!row && !grant) return [];
  return [
    {
      source: 'search',
      available: !!grant,
      enabled: !!row?.enabled,
      checked: row?.checked ?? null,
      lastWeek: row?.lastWeek ?? null,
      conflicts: row?.conflicts ?? 0,
      issue: row?.issue ?? null,
    },
  ];
}
export function setDiscovery(users: Accounts, owner: Owner, input: unknown) {
  const parsed = selection.safeParse(input);
  if (!parsed.success) return false;
  const { enabled } = parsed.data;
  if (!enabled) {
    users.db
      .prepare("UPDATE jobs SET enabled=0 WHERE workspace=? AND source='pages'")
      .run(owner.id);
    users.db.prepare('DELETE FROM consent WHERE workspace=?').run(owner.id);
  }
  const { row, grant } = connection(users, owner);
  if (enabled ? !grant : !row) return false;
  // Toggling a source must never reset a spent request budget.
  users.db
    .prepare(
      'INSERT INTO search_sync(owner,enabled) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET enabled=excluded.enabled',
    )
    .run(owner.id, +enabled);
  if (enabled && !row?.enabled)
    users.db.prepare('UPDATE owners SET due=MIN(due,?) WHERE id=?').run(row?.due ?? 0, owner.id);
  return true;
}

export async function collectDiscovery(
  dir: string,
  users: Accounts,
  owner: Owner,
  now: Date,
  fetcher?: Fetcher,
) {
  const at = now.getTime();
  const { grant, row } = connection(users, owner);
  if (!grant || !row?.enabled || row.due > at) return;
  const allowed = () =>
    !!users.db
      .prepare(
        'SELECT 1 FROM search_sync s JOIN owners o ON s.owner=o.id WHERE s.owner=? AND s.enabled=1 AND o.paused=0',
      )
      .get(owner.id) &&
    users.active(owner.id) &&
    searchGrant(users, owner)?.refreshToken === grant.refreshToken;
  if (!allowed()) return;
  // Reserve before network access. The hosted round holds the cross-process job lock.
  users.db
    .prepare("UPDATE search_sync SET due=?,checked=?,issue='retry' WHERE owner=?")
    .run(at + interval, at, owner.id);
  try {
    const weeks = await discoveryWeeks(grant, now, fetcher);
    const conflicts = await fillDiscovery(dir, owner, now, weeks, allowed);
    users.db
      .prepare('UPDATE search_sync SET lastWeek=?,conflicts=?,issue=NULL WHERE owner=?')
      .run(weeks[0]?.from ?? null, conflicts, owner.id);
  } catch (error) {
    const seconds = error instanceof RiscontroError ? error.retryAfterSeconds : undefined;
    const due =
      seconds === undefined
        ? at + interval
        : Math.max(at + interval, retryNotBefore(at, seconds).getTime());
    users.db.prepare("UPDATE search_sync SET issue='retry',due=? WHERE owner=?").run(due, owner.id);
  }
}
