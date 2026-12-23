import type { DatabaseSync } from 'node:sqlite';
import { addDays, dateInZone } from '../time.js';
import { clearLead } from './advice.js';
import {
  age,
  audience,
  contentAccounts,
  libraryItems,
  type Audience,
  type LibraryItem,
} from './library.js';
import { contentMetrics, platformLabel, type ContentMetric, type Counts } from './platforms.js';

/** Counts keep growing after publication. Younger posts are shown and never ranked. */
export const settleDays = 7;
/** Fewer posts than this have no meaningful "usual". */
export const minimumPosts = 4;
const minimumGroup = 3;
/** Twice almost nothing is not a strong start. */
const minimumStart = 10;
/** Long enough for most followers to have forgotten a post, or to have missed it. */
const restingDays = 120;
/** Answers, repositories and link votes are not posts that an author publishes twice. */
const oneOff = new Set(['stackoverflow', 'huggingface', 'hackernews', 'lobsters']);
/** Every post has a weekday, so chance alone makes one look good. Ask for more. */
const minimumWeekday = 5;
const minimumDates = 3;
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface ReportedPost {
  id: string;
  platform: string;
  label: string;
  url: string;
  title: string;
  /** Added by the owner, so the title can be changed. */
  own: boolean;
  format: string;
  topic: string;
  published: string;
  counts: Counts;
  /** Times the median for the same platform and metric in this period. */
  multiple: number | null;
  /** What `multiple` compares: everyone's first seven days, or the counts so far. */
  basis: 'week' | 'total' | null;
  settled: boolean;
  /** A young post against others when they were exactly as old. */
  pace: { days: number; multiple: number } | null;
}
export interface PlatformSummary {
  platform: string;
  label: string;
  posts: number;
  metric: ContentMetric | null;
  usual: number | null;
  /** Usual after the first seven days, once enough posts were followed that long. */
  week: number | null;
  settled: number;
}
export interface Pattern {
  kind: 'topic' | 'format' | 'weekday';
  name: string;
  posts: number;
  multiple: number;
  /** Too large a lead to put down to luck. Only these become a suggestion. */
  clear: boolean;
}
export interface Suggestion {
  /** Stable, so an answer is remembered. Empty when there is nothing to answer. */
  key: string;
  title: string;
  detail: string;
  /** Loses its value within days. */
  urgent?: boolean;
  /** What the text rests on, for a translation without titles. */
  facts?: { place?: string; date?: string; multiple?: number; count?: number };
}
export interface ContentReport {
  window: { from: string; to: string };
  /** Posts in the whole library, not only in this period. */
  total: number;
  posts: ReportedPost[];
  platforms: PlatformSummary[];
  best: ReportedPost[];
  /** Older strong posts, whatever period is on screen. Compared with the whole library. */
  again: ReportedPost[];
  patterns: Pattern[];
  weeks: { from: string; posts: number }[];
  /** Most useful first. `suggestion` is the first of them. */
  suggestions: Suggestion[];
  suggestion: Suggestion;
  accounts: {
    platform: string;
    label: string;
    handle: string;
    /** The publication name, for services read with a key. */
    name: string | null;
    checked: number | null;
    issue: string | null;
    /** Followers or subscribers, where the platform shares them. */
    audience: Audience | null;
  }[];
}
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};
const dated = (date: string) =>
  new Date(date + 'T12:00Z').toLocaleDateString('en-GB', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const round = (value: number) => Math.round(value * 10) / 10;
const monday = (date: string) => addDays(date, -((new Date(date + 'T00:00Z').getUTCDay() + 6) % 7));
const settled = (item: LibraryItem) => age(item.published, item.seen) >= settleDays;

interface Standing {
  multiple: number;
  basis: 'week' | 'total';
}
/** Day seven, or a neighbour when that check was missed. */
const firstWeek = (item: LibraryItem, metric: ContentMetric) => {
  const by = item.early[metric];
  return by?.[7] ?? by?.[8] ?? by?.[6];
};
/** Undefined below the minimum, and when the usual result is nothing. */
const usually = (values: number[]) =>
  (values.length >= minimumPosts ? median(values) : 0) || undefined;

/** After the first day, and before the post is compared like all others. */
function pace(item: LibraryItem, others: LibraryItem[], metric: ContentMetric) {
  const days = age(item.published, item.seen);
  const now = item.early[metric]?.[days];
  if (days < 2 || days >= settleDays || now === undefined) return null;
  const usual = usually(
    others.flatMap((other) => (other === item ? [] : (other.early[metric]?.[days] ?? []))),
  );
  return usual ? { days, multiple: round(now / usual), now } : null;
}

const reported = (item: LibraryItem, standing?: Standing): ReportedPost => {
  const { handle, seen: _, early: __, ...rest } = item;
  return {
    ...rest,
    title:
      item.title || platformLabel(item.platform) + ' ' + item.format + ', ' + dated(item.published),
    own: !handle,
    label: platformLabel(item.platform),
    multiple: standing ? round(standing.multiple) : null,
    basis: standing?.basis ?? null,
    settled: settled(item),
    pace: null,
  };
};
/** Strong posts old enough to share again and not repeated since. */
function worthRepeating(library: LibraryItem[], today: string) {
  const until = addDays(today, -restingDays);
  const groups = new Map<string, LibraryItem[]>();
  // Newest first, so a title met before belongs to a later post.
  const titles = new Set<string>();
  const old: LibraryItem[] = [];
  for (const item of library) {
    const group = groups.get(item.platform);
    if (group) group.push(item);
    else groups.set(item.platform, [item]);
    const title = item.title.trim().toLowerCase();
    if (title && item.published <= until && !titles.has(title) && !oneOff.has(item.platform))
      old.push(item);
    titles.add(title);
  }
  const usual = new Map(
    [...groups].map(([platform, items]) => {
      const ready = items.filter(settled),
        metric = leading(ready);
      const values = metric ? ready.flatMap((item) => item.counts[metric] ?? []) : [];
      return [platform, { metric, value: values.length >= minimumPosts ? median(values) : 0 }];
    }),
  );
  return old
    .flatMap((item) => {
      const { metric, value } = usual.get(item.platform)!;
      const count = metric ? item.counts[metric] : undefined;
      return count !== undefined && value > 0 && count / value >= 2
        ? [{ item, multiple: count / value }]
        : [];
    })
    .sort((a, b) => b.multiple - a.multiple || a.item.id.localeCompare(b.item.id))
    .slice(0, 3)
    .map(({ item, multiple }) => reported(item, { multiple, basis: 'total' }));
}

/** The metric most settled posts have. Ties follow the order of contentMetrics. */
function leading(items: LibraryItem[]): ContentMetric | null {
  let best: ContentMetric | null = null,
    most = 0;
  for (const metric of contentMetrics) {
    const covered = items.filter((item) => item.counts[metric] !== undefined).length;
    if (covered > most) [best, most] = [metric, covered];
  }
  return best;
}

export function contentReport(
  db: DatabaseSync,
  workspace: string,
  now: Date,
  days = 90,
  /** Reads the whole library, so only the page that shows older posts asks for it. */
  older = false,
): ContentReport {
  const to = dateInZone(now),
    from = addDays(to, 1 - days);
  const library = older ? libraryItems(db, workspace, '') : undefined;
  const items = library
    ? library.filter((item) => item.published >= from)
    : libraryItems(db, workspace, from);
  const { total, latest } = db
    .prepare(
      'SELECT count(*) AS total,MAX(published) AS latest FROM content_items WHERE workspace=?',
    )
    .get(workspace) as { total: number; latest: string | null };
  const summaries: PlatformSummary[] = [];
  const multiples = new Map<string, number>();
  const standings = new Map<string, Standing>();
  const paces = new Map<string, NonNullable<ReturnType<typeof pace>>>();
  for (const platform of [...new Set(items.map((item) => item.platform))].sort()) {
    const own = items.filter((item) => item.platform === platform);
    const ready = own.filter(settled);
    const metric = leading(ready);
    const measured = metric ? ready.filter((item) => item.counts[metric] !== undefined) : [];
    const usual =
      metric && measured.length >= minimumPosts
        ? median(measured.map((item) => item.counts[metric]!))
        : null;
    // Old posts had longer to collect counts. Where we saw enough first weeks, compare those.
    const week =
      (metric && usually(measured.flatMap((item) => firstWeek(item, metric) ?? []))) || null;
    if (metric)
      for (const item of measured) {
        const early = firstWeek(item, metric);
        if (week && early !== undefined)
          standings.set(item.id, { multiple: early / week, basis: 'week' });
        else if (usual)
          standings.set(item.id, { multiple: item.counts[metric]! / usual, basis: 'total' });
      }
    if (metric)
      for (const item of own) {
        const found = settled(item) ? null : pace(item, own, metric);
        if (found) paces.set(item.id, found);
      }
    summaries.push({
      platform,
      label: platformLabel(platform),
      posts: own.length,
      metric,
      usual,
      week,
      settled: ready.length,
    });
  }
  for (const [id, { multiple }] of standings) multiples.set(id, multiple);
  const posts = items.map((item) => {
    const found = paces.get(item.id);
    return {
      ...reported(item, standings.get(item.id)),
      pace: found ? { days: found.days, multiple: found.multiple } : null,
    };
  });
  const rising = posts
    .filter(
      (post) => post.pace && post.pace.multiple >= 2 && paces.get(post.id)!.now >= minimumStart,
    )
    .sort((a, b) => b.pace!.multiple - a.pace!.multiple || a.id.localeCompare(b.id))[0];
  const best = posts
    .filter((post) => post.multiple !== null && post.multiple >= 1.2)
    .sort((a, b) => multiples.get(b.id)! - multiples.get(a.id)! || a.id.localeCompare(b.id))
    .slice(0, 5);
  const varied = new Set(
    summaries
      .map((entry) => entry.platform)
      .filter(
        (platform) =>
          new Set(
            posts
              .filter((p) => p.platform === platform && multiples.has(p.id))
              .map((p) => p.format),
          ).size > 1,
      ),
  );
  const patterns: Pattern[] = [];
  const compared: { kind: Pattern['kind']; name: string; values: number[]; rest: number[] }[] = [];
  let looked = 0;
  for (const [kind, name] of [
    ['topic', (p: ReportedPost) => p.topic],
    ['format', (p: ReportedPost) => p.format],
    ['weekday', (p: ReportedPost) => weekdays[new Date(p.published + 'T00:00Z').getUTCDay()]!],
  ] as const) {
    const groups = new Map<string, number[]>(),
      dates = new Map<string, Set<string>>();
    for (const post of posts) {
      const key = name(post);
      if (!key || !multiples.has(post.id)) continue;
      // A platform's only format always equals its own usual result.
      if (kind === 'format' && !varied.has(post.platform)) continue;
      groups.set(key, [...(groups.get(key) ?? []), multiples.get(post.id)!]);
      dates.set(key, (dates.get(key) ?? new Set()).add(post.published));
    }
    // One group has nothing to be compared with.
    if (groups.size < 2) continue;
    const ready = [...groups].filter(([key, values]) =>
      kind === 'weekday'
        ? // Seven posts on one Saturday say something about that day, not about Saturdays.
          values.length >= minimumWeekday && dates.get(key)!.size >= minimumDates
        : values.length >= minimumGroup,
    );
    for (const [key, values] of ready)
      // A single group is worth a line only when it stands out.
      // A weekday needs both: another day to compare with and a clear lead.
      if (
        kind === 'weekday'
          ? ready.length > 1 && median(values) >= 1.3
          : ready.length > 1 || median(values) >= 1.3
      )
        compared.push({
          kind,
          name: key,
          values,
          rest: [...groups].flatMap(([other, found]) => (other === key ? [] : found)),
        });
    looked += ready.length;
  }
  for (const { kind, name, values, rest } of compared) {
    const multiple = round(median(values));
    const clear = multiple >= 1.3 && clearLead(values, rest, looked);
    // Every post has a weekday, so an unclear one is not worth a line.
    if (clear || kind !== 'weekday')
      patterns.push({ kind, name, posts: values.length, multiple, clear });
  }
  patterns.sort((a, b) => b.multiple - a.multiple || a.name.localeCompare(b.name));
  const current = monday(to);
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const start = addDays(current, -7 * (7 - i)),
      end = addDays(start, 6);
    return {
      from: start,
      posts: items.filter((item) => item.published >= start && item.published <= end).length,
    };
  });
  const followed = contentAccounts(db, workspace);
  const again = library ? worthRepeating(library, to) : [];
  const suggestions = suggest(
    summaries,
    best,
    patterns,
    to,
    latest,
    followed.some((account) => account.checked !== null),
    again,
    rising,
  );
  return {
    window: { from, to },
    total,
    posts,
    platforms: summaries,
    best,
    again,
    patterns,
    weeks,
    suggestions,
    suggestion: suggestions[0]!,
    accounts: followed.map(({ platform, handle, checked, issue, name }) => ({
      platform,
      label: platformLabel(platform),
      handle,
      name,
      checked,
      issue: issue === 'retry' && checked === null ? null : issue,
      audience: audience(db, workspace, platform, handle, from),
    })),
  };
}
/** Weeks with and without a post beside the owner's own weekly results. */
export interface Rhythm {
  published: { weeks: number; typical: number };
  quiet: { weeks: number; typical: number };
}
const minimumWeeks = 4;
export function rhythm(
  db: DatabaseSync,
  workspace: string,
  weeks: { from: string; outcomes: number | null }[],
): Rhythm | undefined {
  // Platforms list only recent posts. Before an account's oldest known post
  // we cannot tell a quiet week from one we never saw.
  const start = db
    .prepare(
      'SELECT MAX(first) AS start FROM (SELECT MIN(published) AS first FROM content_items WHERE workspace=? GROUP BY platform,handle)',
    )
    .get(workspace)?.start;
  if (typeof start !== 'string') return;
  const some = db.prepare(
    'SELECT 1 FROM content_items WHERE workspace=? AND published BETWEEN ? AND ? LIMIT 1',
  );
  const published: number[] = [],
    quiet: number[] = [];
  for (const { from, outcomes } of weeks)
    if (outcomes !== null && from >= start)
      (some.get(workspace, from, addDays(from, 6)) ? published : quiet).push(outcomes);
  if (published.length < minimumWeeks || quiet.length < minimumWeeks) return;
  return {
    published: { weeks: published.length, typical: median(published) },
    quiet: { weeks: quiet.length, typical: median(quiet) },
  };
}
/** Captions can be long. A suggestion needs only enough to recognize the post. */
function brief(title: string) {
  if ([...title].length <= 70) return title;
  const cut = [...title].slice(0, 69).join('');
  return (
    (cut.includes(' ') ? cut.slice(0, cut.lastIndexOf(' ')) : cut).replace(/[\s,;:.]+$/, '') + '…'
  );
}
function suggest(
  platforms: PlatformSummary[],
  best: ReportedPost[],
  patterns: Pattern[],
  today: string,
  latest: string | null,
  connected: boolean,
  again: ReportedPost[],
  rising?: ReportedPost,
): Suggestion[] {
  if (!latest)
    return [
      connected
        ? {
            key: '',
            title: 'Your posts will appear here',
            detail:
              'Your account is connected, and we found no post yet. We look again every day. You can also import a list.',
          }
        : {
            key: '',
            title: 'Add the places you publish',
            detail:
              'Connect an account or import a list. You’ll see which posts did better than usual.',
          },
    ];
  const found: Suggestion[] = [];
  if (rising)
    found.push({
      key: 'pace:' + rising.id,
      facts: { place: rising.label, date: rising.published },
      urgent: true,
      title: '“' + brief(rising.title) + '” is off to a strong start',
      detail:
        'After ' +
        rising.pace!.days +
        ' days it has ' +
        rising.pace!.multiple +
        '× what your ' +
        rising.label +
        ' posts usually had by then. Answer the comments while people are reading.',
    });
  const gap = Math.round((Date.parse(today) - Date.parse(latest)) / 86400000);
  if (gap >= 21)
    found.push({
      key: 'gap:' + latest,
      facts: { date: latest },
      title: 'Publish something small this week',
      detail:
        'Your last post was ' + gap + ' days ago. A short follow-up to an earlier post counts.',
    });
  for (const post of best.filter((entry) => entry.multiple! >= 2)) {
    const { metric } = platforms.find((p) => p.platform === post.platform)!;
    found.push({
      key: 'follow:' + post.id,
      facts: { place: post.label, date: post.published, multiple: post.multiple! },
      title: 'Follow up on “' + brief(post.title) + '”',
      detail:
        (post.basis === 'week' ? 'In its first week it got ' : 'It got ') +
        post.multiple +
        '× your usual ' +
        metric +
        ' on ' +
        post.label +
        '. Answer a question it raised or adapt it for another channel.',
    });
  }
  for (const pattern of patterns.filter((entry) => entry.clear))
    found.push({
      key: pattern.kind + ':' + pattern.name,
      facts: { multiple: pattern.multiple },
      title:
        pattern.kind === 'topic'
          ? 'Plan another post about ' + pattern.name
          : pattern.kind === 'format'
            ? 'Try another ' + pattern.name
            : 'Publish your next post on a ' + pattern.name,
      detail:
        'Your ' +
        pattern.posts +
        ' recent examples typically got ' +
        pattern.multiple +
        '× your usual result.',
    });
  for (const post of again)
    found.push({
      key: 'again:' + post.id,
      facts: { place: post.label, date: post.published, multiple: post.multiple! },
      title: 'Share “' + brief(post.title) + '” again',
      detail:
        'It got ' +
        post.multiple +
        '× your usual result on ' +
        post.label +
        ' and is over four months old. Update it or adapt it for another channel.',
    });
  // Always last, and only shown when there is nothing better to say.
  if (platforms.some((p) => p.usual !== null))
    found.push({
      key: '',
      title: 'No clear standout yet',
      detail:
        'Your recent posts performed much alike. Try one new topic or format and compare it here.',
    });
  else if (platforms.some((p) => p.metric))
    found.push({
      key: '',
      title: 'Keep publishing for a fair comparison',
      detail:
        'We need ' +
        minimumPosts +
        ' posts on one platform, each at least ' +
        settleDays +
        ' days old, to tell what is usual for you.',
    });
  else
    found.push({
      key: '',
      title: 'Add counts to compare your posts',
      detail:
        'These posts have dates but no results yet. New posts need ' +
        settleDays +
        ' days, and some platforms never publish counts. Import those from the platform’s own report.',
    });
  return found;
}
