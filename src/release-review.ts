import type { Config } from './config.js';
import { RiscontroError } from './errors.js';
import { evaluateDailyCountEvidence } from './evidence-compatibility.js';
import { metricScope, projectReport, type MetricCard, type ProjectReport } from './report.js';
import type { Store } from './storage/store.js';
import { addDays, day, dateInZone, days, type DateRange } from './time.js';

export function releaseWindows(date: string, count = 7) {
  day(date);
  if (!Number.isInteger(count) || count < 1 || count > 90)
    throw new RiscontroError('CONFIG', 'Choose 1 to 90 days on each side of the release.');
  return {
    releaseDate: date,
    daysPerSide: count,
    before: { from: day(addDays(date, -count)), to: day(addDays(date, -1)) },
    after: { from: day(addDays(date, 1)), to: day(addDays(date, count)) },
  };
}

export async function readReleaseReports(
  config: Config,
  store: Store,
  projectId: string,
  windows: ReturnType<typeof releaseWindows>,
  now: Date,
) {
  const project = config.projects.find((p) => p.id === projectId);
  if (!project) throw new RiscontroError('NOT_FOUND', 'Project was not found.');
  const read = async (window: DateRange) => {
    const snapshot = await store.reportingSnapshot({ ...config, projects: [project] }, window);
    return projectReport(config, snapshot, projectId, window, now);
  };
  const before = await read(windows.before);
  const after = await read(windows.after);
  return { before, after };
}

function period(card: MetricCard | undefined, window: DateRange, now: Date, timezone: string) {
  const pending = window.to >= dateInZone(now, timezone);
  const unfinished = 'This window has not ended in the source timezone.';
  if (!card)
    return {
      value: null,
      reason: pending ? unfinished : 'No matching series in this window.',
      observedDays: 0,
      timezone,
    };
  const decision = evaluateDailyCountEvidence(card, days(window));
  const reason = pending ? unfinished : (decision.issues[0]?.message ?? null);
  return {
    value: reason === null ? card.value : null,
    reason,
    observedDays: card.coverage.observedDays,
    quality: card.coverage.qualities,
    latestCollectedAt: card.latestCollectedAt,
    timezone: card.timezone,
  };
}

/** Match only the same source, dimensions and method. Never compare two collectors. */
export function compareRelease(
  before: ProjectReport,
  after: ProjectReport,
  now: Date,
  filter: { resourceId?: string; metric?: string; dailyOnly?: boolean },
) {
  // Calendar and effective mapping segments can share a series key. Never
  // let the last segment silently replace another in either window.
  const ambiguous = new Set<string>();
  const observed = new Set<string>();
  const index = (report: ProjectReport) => {
    const cards = new Map<string, MetricCard>();
    for (const card of report.cards) {
      if (filter.dailyOnly && card.aggregation !== 'sum') continue;
      if (filter.resourceId && card.resourceId !== filter.resourceId) continue;
      if (filter.metric && card.metric !== filter.metric) continue;
      if (card.coverage.status !== 'unavailable') observed.add(metricScope(card));
      if (cards.has(card.key)) ambiguous.add(card.key);
      else cards.set(card.key, card);
    }
    return cards;
  };
  const a = index(before),
    b = index(after);
  // With a cold start or a pending period the other side can contain only a
  // placeholder for an observed series. Do not count it as a second metric.
  const keys = [...new Set([...a.keys(), ...b.keys()])].filter((key) => {
    const card = a.get(key) ?? b.get(key)!;
    return card.coverage.status !== 'unavailable' || !observed.has(metricScope(card));
  });
  return keys.sort().map((key) => {
    const first = a.get(key),
      last = b.get(key);
    const card = first ?? last!;
    const conflict = ambiguous.has(key);
    const ambiguousPeriod = {
      value: null,
      observedDays: null,
      timezone: undefined,
      reason:
        'Multiple calendar or mapping segments share this metric. Inspect each period separately.',
    };
    const left = conflict
        ? ambiguousPeriod
        : period(first, before.window, now, first?.timezone ?? card.timezone),
      right = conflict
        ? ambiguousPeriod
        : period(last, after.window, now, last?.timezone ?? card.timezone);
    const reason =
      left.reason ??
      right.reason ??
      (first?.timezone !== last?.timezone ||
      first?.unit !== last?.unit ||
      JSON.stringify(first?.scope) !== JSON.stringify(last?.scope)
        ? 'Source calendar, unit or scope changed.'
        : null);
    const change =
      !reason && left.value !== null && right.value !== null ? right.value - left.value : null;
    return {
      seriesKey: key,
      resourceId: card.resourceId,
      metric: card.metric,
      label: card.label,
      unit: card.unit,
      methodology: card.methodology,
      scope: card.scope,
      caveat: card.caveat,
      before: left,
      after: right,
      absoluteChange: change,
      relativeChange:
        change !== null && left.value !== null && left.value > 0 ? change / left.value : null,
      reason,
    };
  });
}
