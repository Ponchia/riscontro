import type { ProjectReport } from './report.js';
import { daysBetween } from './time.js';

// Match exact referrer hosts. Never echo an arbitrary provider value into a brief.
const hosts = new Map([
  ['linkedin.com', 'LinkedIn'],
  ['www.linkedin.com', 'LinkedIn'],
  ['m.linkedin.com', 'LinkedIn'],
  ['youtube.com', 'YouTube'],
  ['www.youtube.com', 'YouTube'],
  ['m.youtube.com', 'YouTube'],
  ['youtu.be', 'YouTube'],
  ['redd.it', 'Reddit'],
  ['m.reddit.com', 'Reddit'],
  ['www.x.com', 'X'],
  ['www.twitter.com', 'X'],
  ['news.ycombinator.com', 'Hacker News'],
  ['bsky.app', 'Bluesky'],
  ['mastodon.social', 'Mastodon'],
  ['dev.to', 'DEV'],
  ['stackoverflow.com', 'Stack Overflow'],
  ['www.reddit.com', 'Reddit'],
  ['reddit.com', 'Reddit'],
  ['old.reddit.com', 'Reddit'],
  ['x.com', 'X'],
  ['twitter.com', 'X'],
]);
type Breakdown = ProjectReport['breakdowns'][number];
const labels = new Map([
  ['github.referral_views', 'GitHub top-ten views'],
  ['cloudflare.pageviews', 'Cloudflare pageviews'],
  ['matomo.referrer_visits', 'Matomo referrer visits'],
]);

function supported(row: Breakdown) {
  if (!Number.isSafeInteger(row.value) || row.value <= 0) return false;
  if (row.metric === 'github.referral_views')
    return row.quality === 'top_n' && daysBetween(row.period.from, row.period.to) === 14;
  if (row.period.from !== row.period.to) return false;
  return row.metric === 'matomo.referrer_visits'
    ? row.quality === 'provider_limited'
    : row.metric === 'cloudflare.pageviews' && row.quality === 'observed';
}

/** Keep one row per host and resource. Never add overlapping windows, sites
 * or host variants. An older top-ten appearance must not survive a newer list. */
export function socialReferrals(
  report: Pick<ProjectReport, 'window' | 'breakdowns'>,
  sources: readonly { name: string; tracked: number }[] = [],
) {
  const latest = new Map<string, string>();
  for (const row of report.breakdowns) {
    if (row.group !== 'referrers' || row.metric !== 'github.referral_views') continue;
    if (row.period.to > (latest.get(row.resourceId) ?? ''))
      latest.set(row.resourceId, row.period.to);
  }
  const picks = new Map<
    string,
    { row: Breakdown; host: string; network: string; duplicate: boolean }
  >();
  for (const row of report.breakdowns) {
    if (
      row.group !== 'referrers' ||
      !labels.has(row.metric) ||
      row.period.from < report.window.from ||
      row.period.to > report.window.to ||
      (row.metric === 'github.referral_views' && row.period.to !== latest.get(row.resourceId))
    )
      continue;
    const raw = row.dimensions.referrer;
    if (typeof raw !== 'string' || !/^[a-zA-Z0-9.]+$/.test(raw)) continue;
    const host = raw.toLowerCase();
    const network = hosts.get(host);
    if (!network) continue;
    const key = JSON.stringify([row.resourceId, row.metric, host]);
    const old = picks.get(key);
    if (!old || row.period.to > old.row.period.to)
      picks.set(key, { row, host, network, duplicate: false });
    else if (row.period.to === old.row.period.to) old.duplicate = true;
  }
  const items = [];
  for (const { row, host, network, duplicate } of picks.values()) {
    if (duplicate || !supported(row)) continue;
    items.push({
      network,
      host,
      resourceId: row.resourceId,
      metric: row.metric,
      label: labels.get(row.metric)!,
      period: row.period,
      quality: row.quality,
      value: row.value,
      timezone: row.metric === 'matomo.referrer_visits' ? 'site time' : 'UTC',
      trackedInWindow: sources.find((s) => s.name === network)?.tracked ?? 0,
    });
  }
  if (!items.length) return;
  items.sort(
    (a, b) =>
      Number(!!a.trackedInWindow) - Number(!!b.trackedInWindow) ||
      b.period.to.localeCompare(a.period.to) ||
      a.host.localeCompare(b.host) ||
      a.resourceId.localeCompare(b.resourceId) ||
      a.metric.localeCompare(b.metric),
  );
  return {
    items: items.slice(0, 6),
    omitted: Math.max(0, items.length - 6),
    guidance:
      'Check networks with no tracked posts for public mentions or your own campaigns. GitHub uses the latest returned 14-day top ten. Website readings use each host’s latest returned day. Coverage can be partial. A referrer cannot identify a post or prove a visit came from a person.',
  };
}
