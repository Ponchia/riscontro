import { projectReport } from '../dist/report.js';
import { projectBrief } from '../dist/brief.js';
import { linkedinPosts } from '../dist/collectors/linkedin.js';
import { discussionEntries } from '../dist/mentions.js';
import { canReviewLinkedin, discussionChange } from '../dist/discussion-changes.js';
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
    return { events, linkedin: await referralExample(config, store, now) };
  });
}

// Keep the fixture read-only. Compare two synthetic reviewed records in memory.
// Only counts and dates are rendered, never a post URL, ID or author.
async function referralExample(config, store, now) {
  const project = config.projects.find((p) => p.id === 'bronto-ui');
  const resource = config.resources.find((r) => r.id === 'ui-repo');
  const report = await projectReport(
    config,
    store,
    project.id,
    { from: '2026-05-08', to: '2026-06-04' },
    now,
  );
  const referral = projectBrief(report).socialReferrals?.items.find(
    (row) => row.network === 'LinkedIn' && row.resourceId === resource.id,
  );
  if (!referral || referral.trackedInWindow || referral.metric !== 'github.referral_views')
    throw Error('Expected a synthetic LinkedIn referral without a tracked post.');
  function read(day, comments, reactions) {
    const data = linkedinPosts(
      [
        {
          url: 'https://www.linkedin.com/feed/update/urn:li:activity:12345/',
          visibility: 'PUBLIC',
          kind: 'promotion',
          date: '2026-05-24',
          comments,
          reactions,
        },
      ],
      {},
      now,
      100,
    );
    return discussionEntries({ project, resource }, data, now, false, day)[0];
  }
  const checks = { from: '2026-05-26', to: '2026-06-04' };
  const earlier = read(checks.from, 2, 14),
    later = read(checks.to, 5, 23);
  if (earlier.id !== later.id || !canReviewLinkedin(earlier.title, later.title))
    throw Error('The review must match the original promotion.');
  const change = discussionChange(earlier.title, later.title);
  const counter = (name) => change.counters.find((c) => c.name === name);
  return {
    referral,
    checks,
    published: earlier.date,
    comments: counter('Comments'),
    reactions: counter('Reactions'),
  };
}

function walkthrough({ referral, checks, published, comments, reactions }) {
  const change = ({ from, to, delta }) => `${number(from)} → ${number(to)} (+${number(delta)})`;
  return `<section class="referral-demo" id="linkedin" aria-labelledby="linkedin-heading">
    <h2 id="linkedin-heading">Which LinkedIn post should I check?</h2>
    <p>Follow a fictional Bronto UI promotion from the project briefing to a later check of the conversation.</p>
    <div class="switch" role="group" aria-label="LinkedIn walkthrough" hidden>
      <button type="button" aria-controls="referral-find" aria-pressed="true">1. Referral</button>
      <button type="button" aria-controls="referral-post" aria-pressed="false">2. Post</button>
      <button type="button" aria-controls="referral-check" aria-pressed="false">3. Follow-up</button>
    </div>
    <div aria-live="polite">
      <article id="referral-find">
        <small>GitHub top ten · ${range(referral.period)} 2026</small>
        <h3>${number(referral.value)} views from LinkedIn</h3>
        <p>The project has no LinkedIn posts on file. Check your campaign calendar and public mentions. GitHub lists the referring host, so the exact post is still unknown.</p>
      </article>
      <article id="referral-post">
        <small>Published ${date(published)} · Checked ${date(checks.from)} 2026</small>
        <h3>${number(comments.from)} comments · ${number(reactions.from)} reactions</h3>
        <p>You find your own public launch post. Save the original link as a promotion. Keep the publication date on the timeline and record when you checked the counts.</p>
      </article>
      <article id="referral-check">
        <small>Manual checks · ${range(checks)} 2026</small>
        <h3>Comments ${change(comments)}</h3>
        <strong>Reactions ${change(reactions)}</strong>
        <p>Read the replies for questions you can answer. Counts can fall as well as rise. These net changes cannot tell you who visited GitHub.</p>
      </article>
    </div>
  </section>`;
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
  const { events, linkedin } = await discussionExamples();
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
  </section>${walkthrough(linkedin)}`;
}
