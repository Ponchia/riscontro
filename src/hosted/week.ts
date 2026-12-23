import { actions, creatorActions, history, lastWeek, progress, type Checkin } from './history.js';
import { evaluateChange, followupText, suggestions } from './actions.js';
import { openInstallation } from '../installation.js';
import { projectReport, type ProjectReport } from '../report.js';
import { growthAlerts } from '../growth-alerts.js';
import { addDays, previous, reportRange, days } from '../time.js';
import { hasWeeks, type Owner, type Grant, type Accounts } from './accounts.js';
import { rhythm } from '../content/report.js';
import { ownerAdvice } from './advice.js';
import { readSnapshot, prefs, perspective, signals } from './signals.js';
import { briefing, creatorBriefing } from './briefing.js';
import type { PageHistory, Snapshot } from './providers.js';
import { checkGrant } from './setup.js';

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

export async function summary(
  dir: string,
  owner: Owner,
  grant: Grant | undefined,
  now: Date,
  users?: Accounts,
) {
  const window = lastWeek(now);
  const { weeks, target, active, results, landingPages } = hasWeeks(owner)
    ? await history(dir, window.from)
    : { weeks: [], target: null, active: undefined, results: undefined, landingPages: [] };
  const current = weeks[0],
    prior = weeks[1];
  let pages: ReturnType<typeof leaders> = [],
    referrers: typeof pages = [];
  let alerts: ReturnType<typeof growthAlerts> = [];
  let lines: string[] = [];
  let releases: { date: string; title: string }[] = [];
  let decline, trackedPage, landings;
  if (owner.source !== 'manual') {
    const { config, store } = await openInstallation(dir);
    try {
      checkGrant(config, owner, grant);
      const id = config.projects[0]!.id;
      const report = await projectReport(config, store, id, window, now);
      releases = report.annotations
        .filter((a) => a.kind === 'release')
        .slice(0, 6)
        .map((a) => ({ date: a.date, title: a.title }));
      const recent = await projectReport(config, store, id, reportRange({ days: 14 }, now), now);
      alerts = growthAlerts(recent);
      if (current && prior) {
        // Fetch only daily totals, never a year of URL breakdowns.
        const totals = await store.websiteVisitDays('site', weeks.at(-1)!.from, window.to);
        for (const week of weeks) {
          const dates = days({ from: week.from, to: addDays(week.from, 6) });
          week.visits = dates.every((date) => totals.has(date))
            ? dates.reduce((sum, date) => sum + totals.get(date)!, 0)
            : null;
        }
        pages = leaders(report, 'path');
        if (landingPages.length) {
          const totals = await store.landingPages(
            'site',
            owner.host!,
            { from: previous(window).from, to: window.to },
            landingPages.map((l) => l.path),
          );
          landings = totals.map((entry, i) => ({ ...entry, channel: landingPages[i]!.channel }));
        }
        referrers = leaders(report, 'referrer');
        decline = await store.websitePages('site', owner.host!, {
          from: previous(window).from,
          to: window.to,
        });
        if (
          active?.measure === 'page' &&
          active.path &&
          active.review <= window.from &&
          active.review >= weeks.at(-1)!.from
        )
          trackedPage = (
            await store.websitePages(
              'site',
              owner.host!,
              { from: active.review, to: addDays(active.review, 6) },
              active.path,
            )
          )?.latest;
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
  const creator = owner.kind === 'creator';
  const guided = users ? ownerAdvice(users, owner, now) : undefined;
  const content = guided?.report;
  const publishedIn = (range: { from: string; to: string }) =>
    content?.posts.filter((p) => p.published >= range.from && p.published <= range.to).length ?? 0;
  const suggestion =
    creator && content
      ? guided!.advice.title + '. ' + guided!.advice.detail
      : current && prior
        ? advice(owner.goal!, current, prior, pages[0]?.name)
        : undefined;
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
  const trend = current ? progress(weeks, target, owner.goal!) : undefined;
  const search = users
    ? (readSnapshot<PageHistory>(users, owner.id, 'search:' + window.from) ?? [])
    : [];
  if (active?.measure === 'searchPage' && users)
    trackedPage = readSnapshot<PageHistory>(users, owner.id, 'search:' + active.review)?.find(
      (p) => p.path === active.path,
    )?.after.clicks;
  const settings = users ? prefs(users, owner.id) : undefined;
  const choices =
    current &&
    !creator &&
    !settings?.closed.includes(window.from) &&
    !settings?.closed.includes(addDays(window.from, -7))
      ? suggestions(
          weeks,
          owner.goal!,
          target,
          decline,
          search
            .filter((p) => p.loss >= 5 && p.before)
            .map((p) => ({ path: p.path, earlier: p.before!.clicks, latest: p.after.clicks })),
        )
      : [];
  const tracking = active ? evaluateChange(active, weeks, trackedPage) : undefined;
  const check = tracking ? { ...tracking, report: followupText(tracking) } : undefined;
  if (creator && current && trend)
    // Titles stay in the workspace. The email carries counts only.
    lines = [
      'Published · ' + publishedIn(window),
      owner.goal + ' · ' + (current.outcomes ?? 'unknown'),
      ...(trend.pace ? [trend.pace] : []),
      ...(followup ? [followup] : []),
      content?.best.length
        ? content.best.length +
          ' recent posts beat your usual result. Open Content to see which ones.'
        : 'Open Content to compare your recent posts.',
    ];
  else if (current && trend)
    lines = [
      'Visits · ' + (current.visits ?? 'unknown'),
      owner.goal + ' · ' + (current.outcomes ?? 'unknown'),
      ...(trend.pace ? [trend.pace] : []),
      ...(trend.line ? [trend.line] : []),
      ...(followup ? [followup] : []),
      // The email leaves out page paths and referral details.
      ...(check
        ? [check.title, check.report]
        : choices[0]
          ? [choices[0].title, choices[0].detail, choices[0].instruction]
          : [advice(owner.goal!, current, prior!)]),
    ];
  const trendWindow = settings && current ? perspective(weeks, settings) : undefined;
  const audit =
    users && current ? readSnapshot<Snapshot>(users, owner.id, 'report:health') : undefined;
  const digest =
    trendWindow && settings && current && !creator
      ? briefing(
          settings.language,
          owner.goal!,
          current,
          trendWindow,
          choices[0]?.measure,
          audit
            ? {
                date: audit.date,
                errors: audit.items.filter((i) => i.detail === 'error').length,
                incomplete: audit.items.some((i) => i.detail === 'unknown'),
              }
            : undefined,
        )
      : creator && settings && current && content
        ? creatorBriefing(
            settings.language,
            owner.goal!,
            {
              published: publishedIn(window),
              before: publishedIn(previous(window)),
              best: content.best.length,
            },
            current,
            prior,
          )
        : undefined;
  if (digest && settings?.language !== 'en') lines = [...digest.lines];
  else if (digest) lines.push(digest.lines[1]!, digest.lines[2]!, ...digest.lines.slice(4));
  if (users && (!digest || settings?.language === 'en')) {
    const readings = signals(users, owner, now);
    for (const entry of readings.slice(0, 5))
      lines.push(
        entry.source +
          ' · ' +
          entry.metric.replaceAll('_', ' ') +
          ' · ' +
          (entry.recent ?? '—') +
          ' (' +
          entry.recentDays +
          '/7)',
      );
  }
  return {
    releases,
    digest,
    window,
    baseline: previous(window),
    weeks,
    trend,
    choices,
    check,
    results,
    pages,
    landings,
    referrers,
    alerts,
    suggestion,
    lines,
    followup,
    content:
      content && (creator || content.posts.length)
        ? {
            published: publishedIn(window),
            before: publishedIn(previous(window)),
            best: content.best,
            platforms: content.platforms,
            suggestion: guided!.advice,
            adviceResult: guided!.result,
            rhythm: rhythm(
              users!.db,
              owner.id,
              weeks.filter((w) => !settings?.closed.includes(w.from)),
            ),
          }
        : undefined,
    actions: creator ? creatorActions : actions,
  };
}
function namedGoal(goal: string) {
  return goal[0]!.toUpperCase() + goal.slice(1);
}
