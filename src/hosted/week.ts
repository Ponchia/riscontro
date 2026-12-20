import { join } from 'node:path';
import * as z from 'zod/mini';
import { budgetDatabase } from '../collection-budget.js';
import { openInstallation } from '../installation.js';
import { invariant } from '../errors.js';
import { projectReport, type ProjectReport } from '../report.js';
import { growthAlerts } from '../growth-alerts.js';
import { addDays, dateInZone, previous, reportRange, days } from '../time.js';
import type { Owner, Grant } from './accounts.js';
import { checkGrant } from './setup.js';

export function lastWeek(now: Date) {
  const monday = addDays(dateInZone(now), -((now.getUTCDay() + 6) % 7));
  return { from: addDays(monday, -7), to: addDays(monday, -1) };
}
const count = z.nullable(z.int().check(z.gte(0), z.lte(1_000_000_000)));
const actions = [
  'Clearer contact button',
  'Updated listing',
  'Shared a page',
  'New opening hours',
  'Added directions',
  'Simpler booking form',
] as const;
const checkin = z.strictObject({
  from: z.string(),
  visits: count,
  outcomes: count,
  action: z.optional(z.nullable(z.enum(actions))),
});
type Checkin = z.infer<typeof checkin>;

export async function saveCheckin(dir: string, owner: Owner, input: unknown, now: Date) {
  const parsed = checkin.safeParse(input);
  invariant(parsed.success && owner.kind === 'website', 'Use whole weekly counts.');
  const { from, visits, outcomes, action } = parsed.data;
  const latest = lastWeek(now);
  invariant(
    from <= latest.from &&
      from >= addDays(latest.from, -7 * 11) &&
      new Date(from + 'T00:00:00Z').getUTCDay() === 1 &&
      addDays(from, 0) === from,
    'Select a completed week.',
  );
  invariant(owner.source === 'manual' || visits === null, 'Automatic visits cannot be edited.');
  invariant(
    outcomes !== null || visits !== null || action,
    'Enter at least one number or a change.',
  );
  const db = (await budgetDatabase(join(dir, 'checkins.db'), true))!;
  try {
    db.exec(
      'CREATE TABLE IF NOT EXISTS weeks(monday TEXT PRIMARY KEY,visits INTEGER,outcomes INTEGER,action TEXT) STRICT',
    );
    db.prepare('INSERT OR REPLACE INTO weeks VALUES(?,?,?,?)').run(
      from,
      visits,
      outcomes,
      action ?? null,
    );
  } finally {
    db.close();
  }
}
async function checkins(dir: string, latest: string): Promise<Checkin[]> {
  const db = await budgetDatabase(join(dir, 'checkins.db'), false);
  try {
    const rows = (db
      ?.prepare(
        'SELECT monday AS "from",visits,outcomes,action FROM weeks WHERE monday<=? ORDER BY monday DESC LIMIT 12',
      )
      .all(latest) ?? []) as unknown as Checkin[];
    return Array.from({ length: 12 }, (_, i) => {
      const from = addDays(latest, -7 * i);
      return rows.find((r) => r.from === from) ?? { from, visits: null, outcomes: null };
    });
  } finally {
    db?.close();
  }
}
function leaders(report: ProjectReport, field: 'path' | 'referrer') {
  const values = new Map<string, number>();
  if (report.warnings.some((w) => w.includes('display capped'))) return [];
  for (const row of report.breakdowns) {
    const key = row.dimensions[field];
    if (!key || row.metric !== 'cloudflare.pageviews' || row.quality !== 'observed') continue;
    if (field === 'referrer' && !/^[a-zA-Z0-9.-]{1,253}$/.test(key)) continue;
    values.set(key, (values.get(key) ?? 0) + row.value);
  }
  return [...values]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name, value]) => ({ name, value }));
}
function advice(goal: string, current: Checkin, prior: Checkin, topPage?: string) {
  const v = current.visits,
    p = prior.visits,
    a = current.outcomes,
    b = prior.outcomes;
  const action: Record<string, string> = {
    bookings: 'book an appointment',
    enquiries: 'send an enquiry',
    calls: 'call you',
    orders: 'place an order',
    signups: 'sign up',
  };
  const test =
    'On a phone, start at ' +
    (topPage ? '“' + topPage + '”' : 'your most popular page') +
    ' and try to ' +
    action[goal] +
    '. Make the next step visible without scrolling. Check ' +
    goal +
    ' again next week.';
  if (v === null)
    return (
      'There is no complete visit count for last week. Check the source before drawing conclusions. Record ' +
      goal +
      ' separately so you can follow real outcomes.'
    );
  if (a === null)
    return (
      'Add the number of ' +
      goal +
      ' you received last week. A change in visits alone cannot tell you whether the site is helping your business.'
    );
  if (!v)
    return 'Check that your site opens and that analytics still records visits before changing your marketing.';
  if (a === 0 || (p !== null && b !== null && v > p && a <= b)) return test;
  if (p === null || b === null)
    return (
      'Add the preceding week to see what changed. Compare the same type of visits and count ' +
      goal +
      ' consistently.'
    );
  if (a > b)
    return (
      'You recorded more ' +
      goal +
      '. Write down one change you made recently and keep it consistent for another week to see whether the gain holds.'
    );
  if (v < p)
    return (
      'Check the link and opening hours in your business listing. Share one useful service page there and compare visits and ' +
      goal +
      ' next week.'
    );
  return test;
}

export async function summary(dir: string, owner: Owner, grant: Grant | undefined, now: Date) {
  const window = lastWeek(now);
  const weeks = owner.kind === 'website' ? await checkins(dir, window.from) : [];
  const current = weeks[0],
    prior = weeks[1];
  let pages: ReturnType<typeof leaders> = [],
    referrers: typeof pages = [];
  let alerts: ReturnType<typeof growthAlerts> = [];
  let lines: string[] = [];
  if (owner.source !== 'manual') {
    const { config, store } = await openInstallation(dir);
    try {
      checkGrant(config, owner, grant);
      const id = config.projects[0]!.id;
      const report = await projectReport(config, store, id, window, now);
      const recent = await projectReport(config, store, id, reportRange({ days: 14 }, now), now);
      alerts = growthAlerts(recent);
      if (current && prior) {
        // Fetch only the 84 daily totals, never three months of URL breakdowns.
        const totals = await store.websiteVisitDays('site', weeks.at(-1)!.from, window.to);
        for (const week of weeks) {
          const dates = days({ from: week.from, to: addDays(week.from, 6) });
          week.visits = dates.every((date) => totals.has(date))
            ? dates.reduce((sum, date) => sum + totals.get(date)!, 0)
            : null;
        }
        pages = leaders(report, 'path');
        referrers = leaders(report, 'referrer');
      } else {
        lines = report.cards
          .filter(
            (c) =>
              c.value !== null &&
              c.aggregation === 'sum' &&
              c.coverage.status === 'complete' &&
              c.coverage.qualities.every((q) => q === 'observed'),
          )
          .slice(0, 3)
          .map((c) => c.label + ' · ' + c.value);
        if (!lines.length)
          lines = [
            'Check the dashboard for the latest readings. No complete daily totals are available for this week.',
          ];
      }
    } finally {
      store.driver.close?.();
    }
  }
  const suggestion =
    current && prior ? advice(owner.goal!, current, prior, pages[0]?.name) : undefined;
  let followup: string | undefined;
  if (prior?.action && current) {
    let comparison = 'Add both weeks of ' + owner.goal + ' to compare results.';
    if (prior.outcomes !== null && current.outcomes !== null) {
      comparison =
        namedGoal(owner.goal!) +
        (prior.outcomes === current.outcomes
          ? ' held steady at ' + current.outcomes + '.'
          : ' went from ' +
            prior.outcomes +
            ' to ' +
            current.outcomes +
            '. Other changes may also have contributed.');
    }
    followup = 'The previous week you recorded “' + prior.action + '”. ' + comparison;
  }
  if (current)
    lines = [
      'Visits · ' + (current.visits ?? 'unknown'),
      owner.goal + ' · ' + (current.outcomes ?? 'unknown'),
      ...(followup ? [followup] : []),
      // The email leaves out page paths and referral details.
      advice(owner.goal!, current, prior!),
    ];
  return {
    window,
    baseline: previous(window),
    weeks,
    pages,
    referrers,
    alerts,
    suggestion,
    lines,
    followup,
    actions,
  };
}
function namedGoal(goal: string) {
  return goal[0]!.toUpperCase() + goal.slice(1);
}
