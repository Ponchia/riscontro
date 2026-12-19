import type { Config } from './config.js';
import type { Store } from './storage/store.js';
import { PulseError } from './errors.js';
import { supportedChange } from './investigations.js';
import { projectReport, seriesIdentity, type MetricCard } from './report.js';
import { dateInZone, previous, reportRange, type DateRange } from './time.js';

export interface ChannelOptions {
  days?: number;
  to?: string;
  compare?: boolean;
}

function comparison(card: MetricCard, window: DateRange, now: Date): MetricCard['comparison'] {
  if (card.comparison.kind === null) return card.comparison;
  const unfinished = window.to >= dateInZone(now, card.timezone);
  if (!unfinished && supportedChange(card, window)) return card.comparison;
  return {
    kind: null,
    previousValue: null,
    absoluteChange: null,
    relativeChange: null,
    baselinePeriod: null,
    reason: unfinished
      ? 'This window has not ended in the source timezone.'
      : 'The observations do not support the recorded change.',
  };
}

function compact(card: MetricCard, window: DateRange, now: Date, compare: boolean) {
  const {
    resourceId,
    provider,
    metric,
    dimensions,
    label,
    unit,
    timezone,
    scope,
    methodology,
    latestPeriod,
    caveat,
  } = card;
  const snapshot = card.aggregation === 'latest';
  const dailyDetail = card.aggregation === 'none';
  return {
    resourceId,
    provider,
    metric,
    label,
    dimensions,
    unit,
    scope,
    timezone,
    methodology,
    kind: snapshot ? 'snapshot' : dailyDetail ? 'last_observed_day' : 'window',
    value: dailyDetail ? card.latestValue : card.value,
    latestPeriod,
    observedDays: card.coverage.observedDays,
    expectedDays: card.coverage.expectedDays,
    quality: card.coverage.qualities,
    coverage: card.coverage.status,
    caveat,
    ...(compare ? { comparison: comparison(card, window, now) } : {}),
  };
}

function withCurrentSnapshots(completed: MetricCard[], today: MetricCard[]) {
  const latest = today.filter((card) => card.aggregation === 'latest' && card.value !== null);
  const updated = new Set(latest.map(seriesIdentity));
  // Missing cards have no observed methodology or dimensions to match against.
  const source = (card: MetricCard) => JSON.stringify([card.resourceId, card.metric, card.scope]);
  const available = new Set(latest.map(source));
  return [
    ...completed.filter(
      (card) =>
        card.aggregation !== 'latest' ||
        (card.coverage.status === 'unavailable'
          ? !available.has(source(card))
          : !updated.has(seriesIdentity(card))),
    ),
    ...latest,
  ];
}

function sectionFor(card: MetricCard) {
  if (card.provider === 'gsc' || card.provider === 'bing') return 'search';
  if (
    card.evidenceClass === 'distribution' ||
    ['npm', 'artifacthub', 'dockerhub', 'pypi'].includes(card.provider)
  )
    return 'distribution';
  return card.provider === 'github' ? 'repository' : 'other';
}

/** A read-only index of evidence. No cross-provider totals or raw search terms. */
export async function channelReview(
  config: Config,
  store: Store,
  projectId: string,
  options: number | ChannelOptions = 28,
  now = new Date(),
) {
  const {
    days = 28,
    to,
    compare = false,
  } = typeof options === 'number' ? { days: options } : options;
  const window = reportRange({ days, to }, now);
  const today = dateInZone(now);
  if (window.to >= today) throw new PulseError('CONFIG', 'Choose a completed UTC date for --to.');
  const completed = await projectReport(config, store, projectId, window, now);
  // Comparisons and historical reviews must never read a newer counter.
  const asOf = compare || to !== undefined ? window.to : today;
  let cards = completed.cards;
  if (asOf === today) {
    const current = await projectReport(config, store, projectId, { from: today, to: today }, now);
    cards = withCurrentSnapshots(cards, current.cards);
  }
  const sections: Record<ReturnType<typeof sectionFor>, ReturnType<typeof compact>[]> = {
    search: [],
    distribution: [],
    repository: [],
    other: [],
  };
  for (const card of cards) sections[sectionFor(card)].push(compact(card, window, now, compare));
  return {
    schemaVersion: 1,
    project: completed.project,
    demo: completed.demo,
    window,
    asOf,
    ...(compare ? { comparisonWindow: previous(window) } : {}),
    ...sections,
    warnings: completed.warnings,
    guidance:
      'Keep sources separate. Google AI is a subset of overall search. Archive downloads, listing views and registry pulls do not establish installations.',
  };
}
function display(value: number | null, unit: string) {
  if (value === null) return '—';
  return unit === 'ratio' ? `${(100 * value).toFixed(2)}%` : `${Number(value.toFixed(2))} ${unit}`;
}

function describeChange(change: MetricCard['comparison'], unit: string) {
  const delta = change.absoluteChange;
  if (delta === null) return 'Withheld · ' + change.reason;
  const signed = (n: number) => {
    if (n === 0) return '0';
    const magnitude = Math.abs(n);
    return (n > 0 ? '+' : '-') + (magnitude < 0.01 ? '<0.01' : Number(magnitude.toFixed(2)));
  };
  const difference = unit === 'ratio' ? signed(delta * 100) + ' percentage points' : signed(delta);
  const relative =
    change.relativeChange === null ? '' : ` (${signed(change.relativeChange * 100)}%)`;
  const baseline = display(change.previousValue, unit);
  return change.kind === 'net_change'
    ? `Net ${difference} since ${change.baselinePeriod?.to} · was ${baseline}`
    : `Change ${difference}${relative} · was ${baseline}`;
}

export function formatChannels(review: Awaited<ReturnType<typeof channelReview>>) {
  const lines = [
    `${review.demo ? 'SYNTHETIC DEMO · ' : ''}${review.project.label} · ${review.window.from} to ${review.window.to} · counters through ${review.asOf}`,
  ];
  if (review.comparisonWindow) {
    lines.push(`Compared with ${review.comparisonWindow.from} to ${review.comparisonWindow.to}`);
  }
  for (const section of ['search', 'distribution', 'repository', 'other'] as const) {
    if (!review[section].length) continue;
    lines.push('', section.toUpperCase());
    for (const item of review[section]) {
      const label =
        item.dimensions.asset && !item.label.includes(item.dimensions.asset)
          ? item.label + ' · ' + item.dimensions.asset
          : item.label;
      const period =
        item.kind === 'window'
          ? `${item.observedDays}/${item.expectedDays} days`
          : `${item.kind === 'snapshot' ? 'snapshot' : 'daily value'} ${item.latestPeriod?.to ?? 'unavailable'}`;
      lines.push(
        `${item.resourceId} · ${label}  ${display(item.value, item.unit)}  (${period} · ${item.timezone}${item.quality.length ? ' · ' + item.quality.join(', ') : ''})`,
      );
      if (item.comparison) lines.push('  ' + describeChange(item.comparison, item.unit));
    }
  }
  return [...lines, '', ...review.warnings, review.guidance].join('\n');
}
