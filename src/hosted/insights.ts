import { join } from 'node:path';
import * as z from 'zod/mini';
import { addDays, day, daysBetween } from '../time.js';
import { invariant } from '../errors.js';
import { openInstallation } from '../installation.js';
import { hasWeeks, type Accounts, type Owner } from './accounts.js';
import { checkGrant } from './setup.js';
import { history, lastWeek } from './history.js';
import { spaces } from './membership.js';
import { prefs, readSnapshot, snapshot, repairable } from './signals.js';
import { availableSources } from './sources.js';
import { discoveryStatus } from './discovery.js';

type Mode = 'total' | 'snapshot' | 'checkin';
type Point = { mask?: number; value: number; days: number; provisional?: boolean; asOf?: string };
type Series = {
  key: string;
  source: string;
  metric: string;
  tag: string;
  mode: Mode;
  points: (Point | null)[];
  repairable?: boolean;
};
type Marker = { date: string; label: string; kind: 'release' | 'change' | 'milestone' };
export const milestones = [
  'Sent newsletter',
  'Published a post',
  'Updated the website',
  'Started a campaign',
  'Changed pricing',
  'Hosted an event',
  'Published documentation',
  'Released a version',
] as const;
type Milestone = { date: string; label: string };
function markers(users: Accounts, id: string) {
  return readSnapshot<Milestone[]>(users, id, 'milestones') ?? [];
}
export function changeMilestone(users: Accounts, id: string, now: Date, input: unknown) {
  const parsed = z
    .strictObject({ date: z.string(), label: z.enum(milestones), remove: z.boolean() })
    .safeParse(input);
  invariant(parsed.success, 'Choose a date and a milestone.');
  const { date, label, remove } = parsed.data;
  const { from, to } = lastWeek(now),
    start = addDays(from, -357);
  invariant(day(date) >= start && date <= to, 'Choose a completed week.');
  const items = markers(users, id).filter(
    (m) => m.date >= start && (m.date !== date || m.label !== label),
  );
  if (!remove) items.push({ date, label });
  invariant(items.length <= 52, 'Milestone limit.');
  snapshot(users, id, 'milestones', items);
}
function comparable(row: Series, index: number, closed: boolean) {
  const point = row.points[index];
  if (!point || closed || point.provisional) return null;
  if (row.mode === 'snapshot')
    return point.asOf && new Date(point.asOf).getUTCDay() === 0 ? point.value : null;
  return row.mode === 'checkin' || point.days === 7 ? point.value : null;
}

function dailyWeeks(
  users: Accounts,
  id: string,
  start: string,
  to: string,
  length: number,
  acquisitionOnly = false,
) {
  // Read at most one row per week and series. Never mix currencies, tags,
  // event deliveries, provider imports or owner-entered weekly counts.
  const daily = users.db
    .prepare(
      `SELECT source,metric,tag,CAST((julianday(day)-julianday(?))/7 AS INTEGER) AS bucket,
 SUM(count) AS value,COUNT(*) AS n,
 SUM(1 << ((CAST(strftime('%w',day) AS INTEGER)+6)%7)) AS mask FROM daily WHERE workspace=? AND day BETWEEN ? AND ?
${acquisitionOnly ? "AND source IN ('campaign','profile','channel')" : ''}
 GROUP BY source,metric,tag,bucket ORDER BY source,metric,tag,bucket LIMIT ?`,
    )
    .all(start, id, start, to, length * 72 + 1);
  invariant(daily.length <= length * 72, 'Too many measurements.');
  const groups = new Map<string, Series>();
  for (const d of daily) {
    const source = String(d.source),
      metric = String(d.metric),
      tag = String(d.tag);
    const key = [source, metric, tag].join('/');
    let row = groups.get(key);
    if (!row) {
      row = {
        source,
        metric,
        tag,
        key,
        mode: 'total',
        points: Array(length).fill(null),
        ...(repairable(source, metric, tag) ? { repairable: true } : {}),
      };
      groups.set(key, row);
    }
    // One daily record per date. Bit 0 is Monday and bit 6 Sunday.
    // Send the coverage mask only for partial, repairable weeks.
    row.points[Number(d.bucket)] = {
      value: Number(d.value),
      days: Number(d.n),
      ...(row.repairable && d.n !== 7 ? { mask: Number(d.mask) } : {}),
    };
  }
  return groups.values();
}

function calendar(users: Accounts, id: string, now: Date, length: 2 | 52) {
  const { from, to } = lastWeek(now),
    start = addDays(from, 7 - 7 * length);
  const settings = prefs(users, id);
  const weeks = Array.from({ length }, (_, index) => {
    const date = addDays(start, index * 7);
    return { from: date, closed: settings.closed.includes(date) };
  });
  return { from, to, start, weeks };
}

export function acquisition(users: Accounts, owner: Owner, now: Date) {
  const { weeks, start, to } = calendar(users, owner.id, now, 52);
  return {
    weeks,
    pin: readSnapshot<string>(users, owner.id, 'focus'),
    rows: [...dailyWeeks(users, owner.id, start, to, weeks.length, true)],
  };
}

export async function insights(
  root: string,
  users: Accounts,
  owner: Owner,
  now: Date,
  length: 2 | 52 = 52,
) {
  const { from, to, start, weeks } = calendar(users, owner.id, now, length);
  const dir = join(root, owner.id);
  const at = (date: string) => Math.floor((daysBetween(start, date) - 1) / 7);
  const tracks = new Map<string, Series>();
  const events: Marker[] = markers(users, owner.id)
    .filter((e) => e.date >= start && e.date <= to)
    .map((e) => ({ ...e, kind: 'milestone' }));
  let capped = false,
    unavailable = false,
    target: number | null = null;
  function series(source: string, metric: string, tag = '', mode: Mode = 'total') {
    const key = [source, metric, tag].join('/');
    let row = tracks.get(key);
    if (!row) {
      row = { key, source, metric, tag, mode, points: Array(length).fill(null) };
      tracks.set(key, row);
    }
    return row;
  }
  function point(row: Series, date: string, value: number, provisional = false) {
    const index = at(date),
      prior = row.points[index];
    const total = row.mode === 'snapshot' ? value : (prior?.value ?? 0) + value;
    invariant(!prior || prior.days < 7, 'Duplicate readings.');
    invariant(Number.isSafeInteger(total) && total >= 0, 'Invalid aggregate.');
    row.points[index] = {
      value: total,
      days: (prior?.days ?? 0) + 1,
      ...(row.mode === 'snapshot' ? { asOf: date } : {}),
      ...(provisional || prior?.provisional ? { provisional: true } : {}),
    };
  }
  if (hasWeeks(owner)) {
    const saved = await history(dir, from);
    target = saved.target;
    series('weekly', owner.goal!, '', 'checkin');
    for (const w of saved.weeks.slice(0, length)) {
      const record = (name: string, value: number | null | undefined) => {
        if (value != null) point(series('weekly', name, '', 'checkin'), w.from, value);
      };
      record(owner.goal!, w.outcomes);
      if (owner.kind === 'website' && owner.source === 'manual') record('visits', w.visits);
      record('search_impressions', w.discovery?.[0]);
      record('search_clicks', w.discovery?.[1]);
      record('listing_clicks', w.discovery?.[2]);
      if (w.action) events.push({ date: w.from, kind: 'change', label: w.action });
    }
  }
  if (owner.source !== 'manual') {
    try {
      const { store, config } = await openInstallation(dir);
      try {
        checkGrant(config, owner, users.invites.get(owner.email)?.cloudflare);
        if (owner.source === 'cloudflare') {
          const row = series('cloudflare', 'visits');
          for (const [date, value] of await store.websiteVisitDays('site', start, to))
            point(row, date, value);
        } else {
          const data = await store.projectHistory({ from: start, to });
          for (const r of config.resources) {
            if (r.provider === 'npm' || r.provider === 'pypi') series(r.provider, 'downloads');
            if (r.provider === 'github') series('github', 'stars', '', 'snapshot');
          }
          for (const r of data.rows) {
            const [source, metric] = String(r.metric).split('.');
            const archive = String(r.methodology).startsWith('archive-');
            point(
              series(
                source!,
                metric!,
                archive ? 'archive' : '',
                source === 'github' ? 'snapshot' : 'total',
              ),
              String(r.day),
              Number(r.value),
              r.quality !== 'observed',
            );
          }
          capped = data.releases.length > 104;
          for (const release of data.releases.slice(0, 104))
            events.push({
              date: String(release.date),
              label: String(release.title),
              kind: 'release',
            });
        }
      } finally {
        store.driver.close?.();
      }
    } catch {
      unavailable = true;
      for (const [key, row] of tracks) if (row.source !== 'weekly') tracks.delete(key);
    }
  }
  for (const row of dailyWeeks(users, owner.id, start, to, length)) tracks.set(row.key, row);
  const rows = [...tracks.values()];
  const pin = readSnapshot<string>(users, owner.id, 'focus');
  const focus =
    rows.find((r) => r.key === pin) ??
    rows.find((r) => r.points.at(-1)) ??
    rows.find((r) => r.points.some(Boolean)) ??
    rows[0];
  return {
    weeks,
    rows,
    target,
    focus: focus?.key,
    pin,
    unavailable,
    capped,
    events: events.sort((a, b) => a.date.localeCompare(b.date)),
    milestones,
  };
}

export async function portfolio(root: string, users: Accounts, owner: Owner, now: Date) {
  const cards = [];
  const window = lastWeek(now);
  for (const space of spaces(users, owner)) {
    const id = space.id;
    const current = users.db.prepare('SELECT * FROM owners WHERE id=?').get(id) as unknown as
      Owner | undefined;
    if (!current || !users.active(id)) continue;
    try {
      const view = await insights(root, users, current, now, 2);
      const pin = view.pin;
      const focus = view.rows.find((r) => r.key === (pin || view.focus));
      const recent = focus ? comparable(focus, 1, view.weeks[1]!.closed) : null;
      const prior = focus ? comparable(focus, 0, view.weeks[0]!.closed) : null;
      const reports = availableSources(users, current, now).filter((r) => r.enabled);
      const waiting = reports.some((r) => r.waiting) || current.state === 'waiting';
      const issues =
        reports.filter((r) => r.issue || !r.available).length +
        discoveryStatus(users, current).filter(
          (r) => r.enabled && (!r.available || r.issue || r.conflicts),
        ).length;
      const stale =
        !!current.paused ||
        view.unavailable ||
        issues > 0 ||
        ['retry', 'mail'].includes(current.state);
      const threshold = prefs(users, id).threshold;
      const pending =
        reports
          .find((r) => r.source === 'github' && r.available)
          ?.report?.items.filter((t) => (t.days ?? 0) >= threshold).length ?? 0;
      const goal = view.rows.find((r) => r.source === 'weekly' && r.metric === current.goal);
      const count = goal ? comparable(goal, 1, view.weeks[1]!.closed) : null;
      const below = count !== null && view.target !== null && count < view.target;
      const lower =
        recent !== null &&
        prior !== null &&
        focus?.mode !== 'snapshot' &&
        [
          'bookings',
          'enquiries',
          'signups',
          'orders',
          'goals',
          'downloads',
          'visits',
          'sessions',
          'search_clicks',
        ].includes(focus?.metric ?? '') &&
        prior >= 10 &&
        recent <= prior * 0.7;
      const status = current.paused
        ? 'paused'
        : stale
          ? 'review'
          : pending
            ? 'threads'
            : waiting
              ? 'waiting'
              : view.weeks[1]!.closed
                ? 'closed'
                : below
                  ? 'target'
                  : lower
                    ? 'decline'
                    : recent === null
                      ? 'incomplete'
                      : 'ready';
      cards.push({
        ...space,
        status,
        issues,
        pending,
        recent,
        prior,
        shortfall: below ? { metric: current.goal, target: view.target, count } : undefined,
        focus: focus?.key ?? pin,
        latest: focus?.points[1],
        releases: view.events.filter((e) => e.kind === 'release' && e.date >= window.from).length,
      });
    } catch {
      cards.push({ ...space, status: 'review' });
    }
  }
  invariant(users.active(owner.id), 'Workspace unavailable.');
  return { window, cards };
}
