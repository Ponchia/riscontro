import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import * as z from 'zod/mini';
import { budgetDatabase } from '../collection-budget.js';
import { invariant, RiscontroError } from '../errors.js';
import { addDays, dateInZone } from '../time.js';
import { hasWeeks, type Owner } from './accounts.js';
import { readChange, readResults } from './actions.js';

export function lastWeek(now: Date) {
  const monday = addDays(dateInZone(now), -((now.getUTCDay() + 6) % 7));
  return { from: addDays(monday, -7), to: addDays(monday, -1) };
}
const historyLength = 52;
export function firstReviewDay(now: Date) {
  return addDays(lastWeek(now).from, -7 * (historyLength - 1));
}
// On Sunday the first of 52 completed Mondays is 370 days ago.
// Keep the existing 365-day promise even on Monday.
export function dailyStart(now: Date) {
  const first = firstReviewDay(now);
  const year = addDays(dateInZone(now), -365);
  return first < year ? first : year;
}
const count = z.nullable(z.int().check(z.gte(0), z.lte(1_000_000_000)));
export const actions = [
  'Clearer contact button',
  'Updated listing',
  'Shared a page',
  'New opening hours',
  'Added directions',
  'Simpler booking form',
  'Updated search title',
  'Repaired page links',
] as const;
export const creatorActions = [
  'Published more often',
  'Tried a new format',
  'Started a new topic',
  'Sent a newsletter',
  'Gave a talk',
  'Followed up on a post',
  'Changed my offer',
  'Clearer contact button',
] as const;
// Fixed order keeps a full 52-week import below the listener's 8 KiB limit.
const discovery = z.tuple([count, count, count]);
const checkin = z.strictObject({
  from: z.string(),
  visits: count,
  outcomes: count,
  action: z.optional(z.nullable(z.enum([...new Set([...actions, ...creatorActions])]))),
  discovery: z.optional(discovery),
});
export type Checkin = z.infer<typeof checkin>;
const edit = z.strictObject({ ...checkin.shape, expected: z.optional(checkin) });
const targetInput = z.strictObject({
  target: z.nullable(z.int().check(z.gte(1), z.lte(1_000_000_000))),
});
const batch = z.strictObject({
  weeks: z.array(checkin).check(z.minLength(1), z.maxLength(historyLength)),
  confirm: z.optional(z.string().check(z.regex(/^[a-f0-9]{64}$/))),
});

function validate(owner: Owner, row: Checkin, latest: string) {
  const { from, visits, outcomes, action } = row;
  invariant(
    hasWeeks(owner) &&
      from <= latest &&
      from >= addDays(latest, -7 * (historyLength - 1)) &&
      new Date(from + 'T00:00:00Z').getUTCDay() === 1 &&
      addDays(from, 0) === from,
    'Select a completed week.',
  );
  invariant(owner.source === 'manual' || visits === null, 'Automatic visits cannot be edited.');
  invariant(
    outcomes !== null || visits !== null || action || row.discovery?.some((v) => v !== null),
    'Enter at least one number or a change.',
  );
}

export async function transaction<T>(
  dir: string,
  write: boolean,
  run: (db: DatabaseSync | undefined) => T,
) {
  const db = await budgetDatabase(join(dir, 'checkins.db'), write);
  try {
    db?.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    if (write)
      db!.exec(
        'CREATE TABLE IF NOT EXISTS weeks(monday TEXT PRIMARY KEY,visits INTEGER,outcomes INTEGER,action TEXT) STRICT',
      );
    const result = run(db);
    db?.exec('COMMIT');
    return result;
  } finally {
    db?.close();
  }
}

function storeRow(db: DatabaseSync, row: Checkin) {
  db.prepare('INSERT OR REPLACE INTO weeks VALUES(?,?,?,?)').run(
    row.from,
    row.visits,
    row.outcomes,
    row.action ?? null,
  );
  if (row.discovery) {
    db.exec(
      'CREATE TABLE IF NOT EXISTS discovery(monday TEXT PRIMARY KEY,impressions INTEGER,clicks INTEGER,listing INTEGER) STRICT',
    );
    db.prepare('INSERT OR REPLACE INTO discovery VALUES(?,?,?,?)').run(row.from, ...row.discovery);
  }
}
function stored(db: DatabaseSync | undefined, latest: string) {
  // An interrupted first write can leave an empty file without a schema.
  if (!db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='weeks'").get())
    return new Map<string, Checkin>();
  const rows = (db
    ?.prepare(
      'SELECT monday AS "from",visits,outcomes,action FROM weeks WHERE monday BETWEEN ? AND ? ORDER BY monday DESC LIMIT ?',
    )
    .all(addDays(latest, -7 * (historyLength - 1)), latest, historyLength) ??
    []) as unknown as Checkin[];
  const result = new Map(rows.map((row) => [row.from, row]));
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='discovery'").get()) {
    const readings = db
      .prepare('SELECT * FROM discovery WHERE monday BETWEEN ? AND ? LIMIT ?')
      .all(addDays(latest, -7 * (historyLength - 1)), latest, historyLength);
    for (const r of readings) {
      const row = result.get(String(r.monday));
      if (row) row.discovery = discovery.parse([r.impressions, r.clicks, r.listing]);
    }
  }
  return result;
}

export async function saveCheckin(dir: string, owner: Owner, input: unknown, now: Date) {
  const parsed = edit.safeParse(input);
  invariant(parsed.success, 'Use whole weekly counts.');
  const latest = lastWeek(now).from;
  validate(owner, parsed.data, latest);
  await transaction(dir, true, (db) => {
    const { from, expected } = parsed.data;
    const row = stored(db, latest).get(from);
    if (
      (expected && expected.from !== from) ||
      [0, 1, 2].some((i) => (expected?.discovery?.[i] ?? null) !== (row?.discovery?.[i] ?? null)) ||
      (['visits', 'outcomes', 'action'] as const).some(
        (k) => (expected?.[k] ?? null) !== (row?.[k] ?? null),
      )
    )
      throw new RiscontroError('CONFLICT', 'Week changed.');
    storeRow(db!, { ...parsed.data, discovery: parsed.data.discovery ?? row?.discovery });
  });
}

/** One number for one completed week. Everything else in that week stays. */
export async function saveOutcome(
  dir: string,
  owner: Owner,
  from: string,
  outcomes: number,
  now: Date,
) {
  const latest = lastWeek(now).from;
  await transaction(dir, true, (db) => {
    const row = stored(db, latest).get(from);
    const next = { visits: null, action: null, ...row, from, outcomes };
    validate(owner, next, latest);
    storeRow(db!, next);
  });
}

export async function saveTarget(dir: string, owner: Owner, input: unknown) {
  const parsed = targetInput.safeParse(input);
  invariant(hasWeeks(owner) && parsed.success, 'Choose a positive weekly target.');
  await transaction(dir, true, (db) => {
    db!.exec(
      'CREATE TABLE IF NOT EXISTS weekly_target(id INTEGER PRIMARY KEY CHECK(id=1),target INTEGER NOT NULL) STRICT',
    );
    if (parsed.data.target === null) db!.exec('DELETE FROM weekly_target');
    else db!.prepare('INSERT OR REPLACE INTO weekly_target VALUES(1,?)').run(parsed.data.target);
  });
}

const landing = z.strictObject({
  channel: z.enum([
    'Business listing',
    'LinkedIn',
    'Newsletter',
    'QR code',
    'Instagram',
    'Community',
    'Italian edition',
    'English edition',
    'German edition',
    'French edition',
  ]),
  path: z.string().check(z.maxLength(160), z.regex(/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?$/)),
});
type Landing = z.infer<typeof landing>;
function landings(db?: DatabaseSync): Landing[] {
  if (!db?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='landing_pages'").get())
    return [];
  return db
    .prepare('SELECT channel,path FROM landing_pages ORDER BY channel LIMIT 3')
    .all()
    .map((row) => landing.parse(row));
}
export async function saveLanding(dir: string, input: unknown) {
  const parsed = z.strictObject({ ...landing.shape, remove: z.boolean() }).safeParse(input);
  invariant(parsed.success, 'Choose a channel and a plain path.');
  const { channel, path, remove } = parsed.data;
  return transaction(dir, true, (db) => {
    db!.exec(
      'CREATE TABLE IF NOT EXISTS landing_pages(channel TEXT PRIMARY KEY,path TEXT UNIQUE NOT NULL) STRICT',
    );
    if (remove)
      return (
        db!.prepare('DELETE FROM landing_pages WHERE channel=? AND path=?').run(channel, path)
          .changes === 1
      );
    if (landings(db).length >= 3) return false;
    return (
      db!.prepare('INSERT OR IGNORE INTO landing_pages VALUES(?,?)').run(channel, path).changes ===
      1
    );
  });
}

export async function history(dir: string, latest: string) {
  return transaction(dir, false, (db) => {
    const rows = stored(db, latest);
    const target = db
      ?.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='weekly_target'")
      .get()
      ? db.prepare('SELECT target FROM weekly_target WHERE id=1').get()?.target
      : null;
    const weeks: Checkin[] = Array.from({ length: historyLength }, (_, i) => {
      const from = addDays(latest, -7 * i);
      return rows.get(from) ?? { from, visits: null, outcomes: null, action: null };
    });
    return {
      weeks,
      target: typeof target === 'number' ? target : null,
      active: readChange(db),
      results: readResults(db),
      landingPages: landings(db),
    };
  });
}

// An import may fill empty fields. Any disagreement skips the entire week.
// Rebuild the preview under the writer lock so a concurrent edit cannot be lost.
export async function importWeeks(dir: string, owner: Owner, input: unknown, now: Date) {
  const parsed = batch.safeParse(input);
  invariant(parsed.success && hasWeeks(owner), 'Use weekly website totals.');
  const { weeks, confirm } = parsed.data;
  const latest = lastWeek(now).from;
  for (const row of weeks) validate(owner, row, latest);
  invariant(new Set(weeks.map((w) => w.from)).size === weeks.length, 'Duplicate week.');
  return transaction(dir, !!confirm, (db) => mergeWeeks(db, owner, latest, weeks, confirm));
}

// Automatic imports follow exactly the same conflict policy as reviewed files.
export async function fillDiscovery(
  dir: string,
  owner: Owner,
  now: Date,
  input: Checkin[],
  allowed: () => boolean,
) {
  const latest = lastWeek(now).from;
  const weeks = input.map((row) => checkin.parse(row));
  for (const row of weeks) validate(owner, row, latest);
  return transaction(dir, true, (db) => {
    invariant(allowed(), 'Discovery collection stopped.');
    const result = mergeWeeks(db, owner, latest, weeks, true);
    return result.changes.filter((c) => c.status === 'conflict').length;
  });
}

function mergeWeeks(
  db: DatabaseSync | undefined,
  owner: Owner,
  latest: string,
  weeks: Checkin[],
  confirm?: string | true,
) {
  const saved = stored(db, latest);
  const changes = weeks.map((incoming) => {
    const prior = saved.get(incoming.from);
    const fields = ['visits', 'outcomes', 'action'] as const;
    const conflict =
      [0, 1, 2].some(
        (i) =>
          incoming.discovery?.[i] != null &&
          prior?.discovery?.[i] != null &&
          incoming.discovery[i] !== prior.discovery[i],
      ) ||
      fields.some((k) => incoming[k] != null && prior?.[k] != null && incoming[k] !== prior[k]);
    const adds =
      [0, 1, 2].some((i) => incoming.discovery?.[i] != null && prior?.discovery?.[i] == null) ||
      fields.some((k) => incoming[k] != null && prior?.[k] == null);
    const status = conflict ? 'conflict' : !adds ? 'unchanged' : prior ? 'fill' : 'add';
    const merged: Checkin = {
      from: incoming.from,
      visits: prior?.visits ?? incoming.visits,
      outcomes: prior?.outcomes ?? incoming.outcomes,
      action: prior?.action ?? incoming.action ?? null,
      discovery:
        incoming.discovery || prior?.discovery
          ? discovery.parse(
              [0, 1, 2].map((i) => prior?.discovery?.[i] ?? incoming.discovery?.[i] ?? null),
            )
          : undefined,
    };
    return { incoming, prior, status, merged };
  });
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([owner.id, latest, changes]))
    .digest('hex');
  const pending = changes.filter((c) => c.status === 'add' || c.status === 'fill');
  if (confirm) {
    if (confirm !== true && confirm !== fingerprint)
      throw new RiscontroError('CONFLICT', 'Preview the file again.');
    for (const c of pending) storeRow(db!, c.merged);
  }
  return { changes, fingerprint, count: pending.length, applied: !!confirm };
}

const quarter = 13;
/** Somebody with two bookings a month learns nothing from one week. A quarter says more. */
export function lookBack(weeks: Checkin[], goal: string) {
  const sum = (start: number) => {
    const known = weeks
      .slice(start, start + quarter)
      .flatMap((w) => (w.outcomes === null ? [] : [w.outcomes]));
    // A quarter with many gaps would look like a quiet one.
    return known.length < quarter - 2
      ? undefined
      : { total: known.reduce((a, b) => a + b, 0), known: known.length };
  };
  const now = sum(0),
    before = sum(quarter);
  if (!now) return null;
  const gaps = ({ known }: { known: number }) =>
    known === quarter
      ? ''
      : ' (' +
        (quarter - known) +
        (quarter - known === 1 ? ' week has' : ' weeks have') +
        ' no number)';
  const text = 'Last 13 weeks · ' + now.total + ' ' + goal + gaps(now);
  if (!before) return text + '.';
  const both = now.total + before.total,
    share = now.known / (now.known + before.known);
  // Counts vary by about their square root when nothing has changed.
  const usual = 2 * Math.sqrt(both * share * (1 - share));
  return (
    text +
    ', after ' +
    before.total +
    ' in the 13 weeks before' +
    gaps(before) +
    '. ' +
    (now.total === before.total && now.known === before.known
      ? ''
      : Math.abs(now.total - both * share) <= usual
        ? 'A difference like this is often chance.'
        : 'That is more than chance usually explains. It does not say why.')
  ).trim();
}
export function progress(weeks: Checkin[], target: number | null, goal: string) {
  function compare(key: 'visits' | 'outcomes') {
    function total(start: number) {
      const values = weeks.slice(start, start + 4).map((w) => w[key]);
      return values.length === 4 && values.every((v) => v !== null)
        ? values.reduce((sum, v) => sum + v, 0)
        : null;
    }
    const recent = total(0),
      previous = total(4);
    return {
      recent,
      previous,
      change: recent !== null && previous !== null ? recent - previous : null,
    };
  }
  const outcomes = compare('outcomes'),
    visits = compare('visits');
  const recorded = weeks.slice(0, 4).filter((w) => w.outcomes !== null);
  const hit = target === null ? null : recorded.filter((w) => w.outcomes! >= target).length;
  const line =
    outcomes.change === null
      ? null
      : 'Last four weeks · ' +
        outcomes.recent +
        ' ' +
        goal +
        ' compared with ' +
        outcomes.previous +
        ' in the four weeks before.';
  const latest = weeks[0]?.outcomes;
  const pace =
    target === null
      ? null
      : latest == null
        ? 'Weekly target · ' + target + '. Add last week’s total to see progress.'
        : latest === target
          ? 'You reached your weekly target of ' + target + '.'
          : 'Last week you finished ' +
            Math.abs(latest - target) +
            (latest < target ? ' below target' : ' above target') +
            ' (' +
            latest +
            ' of ' +
            target +
            ').';
  return {
    outcomes,
    visits,
    target,
    recorded: recorded.length,
    hit,
    line,
    pace,
    longer: lookBack(weeks, goal),
  };
}
