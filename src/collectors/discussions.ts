import type { Resource } from '../config.js';
import { invariant, PulseError } from '../errors.js';
import { day } from '../time.js';
import { array, number, object, text } from '../validation.js';

const plc = /^did:plc:[a-z2-7]{24}$/;
const postUri = /^at:\/\/(did:plc:[a-z2-7]{24})\/app\.bsky\.feed\.post\/([a-z0-9]{1,32})$/;
const tagName = /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/;
const querySize = 50;

function publicTarget(resource: Resource) {
  switch (resource.provider) {
    case 'github':
      return 'github.com/' + resource.repository.toLowerCase();
    case 'npm':
      return 'www.npmjs.com/package/' + resource.package;
    case 'pypi':
      return 'pypi.org/project/' + resource.package;
    case 'plausible':
      return resource.siteId;
    default:
      throw new PulseError(
        'CONFIG',
        'For link matching select a GitHub, npm, PyPI or Plausible resource.',
      );
  }
}

export function discussionSearch(
  resource: Resource,
  options: { source?: string; tag?: string; account?: string },
) {
  const { source, tag, account } = options;
  if (source !== 'bluesky' && source !== 'hacker-news')
    throw new PulseError('CONFIG', 'Choose --source bluesky or --source hacker-news.');
  if ((tag && account) || (source === 'hacker-news' && (tag || account)))
    throw new PulseError(
      'CONFIG',
      'Choose one Bluesky tag or account. Hacker News uses project links.',
    );
  if (tag !== undefined && !tagName.test(tag))
    throw new PulseError(
      'CONFIG',
      'Use a tag without #, starting with a letter, up to 48 letters, digits or underscores.',
    );
  if (account !== undefined && !plc.test(account))
    throw new PulseError('CONFIG', 'Use the Bluesky account’s stable did:plc identifier.');
  const link = tag || account ? undefined : publicTarget(resource);
  const target = tag ? '#' + tag.toLowerCase() : account ? 'account mention' : 'project link';
  const url =
    source === 'bluesky'
      ? new URL('https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts')
      : new URL('https://hn.algolia.com/api/v1/search_by_date');
  if (source === 'bluesky') {
    url.searchParams.set('q', tag ? '#' + tag : account ? '*' : link!);
    if (account) url.searchParams.set('mentions', account);
    url.searchParams.set('sort', 'latest');
    url.searchParams.set('limit', String(querySize));
  } else {
    url.searchParams.set('query', link!);
    url.searchParams.set('tags', 'story');
    url.searchParams.set('restrictSearchableAttributes', 'url');
    url.searchParams.set('hitsPerPage', String(querySize));
  }
  return { source, tag, account, link, target, url: url.href };
}
type Search = ReturnType<typeof discussionSearch>;
type Row = Record<string, unknown>;

// Ignore query strings and fragments. A sibling package, fork or misleading
// subdomain must never pass merely because the search engine returned it.
function pointsTo(value: unknown, target: string) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port)
    return false;
  let path = url.pathname;
  if (url.hostname === 'github.com') path = path.toLowerCase();
  const actual = url.hostname + path;
  return actual === target || actual.startsWith(target + '/');
}

function blueskyMatch(record: Row, search: Search) {
  if (
    search.tag &&
    record.tags !== undefined &&
    array(record.tags).some(
      (t) => typeof t === 'string' && t.toLowerCase() === search.tag!.toLowerCase(),
    )
  )
    return true;
  if (search.link && record.embed) {
    const embed = object(record.embed);
    const media = embed.$type === 'app.bsky.embed.recordWithMedia' ? object(embed.media) : embed;
    if (
      media.$type === 'app.bsky.embed.external' &&
      pointsTo(object(media.external).uri, search.link)
    )
      return true;
  }
  for (const facet of array(record.facets ?? [])) {
    for (const entry of array(object(facet).features)) {
      const f = object(entry);
      if (
        search.tag &&
        f.$type === 'app.bsky.richtext.facet#tag' &&
        typeof f.tag === 'string' &&
        f.tag.toLowerCase() === search.tag.toLowerCase()
      )
        return true;
      if (
        search.account &&
        f.$type === 'app.bsky.richtext.facet#mention' &&
        f.did === search.account
      )
        return true;
      if (search.link && f.$type === 'app.bsky.richtext.facet#link' && pointsTo(f.uri, search.link))
        return true;
    }
  }
  return false;
}

function utcDate(value: unknown, now: Date) {
  const stamp = text(value, 'post time', 40);
  invariant(
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(
      stamp,
    ),
    'Expected a timestamp with an explicit timezone.',
  );
  day(stamp.slice(0, 10));
  const millis = Date.parse(stamp);
  invariant(millis >= 0 && millis <= now.getTime(), 'Expected a published post date.');
  return new Date(millis).toISOString().slice(0, 10);
}

function engagement(row: Row, fields: [string, string][]) {
  return fields.flatMap(([key, label]) => {
    const value = row[key];
    return value === undefined || value === null
      ? []
      : [label + ' ' + number(value, 'engagement count', true)];
  });
}

function bluesky(row: Row, search: Search, now: Date) {
  const record = object(row.record);
  invariant(record.$type === 'app.bsky.feed.post', 'Expected a public Bluesky post.');
  if (!blueskyMatch(record, search)) return;
  const match = postUri.exec(text(row.uri, 'post identifier', 200));
  invariant(
    match && object(row.author).did === match[1],
    'Expected a matching Bluesky post and author identifier.',
  );
  return {
    url: 'https://bsky.app/profile/' + match[1] + '/post/' + match[2],
    date: utcDate(record.createdAt, now),
    label: 'Bluesky',
    counts: engagement(row, [
      ['replyCount', 'Replies'],
      ['likeCount', 'Likes'],
      ['repostCount', 'Reposts'],
    ]),
  };
}

function hackerNews(row: Row, search: Search, now: Date) {
  if (!array(row._tags).includes('story') || !pointsTo(row.url, search.link!)) return;
  const id = text(row.objectID, 'story ID', 16);
  invariant(/^[1-9]\d{0,15}$/.test(id), 'Invalid Hacker News story ID.');
  return {
    url: 'https://news.ycombinator.com/item?id=' + id,
    date: utcDate(row.created_at, now),
    label: 'Hacker News',
    counts: engagement(row, [
      ['num_comments', 'Comments'],
      ['points', 'Points'],
    ]),
  };
}

/** A search result is a sample. Never infer a daily zero or a deletion from
 * absence. Map only source-owned permalinks and known aggregate counters. */
export function discussionPosts(input: unknown, search: Search, now: Date, maximum: number) {
  const data = object(input);
  const blue = search.source === 'bluesky';
  const candidates = array(blue ? data.posts : data.hits);
  if (candidates.length > Math.min(100, maximum))
    throw new PulseError(
      'ROW_LIMIT',
      'Use a smaller search result of at most 100 records within the configured row limit.',
    );
  const posts = new Map<string, NonNullable<ReturnType<typeof bluesky>>>();
  for (const raw of candidates) {
    const item = (blue ? bluesky : hackerNews)(object(raw), search, now);
    if (!item) continue;
    const previous = posts.get(item.url);
    invariant(
      !previous || previous.date === item.date,
      'Conflicting dates for the same public post.',
    );
    if (!previous) posts.set(item.url, item);
  }
  return { scanned: candidates.length, posts: [...posts.values()] };
}
