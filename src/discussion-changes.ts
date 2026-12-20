import { metrics, reviewedLink } from '../web/reviewed-link.js';
import { addDays, dateInZone } from './time.js';

// These labels are emitted by our discussion collectors. A missing field is
// unknown. In particular a closed question has no comparable answer count.
const fields = new Map<string, string[]>([
  ['Bluesky', ['Replies', 'Likes', 'Reposts']],
  ['Mastodon', ['Replies', 'Favourites', 'Boosts']],
  ['Hacker News', ['Comments', 'Points']],
  ['DEV', ['Comments', 'Reactions']],
  ...Object.entries(metrics),
  ['Stack Overflow', ['Answers', 'Views']],
]);

export function discussionSnapshot(title: string) {
  const [network, target, ...parts] = title.split(' · ');
  if (!network) return;
  const allowed = fields.get(network);
  const stamp = parts.pop();
  if (!allowed || !target || !stamp) return;
  const manual = Object.hasOwn(metrics, network);
  if (manual && !['Promotion', 'Reviewed mention'].includes(target)) return;
  if (
    stamp !== 'Saved file' &&
    !(manual ? /^Reviewed \d{4}-\d\d-\d\d$/ : /^Checked \d{4}-\d\d-\d\d$/).test(stamp)
  )
    return;
  const counts = new Map<string, number>();
  let question: 'unanswered' | 'has answers' | 'restricted' | undefined;
  for (const part of parts) {
    if (
      network === 'Stack Overflow' &&
      (part === 'Closed or restricted' || part === 'No answers')
    ) {
      if (question) return;
      question = part === 'No answers' ? 'unanswered' : 'restricted';
      if (question === 'unanswered') counts.set('Answers', 0);
      continue;
    }
    const match = /^([A-Za-z]+) (0|[1-9]\d{0,15})$/.exec(part);
    if (!match) return;
    const field = match[1]!,
      value = Number(match[2]);
    if (!allowed.includes(field) || counts.has(field) || !Number.isSafeInteger(value)) return;
    if (field === 'Answers') {
      if (question || !value) return;
      question = 'has answers';
    }
    counts.set(field, value);
  }
  if (network === 'Stack Overflow' && !question) return;
  return { network, target, stamp, counts, question };
}

/** Only the visible inbox page needs a baseline. No historical counts
 * should be copied forward as if observed again. */
export function reviewBaseline(
  post: { id: string; title: string; url?: string | undefined; date: string },
  now: Date,
) {
  const link = reviewedLink(post.url);
  if (
    !link ||
    link.url !== post.url ||
    !/^mention:[a-z][a-z0-9_-]{0,63}:[a-f0-9]{64}$/.test(post.id)
  )
    return;
  const previous = discussionSnapshot(post.title);
  if (!previous || previous.network !== link.label) return;
  let earliest = post.date;
  if (previous.stamp !== 'Saved file') {
    const last = previous.stamp.slice('Reviewed '.length);
    if (last < post.date || last >= dateInZone(now)) return;
    try {
      earliest = addDays(last, 1);
    } catch {
      return;
    }
  }
  return { earliest, counts: Object.fromEntries(previous.counts) };
}

/** Recheck under the same SQLite transaction as the write. A saved file
 * has no known observation day. A dated review may replace it explicitly. */
export function canReviewPost(previous: string, current: string) {
  const before = discussionSnapshot(previous),
    after = discussionSnapshot(current);
  if (
    !before ||
    !after ||
    !Object.hasOwn(metrics, before.network) ||
    after.network !== before.network ||
    before.target !== after.target ||
    !after.stamp.startsWith('Reviewed ') ||
    !after.counts.size
  )
    return false;
  if (previous === current) return true;
  if (before.stamp !== 'Saved file' && before.stamp >= after.stamp) return false;
  for (const name of before.counts.keys()) if (!after.counts.has(name)) return false;
  return true;
}

export function discussionChange(previous: string, current: string) {
  const before = discussionSnapshot(previous),
    after = discussionSnapshot(current);
  if (!before || !after || before.network !== after.network || after.stamp === 'Saved file') return;
  if (before.stamp !== 'Saved file' && before.stamp > after.stamp) return;
  const counters = [];
  for (const [name, value] of after.counts) {
    const from = before.counts.get(name);
    if (from !== undefined && value !== from)
      counters.push({ name, from, to: value, delta: value - from });
  }
  const status =
    before.question && after.question && before.question !== after.question
      ? { from: before.question, to: after.question }
      : undefined;
  if (!counters.length && !status) return;
  return { baseline: before.stamp, counters, ...(status ? { status } : {}) };
}

export type DiscussionChange = NonNullable<ReturnType<typeof discussionChange>>;

export function describeChange(change: DiscussionChange) {
  const details = change.counters.map(
    ({ name, from, to, delta }) =>
      name + ' ' + from + ' → ' + to + ' (' + (delta > 0 ? '+' : '') + delta + ')',
  );
  if (change.status) details.push('Question ' + change.status.from + ' → ' + change.status.to);
  return 'Compared with ' + change.baseline + ' · ' + details.join(' · ');
}

function moreReplies(change: DiscussionChange) {
  return change.counters.some(
    (c) => ['Replies', 'Comments', 'Answers'].includes(c.name) && c.delta > 0,
  );
}
export function summarizeChanges(posts: readonly { change?: DiscussionChange }[]) {
  let changed = 0,
    moreResponses = 0,
    firstAnswers = 0;
  for (const { change } of posts) {
    if (!change) continue;
    changed++;
    if (moreReplies(change)) moreResponses++;
    if (change.status?.from === 'unanswered' && change.status.to === 'has answers') firstAnswers++;
  }
  return { changed, moreResponses, firstAnswers };
}

type Candidate = {
  id: string;
  date: string;
  title: string;
  url?: string;
  action: string;
  change?: DiscussionChange;
};
function reason(post: Candidate) {
  if (post.action === 'add') {
    if (post.title.startsWith('Stack Overflow · ') && post.title.includes(' · No answers · '))
      return 'unanswered';
    return 'new';
  }
  const change = post.change;
  if (!change) return;
  if (change.status?.to === 'unanswered') return 'unanswered';
  if (change.status?.from === 'unanswered' && change.status.to === 'has answers')
    return 'first-answer';
  if (moreReplies(change)) return 'more-responses';
  return change.status ? 'question-status' : 'counters';
}
const priorities = [
  'unanswered',
  'first-answer',
  'more-responses',
  'question-status',
  'new',
  'counters',
];
/** Private output only. No raw text, retained credentials or second provider read. */
export function watchChanges(posts: readonly Candidate[]) {
  const items = posts.flatMap((post) => {
    const why = reason(post);
    if (!why) return [];
    const { id, date, url, title, change } = post;
    return [
      {
        reason: why,
        id,
        date,
        url,
        source: title.split(' · ', 1)[0],
        ...(change ? { change } : {}),
      },
    ];
  });
  items.sort(
    (a, b) =>
      priorities.indexOf(a.reason) - priorities.indexOf(b.reason) ||
      b.date.localeCompare(a.date) ||
      a.id.localeCompare(b.id),
  );
  return { items: items.slice(0, 10), omitted: Math.max(0, items.length - 10) };
}
