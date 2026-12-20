import {
  investigateProject,
  supportedChange,
  type ProjectInvestigation,
} from './investigations.js';
import type { ProjectGraph } from './project-graph.js';
import type { ProjectReport } from './report.js';
import { socialReferrals } from './social-referrals.js';

export interface Finding {
  kind: 'coverage' | 'quality' | 'interpretation' | 'change' | 'baseline';
  resourceId: string;
  metric?: string;
  message: string;
  evidence: Record<string, string | number | null>;
}
export interface Brief {
  schemaVersion: 1;
  project: ProjectReport['project'];
  window: ProjectReport['window'];
  generatedAt: string;
  demo: boolean;
  findings: Finding[];
  omittedFindings: number;
  annotations: ProjectReport['annotations'];
  discussions?: ReturnType<typeof discussionBrief>;
  socialReferrals?: ReturnType<typeof socialReferrals>;
  warnings: string[];
  limitation: string;
  evidence: ProjectReport['evidence'];
  websites?: ProjectReport['websites'];
  /** Leads to verify, derived from the same report as `findings`; see investigations.ts. */
  investigation: ProjectInvestigation;
  /** Present only when the caller supplies the project's declared resource map. */
  resources?: ProjectGraph;
}
const networks = [
  'Bluesky',
  'Mastodon',
  'LinkedIn',
  'Reddit',
  'X',
  'YouTube',
  'Hacker News',
  'DEV',
  'Stack Overflow',
];
/** Only return known names and aggregate counts. Never promote free text from
 * a saved annotation to a source label or a suggested action. */
export function discussionBrief(report: ProjectReport) {
  if (!report.discussions) return;
  const counts = new Map<string, number>();
  let linkedinPageOrPromotion = 0,
    promotions = 0;
  const prefix = 'mention:' + report.project.id + ':';
  for (const entry of report.annotations) {
    if (entry.kind !== 'note' || !entry.id.startsWith(prefix)) continue;
    const network = entry.title.split(' · ', 1)[0]!;
    const name = networks.includes(network) ? network : 'Other';
    if (/^LinkedIn · (Promotion|Page post) · /.test(entry.title)) {
      linkedinPageOrPromotion++;
      promotions++;
    } else if (/^(Reddit|X|YouTube) · Promotion · /.test(entry.title)) promotions++;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const sources = [...networks, 'Other']
    .filter((name) => counts.has(name))
    .map((name) => ({ name, tracked: counts.get(name)! }));
  const nextCheck = report.discussions.unanswered
    ? 'Open the unanswered questions and check for recent replies before offering help.'
    : report.discussions.releaseInPeriod
      ? 'Compare activity around the post and the release separately. Check whether their dates overlap.'
      : 'Check replies for recurring requests or gaps in the documentation.';
  return {
    ...report.discussions,
    sources,
    ...(linkedinPageOrPromotion ? { linkedinPageOrPromotion } : {}),
    ...(promotions ? { promotions } : {}),
    nextCheck,
    limitation:
      'Partial coverage. Counts reflect tracked posts in this period. Activity does not establish cause.',
  };
}

const display = (n: number) => (Number.isInteger(n) ? String(n) : Number(n.toFixed(4)).toString());
/** Deterministic evidence summaries. No LLM, identity attribution or causal claims. */
export function projectBrief(report: ProjectReport, maximum = 20, graph?: ProjectGraph): Brief {
  if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 100)
    throw new RangeError('Brief limit must be between 1 and 100.');
  const findings: Finding[] = [];
  const resources = [...new Set(report.cards.map((c) => c.resourceId))].sort();
  for (const resourceId of resources) {
    const cards = report.cards.filter((c) => c.resourceId === resourceId);
    const gaps = cards.filter(
      (c) => c.coverage.status !== 'complete' && c.aggregation !== 'latest',
    );
    if (gaps.length)
      findings.push({
        kind: 'coverage',
        resourceId,
        message: `${resourceId}: ${gaps.length} metric series have missing or unavailable dates. Observed subtotals must not be treated as full-period totals.`,
        evidence: {
          affectedSeries: gaps.length,
          requestedFrom: report.window.from,
          requestedTo: report.window.to,
        },
      });
    const qualities = [
      ...new Set(cards.flatMap((c) => c.coverage.qualities).filter((q) => q !== 'observed')),
    ].sort();
    if (qualities.length)
      findings.push({
        kind: 'quality',
        resourceId,
        message: `${resourceId}: ${qualities.join(', ')} values are present. Unqualified growth comparisons are withheld.`,
        evidence: {
          qualities: qualities.join(','),
          requestedFrom: report.window.from,
          requestedTo: report.window.to,
        },
      });
  }
  for (const signal of report.evidence.signals)
    findings.push({
      kind: 'interpretation',
      resourceId: signal.resourceId,
      metric: signal.metric,
      message: signal.message,
      evidence: { code: signal.code, ...signal.evidence },
    });
  for (const card of [...report.cards].sort((a, b) => a.key.localeCompare(b.key))) {
    const change = card.comparison.absoluteChange;
    if (change === null || change === 0) continue;
    // A comparison that no longer agrees with its own card is not restated.
    if (!supportedChange(card, report.window)) continue;
    const direction = change > 0 ? 'increased' : 'decreased';
    const basis =
      card.comparison.kind === 'net_change'
        ? 'between the two recorded snapshots'
        : 'against the preceding equal-length period';
    findings.push({
      kind: 'change',
      resourceId: card.resourceId,
      metric: card.metric,
      message: `${card.label} ${direction} by ${display(Math.abs(change))} ${card.unit} ${basis}.`,
      evidence: {
        currentValue: card.value,
        previousValue: card.comparison.previousValue,
        absoluteChange: change,
        relativeChange: card.comparison.relativeChange,
        baselineFrom: card.comparison.baselinePeriod?.from ?? null,
        baselineTo: card.comparison.baselinePeriod?.to ?? null,
        currentFrom: report.window.from,
        currentTo: report.window.to,
        timezone: card.timezone,
        methodology: card.methodology,
      },
    });
  }
  if (!findings.some((f) => f.kind === 'change'))
    findings.push({
      kind: 'baseline',
      resourceId: '',
      message:
        'No supported non-zero change was established for this period. This can mean unchanged comparable data or an insufficient baseline, not absence of interest.',
      evidence: {
        comparableSeries: report.cards.filter((c) => c.comparison.absoluteChange !== null).length,
      },
    });
  const discussions = discussionBrief(report);
  const referrals = socialReferrals(report, discussions?.sources);
  return {
    schemaVersion: 1,
    project: report.project,
    window: report.window,
    generatedAt: report.generatedAt,
    demo: report.demo,
    findings: findings.slice(0, maximum),
    omittedFindings: Math.max(0, findings.length - maximum),
    annotations: report.annotations.filter((a) => !a.id.startsWith('mention:')),
    ...(discussions ? { discussions } : {}),
    ...(referrals ? { socialReferrals: referrals } : {}),
    warnings: report.warnings,
    evidence: report.evidence,
    ...(report.websites?.length ? { websites: report.websites } : {}),
    limitation: report.evidence.limitation + ' Release annotations provide context only.',
    investigation: investigateProject(report, maximum, graph),
    ...(graph ? { resources: graph } : {}),
  };
}
function prose(value: string): string {
  return value
    .replace(/[\r\n\t]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/([\\`*_{}\[\]#|])/g, '\\$1');
}
export function markdownBrief(brief: Brief): string {
  // A limitation shared by several leads is printed with the first lead that carries it.
  const printed = new Set<string>();
  const once = (text: string) => !printed.has(text) && Boolean(printed.add(text));
  return [
    `# ${prose(brief.project.label)} — project briefing`,
    '',
    `${brief.window.from} → ${brief.window.to}${brief.demo ? ' · SYNTHETIC DEMO' : ''}`,
    '',
    brief.limitation,
    '',
    ...brief.findings.map((f) => `- ${prose(f.message)}`),
    ...(brief.omittedFindings
      ? [
          '',
          `${brief.omittedFindings} additional findings omitted; inspect the full project report.`,
        ]
      : []),
    ...(brief.investigation.findings.length
      ? [
          '',
          '## What to verify next',
          prose(brief.investigation.limitation) +
            ' A limit shared by several leads is printed once.',
          ...brief.investigation.findings.flatMap((lead) => [
            // Reason IDs are fixed constants; every other field is escaped.
            '- `' + lead.reason + '` ' + prose(lead.summary),
            ...lead.limitations.filter(once).map((text) => '  - Limit: ' + prose(text)),
            ...lead.nextChecks.map((step) => '  - Verify: ' + prose(step.text)),
          ]),
          ...(brief.investigation.omittedFindings
            ? [
                '',
                `${brief.investigation.omittedFindings} additional leads omitted; request a higher limit or inspect the full project report.`,
              ]
            : []),
        ]
      : []),
    ...(brief.websites?.length
      ? [
          '',
          '## Declared website sources',
          'These owner-declared primary source choices do not represent verified people; providers are never added together.',
          ...brief.websites.map(
            (site) =>
              '- ' +
              prose(site.hostname) +
              ': status ' +
              site.status +
              '; preferred ' +
              prose(site.source ?? 'none') +
              '; pageviews ' +
              (site.value === null ? 'unavailable' : String(site.value)) +
              '. ' +
              prose(site.reason),
          ),
        ]
      : []),
    ...(brief.socialReferrals
      ? [
          '',
          '## Social referrals',
          brief.socialReferrals.guidance,
          '',
          ...brief.socialReferrals.items.map(
            (item) =>
              '- ' +
              [
                item.network + ' (' + item.host + ')',
                item.label + ' ' + item.value,
                prose(item.resourceId),
                (item.period.from === item.period.to
                  ? item.period.to
                  : item.period.from + ' to ' + item.period.to) +
                  ' ' +
                  item.timezone,
                item.trackedInWindow
                  ? 'Tracked posts in report ' + item.trackedInWindow
                  : 'No tracked posts in report',
              ].join(' · '),
          ),
          ...(brief.socialReferrals.omitted
            ? ['', 'Additional readings omitted · ' + brief.socialReferrals.omitted]
            : []),
        ]
      : []),
    ...(brief.discussions
      ? [
          '',
          '## Public discussions',
          'Tracked ' + brief.discussions.tracked + ' · Latest ' + brief.discussions.latest + ' UTC',
          '',
          brief.discussions.sources.map((s) => s.name + ' ' + s.tracked).join(' · '),
          ...(brief.discussions.promotions
            ? [
                '',
                (brief.discussions.promotions === brief.discussions.linkedinPageOrPromotion
                  ? 'Includes LinkedIn Page posts or promotions · '
                  : 'Includes promotions or Page posts · ') + brief.discussions.promotions,
              ]
            : []),
          ...(brief.discussions.unanswered
            ? ['', 'Questions with no answers at last check · ' + brief.discussions.unanswered]
            : []),
          ...(brief.discussions.releaseInPeriod
            ? ['', 'A release also falls in this period.']
            : []),
          '',
          brief.discussions.nextCheck,
          '',
          brief.discussions.limitation,
        ]
      : []),
    ...(brief.annotations.length
      ? [
          '',
          '## Recorded context',
          ...brief.annotations.slice(0, 20).map((a) => `- ${a.date}: ${prose(a.title)}`),
        ]
      : []),
    ...(brief.warnings.length
      ? [
          '',
          '## Collection and interpretation notes',
          ...brief.warnings.map((w) => `- ${prose(w)}`),
        ]
      : []),
    '',
  ].join('\n');
}
