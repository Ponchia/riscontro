import { projectReport } from '../dist/report.js';
import { compareRelease, readReleaseReports, releaseWindows } from '../dist/release-review.js';
import { withDemo } from './example.mjs';
import { date, number, range } from './figure.mjs';

const stories = [
  [
    'bronto-ui',
    'Bluesky',
    'Bluesky post',
    'Check the release first',
    'The release falls in the week before this post. Compare both dates, then look for referrals from the post before repeating the promotion.',
  ],
  [
    'bronto-ui',
    'v0.3.0',
    'Release',
    'Separate the two events',
    'The Bluesky post falls in the week after launch. These windows overlap. Adding the two increases would count some of the same downloads twice.',
  ],
  [
    'bronto-annotations',
    'DEV',
    'DEV article',
    'Check the comments',
    'GitHub days are missing and Cloudflare sampled the second week. Read the article comments for recurring setup problems while you check coverage.',
  ],
  [
    'bronto-annotations',
    'Stack Overflow',
    'Stack Overflow',
    'Check for an answer',
    'The latest snapshot shows no answers. Open the original question before replying. If the same issue keeps coming up, add a worked example to the docs.',
  ],
];
const labels = new Map([
  ['npm.downloads', 'npm downloads'],
  ['github.views', 'GitHub views'],
  ['cloudflare.pageviews', 'Cloudflare pageviews'],
  ['github.clones', 'GitHub clones'],
]);

function discussionExamples() {
  return withDemo(async ({ config, store, now }) => {
    const events = [];
    for (const [id, prefix, name, action, advice] of stories) {
      const report = await projectReport(
        config,
        store,
        id,
        { from: '2026-05-01', to: '2026-06-04' },
        now,
      );
      const matches = report.annotations.filter((a) => a.title.startsWith(prefix));
      if (matches.length !== 1) throw Error('Expected one synthetic event for ' + name);
      const [event] = matches;
      const windows = releaseWindows(event.date);
      const { before, after } = await readReleaseReports(config, store, id, windows, now);
      const rows = compareRelease(before, after, now, { dailyOnly: true });
      const metrics = [];
      for (const [key, label] of labels) {
        const series = rows.filter((r) => r.metric === key);
        if (!series.length) continue;
        if (
          series.length !== 1 ||
          series[0].before.timezone !== 'UTC' ||
          series[0].after.timezone !== 'UTC'
        )
          throw Error('Ambiguous demo comparison');
        metrics.push({ ...series[0], label });
      }
      events.push({ name, action, advice, project: report.project.label, event, windows, metrics });
    }
    return events;
  });
}

function row(metric, esc) {
  const { before, after, relativeChange, absoluteChange, reason } = metric;
  const max = Math.max(before.value ?? 0, after.value ?? 0, 1);
  const side = ({ value }) =>
    value === null
      ? '—'
      : `${number(value)}<i aria-hidden="true" style="width:${((100 * value) / max).toFixed(2)}%"></i>`;
  const signed = (n, text) => (n > 0 ? '+' : '') + text;
  const change =
    absoluteChange === null
      ? 'Withheld'
      : signed(absoluteChange, number(absoluteChange)) +
        (relativeChange === null
          ? ''
          : ` <small>${signed(relativeChange, (relativeChange * 100).toFixed(1))}%</small>`);
  return (
    `<tr><th scope="row">${metric.label}</th><td>${side(before)}</td><td>${side(after)}</td><td>${change}</td></tr>` +
    (reason ? `<tr class="reason"><td colspan="4">${esc(reason)}</td></tr>` : '')
  );
}

const compactRange = (week) =>
  week.from.slice(0, 7) === week.to.slice(0, 7)
    ? Number(week.from.slice(-2)) + '–' + date(week.to)
    : range(week);

export async function explorer(esc) {
  const events = await discussionExamples();
  return `<section class="explorer" aria-label="Synthetic project comparisons">
    <div class="switch" role="group" aria-label="Choose an event" hidden>${events
      .map(
        ({ name, project, event }, i) => `
      <button type="button" aria-controls="event-${i}" aria-pressed="${!i}"><small>${esc(project)}</small>${name}<span>${date(event.date)}</span></button>`,
      )
      .join('')}</div>
    <div aria-live="polite">${events
      .map(
        ({ project, event, windows, metrics, action, advice }, i) => `
    <section id="event-${i}" class="event">
      <div class="event-line">${esc(project)} · ${date(event.date)} 2026${event.needsAnswer ? ' <b>Unanswered</b>' : ''}</div>
      <h2>${esc(event.title.replace(/ (?:\(synthetic\)|· Synthetic)$/, ''))}</h2>
      <table>
        <caption>Seven days on each side · Event day excluded · UTC</caption>
        <thead><tr><th scope="col">Activity</th><th scope="col">Before<small>${compactRange(windows.before)}</small></th><th scope="col">After<small>${compactRange(windows.after)}</small></th><th scope="col">Change</th></tr></thead>
        <tbody>${metrics.map((metric) => row(metric, esc)).join('')}</tbody>
      </table>
      <aside><strong>${action}</strong>${advice}</aside>
    </section>`,
      )
      .join('')}</div>
  </section>`;
}
