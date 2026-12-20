import { PulseError, invariant } from '../errors.js';
import { dateInZone, day } from '../time.js';
import { array, number, object, text } from '../validation.js';

const feed = 'https://www.linkedin.com/feed/update/';
const organization = /^urn:li:organization:[1-9]\d{0,19}$/;
const postId = /^urn:li:(?:share|ugcPost):[1-9]\d{0,19}$/;
type Selector = { account?: string; tag?: string };

function reviewedLink(value: unknown) {
  const link = text(value, 'LinkedIn link', 2048);
  // Only keep the platform identifier. Slugs can contain names and post text.
  const path = link.split(/[?#]/, 1)[0]!;
  const update =
    /^https:\/\/(?:www\.)?linkedin\.com\/feed\/update\/(urn:li:(?:activity|share|ugcPost):[1-9]\d{0,19})\/?$/.exec(
      path,
    );
  if (update) return feed + update[1] + '/';
  const slug =
    /^https:\/\/(?:www\.)?linkedin\.com\/posts\/[A-Za-z0-9_%.-]+-activity-([1-9]\d{0,19})-[A-Za-z0-9_-]+\/?$/.exec(
      path,
    );
  invariant(slug, 'Use a LinkedIn feed update or public activity post link.');
  return feed + 'urn:li:activity:' + slug[1] + '/';
}

function reviewed(row: Record<string, unknown>, now: Date) {
  invariant(row.visibility === 'PUBLIC', 'Review the visibility of each LinkedIn post first.');
  invariant(
    row.kind === 'mention' || row.kind === 'promotion',
    'Mark each reviewed LinkedIn post as mention or promotion.',
  );
  const date = day(text(row.date, 'publication day', 10));
  invariant(date <= dateInZone(now), 'Expected an existing LinkedIn publication day.');
  const counts: string[] = [];
  if (row.comments !== undefined)
    counts.push('Comments ' + number(row.comments, 'comment count', true));
  if (row.reactions !== undefined)
    counts.push('Reactions ' + number(row.reactions, 'reaction count', true));
  return {
    url: reviewedLink(row.url),
    date,
    label: 'LinkedIn',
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

/** No LinkedIn request, credentials or profile lookup. Accept only owner-reviewed
 * public links or authorized Posts API data with an explicit selector. */
export function linkedinPosts(input: unknown, selector: Selector, now: Date, maximum: number) {
  const { account, tag } = selector;
  if (
    (account !== undefined && !organization.test(account)) ||
    (tag !== undefined && !/^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(tag)) ||
    (account !== undefined && tag !== undefined)
  )
    throw new PulseError('CONFIG', 'Use a LinkedIn organization URN or one hashtag without #.');
  const api = account !== undefined || tag !== undefined;
  const rows = api ? apiRows(input) : array(input);
  if (rows.length > Math.min(100, maximum))
    throw new PulseError(
      'ROW_LIMIT',
      'Use at most 100 LinkedIn posts within the configured row limit.',
    );
  const posts = new Map<string, ReturnType<typeof reviewed>>();
  for (const raw of rows) {
    const row = object(raw);
    const post = api ? apiPost(row, selector, now) : reviewed(row, now);
    if (!post) continue;
    const existing = posts.get(post.url);
    invariant(
      !existing || JSON.stringify(existing) === JSON.stringify(post),
      'Conflicting LinkedIn records for one post.',
    );
    posts.set(post.url, post);
  }
  return { scanned: rows.length, posts: [...posts.values()] };
}
