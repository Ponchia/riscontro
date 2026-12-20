import { RiscontroError, invariant } from '../errors.js';
import { dateInZone, day } from '../time.js';
import { array, number, object, text } from '../validation.js';
import { feed, metrics, reviewedLink } from '../../web/reviewed-link.js';

const organization = /^urn:li:organization:[1-9]\d{0,19}$/;
const postId = /^urn:li:(?:share|ugcPost):[1-9]\d{0,19}$/;
type Selector = { source?: string; account?: string; tag?: string };

function reviewed(row: Record<string, unknown>, now: Date, mixed: boolean) {
  const link = reviewedLink(row.url);
  invariant(
    link && (mixed || link.label === 'LinkedIn'),
    'Use a supported public link for the selected source.',
  );
  invariant(row.visibility === 'PUBLIC', 'Review the visibility of each post first.');
  invariant(
    row.kind === 'mention' || row.kind === 'promotion',
    'Mark each reviewed post as mention or promotion.',
  );
  const date = day(text(row.date, 'publication day', 10));
  invariant(date <= dateInZone(now), 'Expected an existing publication day.');
  const allowed = metrics[link.label];
  if (mixed) {
    const fields = new Set([
      'visibility',
      'url',
      'date',
      'kind',
      ...allowed.map((name) => name.toLowerCase()),
    ]);
    invariant(
      Object.keys(row).every((key) => fields.has(key)),
      'Unexpected field or counter for this network.',
    );
  }
  const counts: string[] = [];
  for (const name of allowed) {
    const value = row[name.toLowerCase()];
    if (value !== undefined) counts.push(name + ' ' + number(value, 'post counter', true));
  }
  return {
    url: link.url,
    date,
    label: link.label as string,
    target: row.kind === 'promotion' ? 'Promotion' : 'Reviewed mention',
    counts,
  };
}

function apiPost(row: Record<string, unknown>, selector: Selector, now: Date) {
  if (row.visibility !== 'PUBLIC' || row.lifecycleState !== 'PUBLISHED') return;
  const author = text(row.author, 'post author', 256);
  const own = selector.account !== undefined && selector.account === author;
  const message = textContent(row.commentary);
  let target: string;
  if (selector.account) {
    if (own) target = 'Page post';
    else {
      // Match the exact LinkedIn little-text annotation, never a display name.
      const tags = message.matchAll(
        /(?<!\\)@\[([^\]\r\n]{1,256})\]\((urn:li:organization:[1-9]\d{0,19})\)/g,
      );
      if (!Array.from(tags).some((match) => match[2] === selector.account)) return;
      target = 'Organization mention';
    }
  } else {
    const tags = message.matchAll(/(?<!\\)\{hashtag\|\\#\|([A-Za-z][A-Za-z0-9_]{0,47})\}/g);
    if (!Array.from(tags).some((match) => match[1]!.toLowerCase() === selector.tag!.toLowerCase()))
      return;
    target = '#' + selector.tag!.toLowerCase();
  }
  const id = text(row.id, 'LinkedIn post identifier', 64);
  invariant(postId.test(id), 'Expected a share or ugcPost URN.');
  const timestamp = number(row.publishedAt, 'LinkedIn publication time', true);
  invariant(
    timestamp >= 1_000_000_000_000 && timestamp <= now.getTime(),
    'Expected a past LinkedIn publication time in milliseconds.',
  );
  return {
    url: feed + id + '/',
    date: new Date(timestamp).toISOString().slice(0, 10),
    label: 'LinkedIn',
    target,
    counts: [] as string[],
  };
}

function textContent(value: unknown) {
  if (value === undefined) return '';
  invariant(typeof value === 'string' && value.length <= 32000, 'Invalid LinkedIn commentary.');
  return value;
}

function apiRows(input: unknown) {
  const data = object(input);
  if (data.elements !== undefined) return array(data.elements);
  if (data.results !== undefined) {
    const results = Object.entries(object(data.results));
    return results.map(([id, value]) => {
      const row = object(value);
      invariant(id === row.id, 'LinkedIn batch key and post identifier disagree.');
      return row;
    });
  }
  invariant(data.id !== undefined, 'Use a saved LinkedIn Posts API response.');
  return [data];
}

/** No provider requests. Only LinkedIn accepts saved API data with a selector. */
export function reviewedPosts(input: unknown, selector: Selector, now: Date, maximum: number) {
  const { account, tag } = selector;
  const mixed = selector.source === 'reviewed';
  if (mixed && (account !== undefined || tag !== undefined))
    throw new RiscontroError('CONFIG', 'Reviewed links cannot use an account or tag selector.');
  if (
    (account !== undefined && !organization.test(account)) ||
    (tag !== undefined && !/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(tag)) ||
    (account !== undefined && tag !== undefined)
  )
    throw new RiscontroError('CONFIG', 'Use a LinkedIn organization URN or one hashtag without #.');
  const api = account !== undefined || tag !== undefined;
  const rows = api ? apiRows(input) : array(input);
  if (rows.length > Math.min(100, maximum))
    throw new RiscontroError('ROW_LIMIT', 'Use at most 100 posts within the configured row limit.');
  const posts = new Map<string, ReturnType<typeof reviewed>>();
  for (const raw of rows) {
    const row = object(raw);
    const post = api ? apiPost(row, selector, now) : reviewed(row, now, mixed);
    if (!post) continue;
    const existing = posts.get(post.url);
    invariant(
      !existing || JSON.stringify(existing) === JSON.stringify(post),
      'Conflicting records for one post.',
    );
    posts.set(post.url, post);
  }
  return { scanned: rows.length, posts: [...posts.values()] };
}
