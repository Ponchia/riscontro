import type { Config } from './config.js';
import { projectReport, type ProjectReport, type MetricCard } from './report.js';
import { projectBrief } from './brief.js';
import { dailyCard, growthAlerts, observed } from './growth-alerts.js';
import { historyPrefix, campaignPrefix, campaignRecord, parseReadings } from './growth-records.js';
import { publicTarget } from './discussion-targets.js';
import { RiscontroError } from './errors.js';
import { daysBetween, previous, range, type DateRange } from './time.js';
import type { Store } from './storage/store.js';

const publicMetrics = new Set([
  'github.stars',
  'github.forks',
  'github.subscribers',
  'npm.downloads',
  'pypi.downloads',
]);
const inWindow = (date: string, w: DateRange) => date >= w.from && date <= w.to;
function usable(report: ProjectReport) {
  const candidates = report.cards.filter(
    (c) => c.points.length && (dailyCard(c) || publicMetrics.has(c.metric)),
  );
  const key = (c: MetricCard) => c.resourceId + ':' + c.metric;
  const unique = new Map<string, boolean>();
  for (const card of candidates) unique.set(key(card), !unique.has(key(card)));
  return candidates.filter((c) => unique.get(key(c)));
}
function series(card: MetricCard, now: Date) {
  const { metric, resourceId, label, unit, timezone, aggregation, methodology } = card;
  return {
    metric,
    resourceId,
    label,
    unit,
    timezone,
    aggregation,
    methodology,
    points: observed(card, now).map(({ date, value }) => ({ date, value })),
  };
}
type Series = ReturnType<typeof series>;
function complete(s: Series, window: DateRange) {
  if (s.aggregation === 'latest') return s.points.find((p) => p.date === window.to)?.value ?? null;
  const points = s.points.filter((p) => inWindow(p.date, window));
  if (points.length !== daysBetween(window.from, window.to)) return null;
  const sum = points.reduce((n, p) => n + p.value, 0);
  return Number.isSafeInteger(sum) ? sum : null;
}

export function benchmark(config: Config, own: ProjectReport, peer: ProjectReport, now: Date) {
  const target = (id: string) => {
    const r = config.resources.find((r) => r.id === id);
    return r && r.enabled && !r.connection ? publicTarget(r) : undefined;
  };
  const eligible = (r: ProjectReport) =>
    usable(r).filter(
      (c) =>
        publicMetrics.has(c.metric) &&
        target(c.resourceId) &&
        !c.methodology.startsWith('archive-') &&
        !Object.keys(c.dimensions).length,
    );
  const rows = [];
  const other = eligible(peer);
  for (const left of eligible(own)) {
    for (const right of other) {
      if (
        left.metric !== right.metric ||
        left.timezone !== right.timezone ||
        left.methodology !== right.methodology ||
        left.unit !== right.unit ||
        target(left.resourceId) === target(right.resourceId)
      )
        continue;
      const a = complete(series(left, now), own.window),
        b = complete(series(right, now), peer.window);
      rows.push({
        metric: left.metric,
        label: left.label,
        resource: left.resourceId,
        peerResource: right.resourceId,
        own: a,
        peer: b,
        gap: a !== null && b !== null ? a - b : null,
        basis:
          left.aggregation === 'latest' ? 'Snapshot on ' + own.window.to : 'Complete daily counts',
      });
      if (rows.length === 50) return rows;
    }
  }
  return rows;
}

function compareCampaign(
  c: ReturnType<typeof campaignRecord>,
  metrics: Series[],
  report: ProjectReport,
  campaigns: ReturnType<typeof campaignRecord>[],
) {
  const baseline = previous(c);
  const rows = metrics
    .filter((s) => s.aggregation === 'sum')
    .map((s) => {
      const before = complete(s, baseline),
        during = complete(s, c);
      return {
        resource: s.resourceId,
        metric: s.metric,
        label: s.label,
        timezone: s.timezone,
        before,
        during,
        change: before === null || during === null ? null : during - before,
      };
    });
  return {
    ...c,
    baseline,
    rows,
    overlaps: campaigns
      .filter((other) => other.id !== c.id && other.from <= c.to && other.to >= baseline.from)
      .map((other) => other.label),
    releases: report.annotations.filter(
      (a) => a.kind === 'release' && a.date >= baseline.from && a.date <= c.to,
    ).length,
    discussions: report.annotations.filter(
      (a) => a.id.startsWith('mention:' + report.project.id + ':') && inWindow(a.date, c),
    ).length,
    partialContext: baseline.from < report.window.from || c.to > report.window.to,
  };
}

export async function impact(
  config: Config,
  store: Store,
  id: string,
  window: DateRange,
  now: Date,
  peerId?: string,
) {
  range(window.from, window.to);
  const project = config.projects.find((p) => p.id === id);
  if (!project) throw new RiscontroError('NOT_FOUND', 'Project not found.');
  if (peerId !== undefined && (peerId === id || !config.projects.some((p) => p.id === peerId)))
    throw new RiscontroError('CONFIG', 'Choose another configured project.');
  const scoped = {
    ...config,
    projects: config.projects.filter((p) => p.id === id || p.id === peerId),
  };
  const snapshot = await store.reportingSnapshot(scoped, window);
  const report = await projectReport(config, snapshot, id, window, now);
  const peer = peerId ? await projectReport(config, snapshot, peerId, window, now) : undefined;
  const metrics = usable(report)
    .map((c) => series(c, now))
    .filter((s) => s.points.length);
  const prefix = campaignPrefix + id + ':';
  const [stored = [], histories = []] = await store.driver.readBatch([
    {
      sql: 'SELECT value FROM metadata WHERE key>=? AND key<? ORDER BY key LIMIT 25',
      params: [prefix, campaignPrefix + id + ';'],
    },
    {
      sql: "SELECT a.id,a.date,a.resource_id,a.title,m.value FROM annotations a JOIN metadata m ON m.key=?||a.id WHERE a.kind='note' AND a.id>=? AND a.id<? AND a.date<=? ORDER BY a.date DESC,a.id LIMIT 501",
      params: [historyPrefix, 'mention:' + id + ':', 'mention:' + id + ';', window.to],
    },
  ]);
  if (histories.length > 500 || stored.length > 24)
    throw new RiscontroError('ROW_LIMIT', 'Project exceeds the impact review limits.');
  const history = histories.flatMap((r) => {
    const date = String(r.date);
    if (
      !project.resources.some(
        (b) =>
          b.resource === r.resource_id &&
          (!b.effectiveFrom || b.effectiveFrom <= date) &&
          (!b.effectiveTo || b.effectiveTo >= date),
      )
    )
      return [];
    const readings = parseReadings(String(r.value), date).filter((p) => inWindow(p.on, window));
    if (!readings.length) return [];
    return [
      {
        id: String(r.id),
        published: date,
        resource: String(r.resource_id),
        label: String(r.title).split(' · ').slice(0, 2).join(' · '),
        readings,
      },
    ];
  });
  const all = stored.map((r) => campaignRecord(JSON.parse(String(r.value))));
  const campaigns = all
    .filter((c) => c.from <= window.to && c.to >= window.from)
    .sort((a, b) => a.from.localeCompare(b.from))
    .map((c) => compareCampaign(c, metrics, report, all));
  const events = report.annotations.map((a) => ({
    id: a.id,
    date: a.date,
    title: a.id.startsWith('mention:') ? a.title.split(' · ').slice(0, 2).join(' · ') : a.title,
    resource: a.resourceId,
    kind:
      a.kind === 'release'
        ? 'release'
        : a.id.startsWith('mention:' + id + ':')
          ? / · (?:Promotion|Page post) · /.test(a.title)
            ? 'promotion'
            : 'discussion'
          : 'note',
  }));
  for (const c of campaigns) {
    if (inWindow(c.from, window))
      events.push({
        id: c.id,
        date: c.from,
        title: c.label + ' · ' + c.channel,
        resource: '',
        kind: 'campaign start',
      });
    if (inWindow(c.to, window))
      events.push({ id: c.id, date: c.to, title: c.label, resource: '', kind: 'campaign end' });
  }
  events.sort((a, b) => b.date.localeCompare(a.date));
  return {
    schemaVersion: 1,
    workspace: config.name,
    project: report.project,
    window,
    demo: config.demo,
    generatedAt: now.toISOString(),
    events,
    metrics,
    history,
    campaigns,
    alerts: growthAlerts(report),
    referrals: projectBrief(report).socialReferrals,
    peers: config.projects.filter((p) => p.id !== id).map(({ id, label }) => ({ id, label })),
    comparison: peer
      ? { project: peer.project.id, rows: benchmark(config, report, peer, now) }
      : undefined,
    guidance:
      'Activity near an event does not establish cause. Discussion dates use UTC. Measurements keep their own calendars. Missing and limited readings are excluded.',
  };
}
