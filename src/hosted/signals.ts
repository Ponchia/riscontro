import * as z from 'zod/mini';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Accounts, Owner } from './accounts.js';
import { invariant } from '../errors.js';
import { isOutcomeSource, outcomeSources } from './outcomes.js';
import { paymentMetrics } from './payments.js';
import { day, addDays, dateInZone, days } from '../time.js';
import { languages } from './briefing.js';
import { dailyStart, firstReviewDay, lastWeek, type Checkin } from './history.js';

export const feeds: Record<string, string[]> = {
  netlify: ['enquiries'],
  forms: ['enquiries', 'phone_taps', 'whatsapp_taps', 'signups', 'orders'],
  plausible: ['pageviews', 'goals'],
  umami: ['pageviews'],
  matomo: ['pageviews', 'visits', 'events'],
  bing: ['clicks', 'impressions'],
  ga4: ['sessions', 'key_events'],
  cal: ['bookings', 'cancelled', 'rescheduled'],
  calcom: ['bookings'],
  calendly: ['bookings'],
  typeform: ['enquiries'],
  tally: ['enquiries'],
  gumroad: ['orders'],
  acuity: ['bookings'],
  jotform: ['enquiries'],
  fillout: ['enquiries'],
  hubspot: ['enquiries'],
  eventbrite: ['signups'],
  polar: ['orders'],
  savvycal: ['bookings'],
  tidycal: ['bookings'],
  luma: ['signups'],
  teachable: ['orders'],
  opencollective: ['orders'],
  stripelinks: ['orders'],
  paddle: ['orders'],
  kofi: paymentMetrics,
  buymeacoffee: paymentMetrics,
  payhip: paymentMetrics,
  sponsors: ['started', 'cancelled'],
  mailchimp: ['sent', 'clicks', 'unsubscribed'],
  stripe: ['payments', 'refunds', 'fees'],
  campaign: ['sessions', 'goals'],
  channel: ['sessions', 'key_events'],
  profile: ['website_clicks', 'call_clicks', 'direction_requests'],
  health: ['broken', 'noindex', 'language_links'],
};
// Webhook counters and lifetime campaign snapshots are not daily totals
// that an owner can reconstruct with the missing-date editor.
export function repairable(source: string, metric: string, tag: string) {
  return (
    tag !== 'events' &&
    source !== 'mailchimp' &&
    source !== 'health' &&
    Object.hasOwn(feeds, source) &&
    feeds[source]!.includes(metric)
  );
}
const record = z.strictObject({
  source: z.string(),
  metric: z.string(),
  day: z.string(),
  count: z.int().check(z.gte(0), z.lte(1e12)),
  tag: z.optional(z.string().check(z.regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/))),
});
export type Reading = z.infer<typeof record>;
const upload = z.strictObject({
  rows: z.array(record).check(z.minLength(1), z.maxLength(730)),
  confirm: z.optional(z.string()),
});
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export function signed(key: string, timestamp: string, body: string, signature: string, now: Date) {
  if (
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(+timestamp * 1000 - +now) > 300000 ||
    !/^[a-f0-9]{64}$/.test(signature)
  )
    return false;
  return timingSafeEqual(
    createHmac('sha256', key)
      .update(timestamp + '.' + body)
      .digest(),
    Buffer.from(signature, 'hex'),
  );
}
export function batch(
  users: Accounts,
  owner: Owner,
  input: unknown,
  now: Date,
  mode: 'file' | 'delivery' | 'sync' | 'repair' = 'file',
  revision = +now,
) {
  const parsed = upload.safeParse(input);
  invariant(parsed.success, 'Use a small daily totals file.');
  const { rows, confirm } = parsed.data;
  const end = dateInZone(now),
    start = dailyStart(now);
  const db = users.db;
  // A scheduled import in another process must not change the preview
  // between the overlap check and the write.
  const reviewed = mode === 'file' || mode === 'repair';
  const writing = !reviewed || confirm !== undefined;
  if (writing) db.exec('BEGIN IMMEDIATE');
  try {
    const gap =
      mode === 'repair'
        ? {
            first: firstReviewDay(now),
            last: lastWeek(now).to,
            closed: new Set(prefs(users, owner.id).closed),
            key: [rows[0]!.source, rows[0]!.metric, rows[0]!.tag ?? ''].join('/'),
          }
        : undefined;
    const keys = new Set<string>();
    const recorded = new Set(
      db
        .prepare(
          "SELECT DISTINCT source,metric,tag FROM daily WHERE workspace=? AND tag<>'events' AND day>=?",
        )
        .all(owner.id, start)
        .map((r) => [r.source, r.metric, r.tag].join('/')),
    );
    // The series limit already requires a complete inventory for the
    // accepted dates. A new series cannot have an overlapping reading.
    const series = new Set(recorded);
    const existing = db.prepare(
      'SELECT count,revision FROM daily WHERE workspace=? AND source=? AND metric=? AND tag=? AND day=?',
    );
    const changes = rows.map((row) => {
      const { source, metric, tag = '', count } = row;
      invariant(
        Object.hasOwn(feeds, source) &&
          feeds[source]!.includes(metric) &&
          day(row.day) >= start &&
          row.day <= end &&
          tag !== 'events',
        'Unknown measurement.',
      );
      if (source === 'stripe') invariant(/^[A-Z]{3}$/.test(tag), 'Currency required.');
      if (source === 'campaign') invariant(!!tag, 'Campaign required.');
      if (source === 'profile' || source === 'channel')
        invariant(/^[a-z0-9][a-z0-9_-]{0,39}$/.test(tag), 'Choose a location or channel ID.');
      const seriesId = [source, metric, tag].join('/');
      series.add(seriesId);
      const id = seriesId + '/' + row.day;
      invariant(!keys.has(id), 'Duplicate day.');
      keys.add(id);
      const prior = recorded.has(seriesId)
        ? existing.get(owner.id, source, metric, tag, row.day)
        : undefined;
      if (gap) {
        const monday = addDays(row.day, -((new Date(row.day).getUTCDay() + 6) % 7));
        invariant(
          !prior &&
            recorded.has(seriesId) &&
            gap.key === seriesId &&
            repairable(source, metric, tag) &&
            row.day >= gap.first &&
            row.day <= gap.last &&
            !gap.closed.has(monday),
          'Gap changed.',
        );
      }
      const status = !prior
        ? 'new'
        : prior.count === count
          ? 'same'
          : !reviewed && Number(prior.revision) >= revision
            ? 'stale'
            : 'correct';
      return { row, status, previous: prior?.count ?? null, revision: prior?.revision ?? null };
    });
    invariant(series.size <= 64, 'Series limit.');
    const fingerprint = hash(
      JSON.stringify(gap ? [owner.id, 'repair', changes] : [owner.id, changes]),
    );
    if (reviewed && confirm === undefined) return { changes, fingerprint, applied: false };
    invariant(!reviewed || confirm === fingerprint, 'Preview changed.');
    invariant(!changes.some((c) => c.status === 'stale'), 'Newer value exists.');
    const insert = db.prepare(
      'INSERT INTO daily VALUES(?,?,?,?,?,?,?) ON CONFLICT(workspace,source,metric,tag,day) DO UPDATE SET count=excluded.count,revision=excluded.revision',
    );
    if (!gap) db.prepare('DELETE FROM daily WHERE workspace=? AND day<?').run(owner.id, start);
    // Keep the previous value read under this transaction. Prepare the
    // history write once even when the file corrects a whole year.
    const remember = changes.some((c) => c.status === 'correct')
      ? db.prepare('INSERT OR REPLACE INTO edits VALUES(?,?,?,?,?,?,?)')
      : undefined;
    for (const { row, status, previous, revision: old } of changes) {
      if (status === 'same' && (mode !== 'delivery' || Number(old) >= revision)) continue;
      if (status === 'correct')
        remember!.run(owner.id, row.source, row.metric, row.tag ?? '', row.day, previous, revision);
      insert.run(owner.id, row.source, row.metric, row.tag ?? '', row.day, row.count, revision);
    }
    db.exec('COMMIT');
    return { changes, fingerprint, applied: true };
  } finally {
    if (writing && db.isTransaction) db.exec('ROLLBACK');
  }
}
export async function receive(users: Accounts, req: Request, now: Date) {
  const id = req.headers.get('x-riscontro-workspace') ?? '';
  const ts = req.headers.get('x-riscontro-time') ?? '';
  const body = await req.text();
  const owner = users.db
    .prepare('SELECT * FROM owners WHERE id=? AND paused=0 AND kind IS NOT NULL')
    .get(id) as unknown as Owner | undefined;
  const key = owner && users.invites.get(owner.email)?.tools?.ingestKey;
  if (
    !owner ||
    !key ||
    !users.active(id) ||
    !signed(key, ts, id + '.' + body, req.headers.get('x-riscontro-signature') ?? '', now) ||
    prefs(users, id).stop
  )
    return new Response(null, { status: 403 });
  if (!users.spend(id, 'delivery', +now, users.paid(id) ? 480 : 96))
    return new Response(null, { status: 429 });
  try {
    const data = JSON.parse(body);
    const r = batch(users, owner, data, now, 'delivery', Number(ts) * 1000);
    return Response.json({ accepted: r.changes.length });
  } catch {
    return new Response(null, { status: 400 });
  }
}

const options = z.strictObject({
  language: z.enum(languages),
  reviewWeeks: z.union([z.literal(4), z.literal(8)]),
  notify: z.boolean(),
  threshold: z.int().check(z.gte(1), z.lte(90)),
  quiet: z.int().check(z.gte(0), z.lte(23)),
  closed: z.array(z.string()).check(z.maxLength(16)),
});
export function prefs(users: Accounts, id: string) {
  const row = users.db.prepare('SELECT * FROM links WHERE workspace=?').get(id);
  return {
    language: String(row?.language ?? 'en'),
    reviewWeeks: Number(row?.reviewWeeks ?? 4),
    notify: !!row?.notify,
    threshold: Number(row?.threshold ?? 7),
    quiet: Number(row?.quiet ?? 0),
    closed: JSON.parse(String(row?.closed ?? '[]')) as string[],
    stop: !!row?.stop,
  };
}
export function optionsFor(users: Accounts, id: string, data: unknown) {
  const result = options.safeParse(data);
  invariant(result.success, 'Check reporting options.');
  const p = result.data;
  for (const d of p.closed)
    invariant(new Date(day(d) + 'T00:00Z').getUTCDay() === 1, 'Closure dates must be Mondays.');
  users.db
    .prepare(
      'INSERT INTO links(workspace,language,reviewWeeks,notify,threshold,quiet,closed) VALUES(?,?,?,?,?,?,?) ON CONFLICT(workspace) DO UPDATE SET language=excluded.language,reviewWeeks=excluded.reviewWeeks,notify=excluded.notify,threshold=excluded.threshold,quiet=excluded.quiet,closed=excluded.closed',
    )
    .run(id, p.language, p.reviewWeeks, +p.notify, p.threshold, p.quiet, JSON.stringify(p.closed));
  users.db
    .prepare(
      "INSERT INTO jobs(workspace,source,enabled,due) VALUES(?,'digest',?,0) ON CONFLICT(workspace,source) DO UPDATE SET enabled=excluded.enabled,due=CASE WHEN enabled=0 THEN 0 ELSE due END",
    )
    .run(id, +p.notify);
}
export function snapshot(users: Accounts, id: string, source: string, data: unknown) {
  const text = JSON.stringify(data);
  invariant(text.length <= 65536, 'Summary too large.');
  users.db.prepare('INSERT OR REPLACE INTO snapshots VALUES(?,?,?)').run(id, source, text);
}
export function readSnapshot<T>(users: Accounts, id: string, source: string): T | undefined {
  const row = users.db
    .prepare('SELECT data FROM snapshots WHERE workspace=? AND source=?')
    .get(id, source);
  if (row) return JSON.parse(String(row.data)) as T;
}

export function signals(users: Accounts, owner: Owner, now: Date) {
  const week = lastWeek(now);
  const from = addDays(week.from, -7);
  const rows = users.db
    .prepare(
      'SELECT source,metric,tag, SUM(CASE WHEN day>=? THEN count END) recent,SUM(CASE WHEN day<? THEN count END) prior,SUM(day>=?) recentDays,SUM(day<?) priorDays FROM daily WHERE workspace=? AND day BETWEEN ? AND ? GROUP BY source,metric,tag ORDER BY source,metric,tag LIMIT 72',
    )
    .all(week.from, week.from, week.from, week.from, owner.id, from, week.to);
  return rows.map((r) => ({
    source: String(r.source),
    metric: String(r.metric),
    tag: String(r.tag),
    recent: r.recent,
    prior: r.prior,
    recentDays: r.recentDays,
    priorDays: r.priorDays,
    change: r.recentDays === 7 && r.priorDays === 7 ? Number(r.recent) - Number(r.prior) : null,
  }));
}

export function perspective(weeks: Checkin[], p: ReturnType<typeof prefs>) {
  const n = p.reviewWeeks;
  function period(offset: number) {
    const group = weeks.slice(offset, offset + n);
    if (group.length !== n || group.some((w) => w.outcomes === null || p.closed.includes(w.from)))
      return null;
    return group.reduce((a, w) => a + w.outcomes!, 0);
  }
  const recent = period(0),
    prior = period(n);
  return {
    recent,
    prior,
    n,
    status:
      recent === null || prior === null
        ? 'incomplete'
        : Math.min(recent, prior) < 5
          ? 'quiet'
          : recent === prior
            ? 'steady'
            : recent > prior
              ? 'up'
              : 'down',
  } as const;
}

// The daily primary key guarantees at most one observation per date.
// A seven-day bucket with seven rows is complete, including explicit zeros.
export function sourceWeeks(
  users: Accounts,
  id: string,
  from: string,
  to: string,
  source: string,
  metric: string,
  tag = '',
) {
  return users.db
    .prepare(
      `SELECT MIN(day) AS monday, SUM(count) AS total FROM daily
     WHERE workspace=? AND source=? AND metric=? AND tag=? AND day BETWEEN ? AND ?
     GROUP BY CAST((julianday(day)-julianday(?))/7 AS INTEGER)
     HAVING COUNT(*)=7 ORDER BY monday DESC LIMIT 52`,
    )
    .all(id, source, metric, tag, from, to, from)
    .map((r) => ({ from: String(r.monday), total: Number(r.total) }));
}
export function eligibleField(owner: Owner, source: string, metric: string) {
  if (
    ((source === 'forms' || source === 'netlify') && metric === owner.goal) ||
    (source === 'cal' && owner.goal === 'bookings' && metric === 'bookings') ||
    (isOutcomeSource(source) && outcomeSources[source].goal === owner.goal) ||
    (source === 'plausible' && metric === 'goals')
  )
    return 'outcomes';
  if (
    owner.source === 'manual' &&
    ((source === 'ga4' && metric === 'sessions') || (source === 'matomo' && metric === 'visits'))
  )
    return 'visits';
  return;
}
export function mappings(users: Accounts, id: string) {
  return users.db
    .prepare('SELECT field,source,metric,tag,starts FROM mappings WHERE workspace=?')
    .all(id) as unknown as {
    field: 'visits' | 'outcomes';
    source: string;
    metric: string;
    tag: string;
    starts: string;
  }[];
}
export function months(users: Accounts, id: string, now: Date) {
  return users.db
    .prepare(
      'SELECT substr(day,1,7) month,source,metric,tag,SUM(count) total,count(*) days FROM daily WHERE workspace=? AND day>=? GROUP BY month,source,metric,tag ORDER BY month DESC,source,metric,tag LIMIT 256',
    )
    .all(id, dailyStart(now));
}
export function pageFindings(
  raw: { date: string; path: string; clicks: number; impressions: number }[],
  from: string,
) {
  const grouped = new Map<string, Map<string, { clicks: number; impressions: number }>>();
  for (const row of raw) {
    const values = grouped.get(row.path) ?? new Map();
    invariant(!values.has(row.date), 'Duplicate search path.');
    values.set(row.date, row);
    grouped.set(row.path, values);
  }
  const pages = [];
  for (const [path, map] of grouped) {
    function sum(start: string) {
      const rows = days({ from: start, to: addDays(start, 6) }).map((d) => map.get(d));
      if (rows.some((r) => !r)) return;
      return {
        clicks: rows.reduce((s, r) => s + r!.clicks, 0),
        impressions: rows.reduce((s, r) => s + r!.impressions, 0),
      };
    }
    const before = sum(addDays(from, -7)),
      after = sum(from);
    if (after)
      pages.push({
        path,
        after,
        before,
        loss:
          before &&
          before.impressions >= 100 &&
          after.impressions >= 100 &&
          after.clicks / after.impressions <= (0.75 * before.clicks) / before.impressions
            ? before.clicks - after.clicks
            : 0,
      });
  }
  return pages.sort((x, y) => y.loss - x.loss || x.path.localeCompare(y.path));
}
