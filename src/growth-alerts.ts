import type { MetricCard, ProjectReport } from './report.js';
import { addDays, dateInZone } from './time.js';

const counts = new Set([
  'github.views',
  'github.clones',
  'npm.downloads',
  'pypi.downloads',
  'plausible.pageviews',
  'umami.pageviews',
  'matomo.pageviews',
  'cloudflare.pageviews',
  'gsc.clicks',
  'bing.clicks',
]);
export function dailyCard(card: MetricCard) {
  return counts.has(card.metric) && card.aggregation === 'sum';
}
export type GrowthAlert = {
  date: string;
  kind: 'spike' | 'drop' | 'unanswered' | 'increase' | 'decline';
  summary: string;
  action: string;
  resource?: string;
  metric?: string;
};
export function observed(card: MetricCard, now: Date) {
  const today = dateInZone(now, card.timezone);
  return card.points.filter(
    (p) =>
      p.from === p.to &&
      p.date === p.to &&
      p.date < today &&
      p.quality === 'observed' &&
      Number.isSafeInteger(p.value) &&
      p.value >= 0,
  );
}

/** One most recent daily signal per comparable series. Keep declines,
 * unanswered questions and increases actionable without ranking unlike units. */
export function growthAlerts(report: ProjectReport): GrowthAlert[] {
  const now = new Date(report.generatedAt);
  const alerts: GrowthAlert[] = [];
  if (report.discussions?.unanswered)
    alerts.push({
      date: report.window.to,
      kind: 'unanswered',
      summary:
        report.discussions.unanswered +
        (report.discussions.unanswered === 1 ? ' question' : ' questions') +
        ' without answers at last check',
      action: 'Check for a newer reply and answer questions that still need help.',
    });
  for (const card of report.cards) {
    if (!dailyCard(card) || !card.points.length) continue;
    const points = observed(card, now);
    const title = card.resourceId + ' · ' + card.label;
    const details = { resource: card.resourceId, metric: card.metric };
    const action = (up: boolean) => {
      if (!up)
        return 'Check collection health and recent releases before interpreting the decline.';
      if (card.unit === 'downloads' || card.unit === 'clones')
        return 'Compare release dates and automated builds before interpreting this as new adoption.';
      if (card.unit === 'clicks')
        return 'Review search queries and landing pages for changes in visibility.';
      return 'Check nearby releases, campaigns and referrals before attributing the increase.';
    };
    const change = card.comparison;
    if (
      change.kind === 'period_change' &&
      change.absoluteChange !== null &&
      change.relativeChange !== null &&
      points.length === card.coverage.expectedDays &&
      report.window.to < dateInZone(now, card.timezone) &&
      Math.abs(change.absoluteChange) >= 10 &&
      Math.abs(change.relativeChange) >= 0.3
    ) {
      const up = change.absoluteChange > 0;
      alerts.push({
        ...details,
        date: report.window.to,
        kind: up ? 'increase' : 'decline',
        summary:
          title +
          ' · ' +
          change.previousValue +
          ' → ' +
          card.value +
          ' vs previous period (' +
          Math.round(change.relativeChange * 100) +
          '%)',
        action: action(up),
      });
    }
    for (let i = points.length - 1; i >= 7; i--) {
      const point = points[i]!;
      if (points[i - 7]!.date !== addDays(point.date, -7)) continue;
      const median = points
        .slice(i - 7, i)
        .map((p) => p.value)
        .sort((a, b) => a - b)[3]!;
      const delta = point.value - median;
      if (Math.abs(delta) < Math.max(10, median * 0.5)) continue;
      alerts.push({
        ...details,
        date: point.date,
        kind: delta > 0 ? 'spike' : 'drop',
        summary:
          title +
          ' · ' +
          point.value +
          ' vs previous seven-day median ' +
          median +
          ' (' +
          card.timezone +
          ')',
        action: action(delta > 0),
      });
      break;
    }
  }
  return alerts.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
}
