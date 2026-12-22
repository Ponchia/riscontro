import { RiscontroError, invariant } from '../errors.js';
import { retryAfterSeconds } from '../retry-after.js';
import type { Fetcher } from '../http.js';
import { array, number, object, text } from '../validation.js';
import { day } from '../time.js';

export const contentMetrics = [
  'views',
  'likes',
  'comments',
  'shares',
  'clicks',
  'engagements',
] as const;
export type ContentMetric = (typeof contentMetrics)[number];
export type Counts = Partial<Record<ContentMetric, number>>;
export interface Post {
  /** Stable within one platform. Never derived from the title. */
  key: string;
  url: string;
  title: string;
  format: string;
  topic: string;
  published: string;
  counts: Counts;
}
export interface Platform {
  label: string;
  /** What the owner types, in their words. */
  handle: string;
  example: string;
  /** Platforms without counts still show when something was published. */
  counts: readonly ContentMetric[];
  /** Requests a server may make per day where the platform allows few without a key. */
  daily?: number;
  parse(input: string): string | undefined;
  read(handle: string, get: Get): Promise<Post[]>;
  /** Public followers right now, where one extra request reveals them. */
  audience?(handle: string, get: Get): Promise<number>;
}
type Get = (url: string) => Promise<string>;

const maximumBytes = 3 * 1024 * 1024;
const maximumPosts = 50;
const mastodonServers = [
  'mastodon.social',
  'mastodon.online',
  'mstdn.social',
  'mas.to',
  'hachyderm.io',
  'fosstodon.org',
  'infosec.exchange',
];
const peertubeServers = ['framatube.org', 'tilvids.com', 'makertube.net', 'peertube.tv'];
const fixedHosts = new Set([
  'www.youtube.com',
  'public.api.bsky.app',
  'dev.to',
  'medium.com',
  'itunes.apple.com',
  'hn.algolia.com',
  'api.stackexchange.com',
  'vimeo.com',
  'speakerdeck.com',
  'public-api.wordpress.com',
  'api.dailymotion.com',
  'api.mixcloud.com',
  'lobste.rs',
  'huggingface.co',
  'qiita.com',
  ...mastodonServers,
  ...peertubeServers,
]);
/** One label under a service that gives every author a subdomain. */
const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const substack = new RegExp('^' + label + '\\.substack\\.com$');
const ghost = new RegExp('^' + label + '\\.ghost\\.io$');
const tumblr = new RegExp('^' + label + '\\.tumblr\\.com$');
const domain = new RegExp('^(?:' + label + '\\.)+[a-z]{2,63}$');

/** Every destination is a fixed platform host. An owner's handle never selects another origin. */
function permitted(url: string) {
  const target = new URL(url);
  invariant(
    target.protocol === 'https:' &&
      !target.port &&
      !target.username &&
      !target.password &&
      !target.hash &&
      (fixedHosts.has(target.hostname) ||
        substack.test(target.hostname) ||
        ghost.test(target.hostname) ||
        tumblr.test(target.hostname)),
    'Unapproved content source.',
  );
}

/** Only for an owner's own key. It goes to this one host and nowhere else. */
export interface PrivateAccess {
  host: string;
  headers: Record<string, string>;
  label: string;
}
export function contentTransport(fetcher: Fetcher = fetch, access?: PrivateAccess): Get {
  return async (url) => {
    if (access) {
      const target = new URL(url);
      invariant(
        target.origin === 'https://' + access.host && !target.username && !target.password,
        'Unapproved content source.',
      );
    } else permitted(url);
    let response: Response;
    try {
      response = await fetcher(url, {
        ...(access
          ? {
              headers: {
                Accept: 'application/json',
                'User-Agent': 'Riscontro (+https://github.com/Ponchia/riscontro)',
                ...access.headers,
              },
            }
          : {}),
        redirect: 'manual',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new RiscontroError('NETWORK', 'Could not reach this platform.', true);
    }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      throw new RiscontroError(
        'REDIRECT',
        'This account redirects to another address. Import a CSV instead.',
      );
    }
    if (access && (response.status === 401 || response.status === 403)) {
      await response.body?.cancel();
      throw new RiscontroError(
        'AUTH',
        access.label + ' refused this key. Check that it is active and may read this data.',
      );
    }
    // 202 means that the counts are still being prepared.
    if (!response.ok || (access && response.status === 202)) {
      await response.body?.cancel();
      // Bluesky and Mastodon answer an unknown handle with 400 or 404.
      if ([400, 404, 410].includes(response.status))
        throw new RiscontroError('NOT_FOUND', 'No public account with this name.');
      const wait = retryAfterSeconds(response.headers, Date.now(), false);
      throw new RiscontroError(
        response.status === 429 ? 'RATE_LIMIT' : 'UNAVAILABLE',
        'The platform is not answering right now.',
        true,
        wait,
      );
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        await reader.cancel();
        throw new RiscontroError('ROW_LIMIT', 'This feed is too large to read.');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  };
}

const names: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};
/** One pass only, so an encoded entity cannot decode twice into markup. */
function decode(value: string) {
  return value.replace(
    /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,6}));/gi,
    (all, dec, hex, name) => {
      if (name) return names[String(name).toLowerCase()] ?? all;
      const point = dec ? Number(dec) : parseInt(hex, 16);
      return point > 31 && point <= 0x10ffff ? String.fromCodePoint(point) : ' ';
    },
  );
}
/** Titles are the owner's own words. Keep one short plain line and no markup. */
export function plainTitle(value: string, fallback = 'Untitled') {
  const clean = value
    .replace(/<[^<>]{0,2000}>/g, ' ')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const points = [...clean];
  return points.length > 140 ? points.slice(0, 139).join('').trimEnd() + '…' : clean || fallback;
}
function between(block: string, name: string) {
  const open = new RegExp('<' + name + '(?:\\s[^>]{0,500})?>').exec(block);
  if (!open) return '';
  const start = open.index + open[0].length;
  const end = block.indexOf('</' + name + '>', start);
  if (end < 0) return '';
  const raw = block.slice(start, end).trim();
  return raw.startsWith('<![CDATA[') && raw.endsWith(']]>') ? raw.slice(9, -3) : decode(raw);
}
function blocks(xml: string, name: string) {
  const found: string[] = [];
  let at = 0;
  while (found.length < maximumPosts) {
    const start = xml.indexOf('<' + name, at);
    if (start < 0) break;
    const after = xml[start + name.length + 1];
    const end = xml.indexOf('</' + name + '>', start);
    if (end < 0) break;
    if (after === '>' || after === ' ' || after === '\n') found.push(xml.slice(start, end));
    at = end + name.length + 3;
  }
  return found;
}
export function published(value: unknown) {
  const stamp = Date.parse(typeof value === 'string' ? value : '');
  invariant(Number.isFinite(stamp), 'Missing publication date.');
  return day(new Date(stamp).toISOString().slice(0, 10));
}
const tracking =
  /^(?:utm_.*|fbclid|gclid|igshid|igsh|mc_[a-z]+|si|source|ref|ref_src|trk.*|rcm|s|t)$/i;
/** A public https link without tracking parameters or a fragment. Others can identify the post. */
export function publicLink(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !url.hostname.includes('.')
  )
    return;
  for (const name of [...url.searchParams.keys()])
    if (tracking.test(name)) url.searchParams.delete(name);
  const link = url.origin + url.pathname + url.search;
  return link.length <= 500 ? link : undefined;
}
const hashtag = (value: string) => value.match(/(?:^|\s)#([\p{L}][\p{L}\p{N}_]{1,39})/u)?.[1] ?? '';
const topicName = (value: unknown) =>
  typeof value === 'string' ? plainTitle(value, '').toLowerCase().slice(0, 40) : '';
export const json = (value: string) => {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new RiscontroError('SCHEMA', 'The platform returned an unreadable answer.');
  }
};
export const count = (value: unknown) => number(value, 'count', true);
/** Leaves out what the platform hides. */
export const known = (counts: Record<string, unknown>): Counts =>
  Object.fromEntries(
    Object.entries(counts).flatMap(([key, value]) =>
      value === undefined || value === null ? [] : [[key, count(value)]],
    ),
  );
/** Titles may contain line breaks. plainTitle removes them, so do not refuse the whole account. */
const words = (value: unknown) => {
  invariant(typeof value === 'string', 'Missing title.');
  return value;
};

function feedPosts(xml: string): Post[] {
  invariant(/<(?:rss|feed)[\s>]/.test(xml.slice(0, 2000)), 'Expected a feed.');
  return blocks(xml, 'item').flatMap((item) => {
    const url = publicLink(between(item, 'link').trim());
    if (!url) return [];
    return [
      {
        key: url,
        url,
        title: plainTitle(between(item, 'title')),
        format:
          item.includes('<enclosure') && item.includes('type="audio/') ? 'episode' : 'article',
        topic: topicName(between(item, 'category')),
        published: published(between(item, 'pubDate')),
        counts: {},
      },
    ];
  });
}

const handleFrom = (input: string, prefixes: string[]) => {
  let value = input
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '');
  for (const prefix of prefixes)
    if (value.toLowerCase().startsWith(prefix)) value = value.slice(prefix.length);
  return value.replace(/^@/, '').split(/[/?#]/)[0]!;
};

const wordpress = 'https://public-api.wordpress.com/rest/v1.1/sites/';
/** Answer number, title, score, comments, date and tags. No names or bodies. */
const stackFields = '!)r(4-N)3gsMeVWt.OoiVzgg';

export const platforms = {
  youtube: {
    label: 'YouTube',
    handle: 'Channel ID',
    example: 'UCxxxxxxxxxxxxxxxxxxxxxx',
    counts: ['views', 'likes'],
    parse(input) {
      const id = handleFrom(input, ['youtube.com/channel/', 'm.youtube.com/channel/']);
      return /^UC[A-Za-z0-9_-]{22}$/.test(id) ? id : undefined;
    },
    async read(handle, get) {
      const xml = await get('https://www.youtube.com/feeds/videos.xml?channel_id=' + handle);
      invariant(xml.includes('<feed'), 'Expected a channel feed.');
      return blocks(xml, 'entry').map((entry) => {
        const id = between(entry, 'yt:videoId');
        invariant(/^[A-Za-z0-9_-]{11}$/.test(id), 'Unexpected video.');
        const views = /<media:statistics views="(\d{1,15})"/.exec(entry)?.[1];
        const likes = /<media:starRating count="(\d{1,15})"/.exec(entry)?.[1];
        const link = /<link rel="alternate" href="([^"]{1,300})"/.exec(entry)?.[1] ?? '';
        const short = link.includes('/shorts/');
        return {
          key: id,
          url: 'https://www.youtube.com/' + (short ? 'shorts/' : 'watch?v=') + id,
          title: plainTitle(between(entry, 'title')),
          format: short ? 'short video' : 'video',
          topic: hashtag(between(entry, 'title')).toLowerCase(),
          published: published(between(entry, 'published')),
          counts: {
            ...(views === undefined ? {} : { views: Number(views) }),
            ...(likes === undefined ? {} : { likes: Number(likes) }),
          },
        };
      });
    },
  },
  bluesky: {
    label: 'Bluesky',
    handle: 'Handle',
    example: 'name.bsky.social',
    counts: ['likes', 'comments', 'shares'],
    parse(input) {
      const name = handleFrom(input, ['bsky.app/profile/']).toLowerCase();
      return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(name) &&
        name.length <= 253
        ? name
        : undefined;
    },
    async audience(handle, get) {
      const answer = await get(
        'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?' +
          new URLSearchParams({ actor: handle }),
      );
      return count(object(json(answer)).followersCount);
    },
    async read(handle, get) {
      const data = object(
        json(
          await get(
            'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?' +
              new URLSearchParams({
                actor: handle,
                filter: 'posts_no_replies',
                limit: String(maximumPosts),
              }),
          ),
        ),
      );
      return array(data.feed).flatMap((row) => {
        const entry = object(row);
        // A repost carries a reason. Somebody else wrote it.
        if (entry.reason !== undefined) return [];
        const post = object(entry.post),
          record = object(post.record);
        const id =
          /^at:\/\/did:[a-z]+:[a-zA-Z0-9.:_-]+\/app\.bsky\.feed\.post\/([a-z0-9]{1,32})$/.exec(
            text(post.uri),
          )?.[1];
        invariant(id, 'Unexpected post.');
        const body = typeof record.text === 'string' ? record.text : '';
        return [
          {
            key: id,
            url: 'https://bsky.app/profile/' + handle + '/post/' + id,
            title: plainTitle(body, 'Post without text'),
            format: 'post',
            topic: hashtag(body).toLowerCase(),
            published: published(record.createdAt),
            counts: {
              likes: count(post.likeCount),
              comments: count(post.replyCount),
              shares: count(post.repostCount),
            },
          },
        ];
      });
    },
  },
  mastodon: {
    label: 'Mastodon',
    handle: 'Full address',
    example: 'name@mastodon.social',
    counts: ['likes', 'comments', 'shares'],
    parse(input) {
      const value = input.trim();
      const link = /^https:\/\/([a-z0-9.-]+)\/@([A-Za-z0-9_]{1,30})\/?$/.exec(value);
      const [name, server] = link
        ? [link[2]!, link[1]!]
        : (value.replace(/^@/, '').split('@') as [string, string | undefined]);
      return server &&
        /^[A-Za-z0-9_]{1,30}$/.test(name) &&
        mastodonServers.includes(server.toLowerCase())
        ? name + '@' + server.toLowerCase()
        : undefined;
    },
    async audience(handle, get) {
      const [name, server] = handle.split('@') as [string, string];
      const answer = await get('https://' + server + '/api/v1/accounts/lookup?acct=' + name);
      return count(object(json(answer)).followers_count);
    },
    async read(handle, get) {
      const [name, server] = handle.split('@') as [string, string];
      const base = 'https://' + server + '/api/v1/accounts/';
      const id = text(object(json(await get(base + 'lookup?acct=' + name))).id);
      invariant(/^\d{1,24}$/.test(id), 'Unexpected account.');
      const rows = array(
        json(await get(base + id + '/statuses?limit=40&exclude_replies=true&exclude_reblogs=true')),
      );
      return rows.flatMap((row) => {
        const post = object(row);
        if (post.visibility !== 'public') return [];
        const status = text(post.id);
        invariant(/^\d{1,24}$/.test(status), 'Unexpected post.');
        const body = typeof post.content === 'string' ? post.content : '';
        const tag = Array.isArray(post.tags) && post.tags.length ? object(post.tags[0]).name : '';
        return [
          {
            key: status,
            url: 'https://' + server + '/@' + name + '/' + status,
            title: plainTitle(
              // Block tags separate words. Inline tags split hashtags and links.
              decode(body.replace(/<(?:br|\/p)[^<>]{0,50}>/g, ' ').replace(/<[^<>]{0,2000}>/g, '')),
              'Post without text',
            ),
            format: 'post',
            topic: topicName(tag),
            published: published(post.created_at),
            counts: {
              likes: count(post.favourites_count),
              comments: count(post.replies_count),
              shares: count(post.reblogs_count),
            },
          },
        ];
      });
    },
  },
  substack: {
    label: 'Substack',
    handle: 'Publication name',
    example: 'yourname',
    counts: [],
    parse(input) {
      const name = handleFrom(input, [])
        .toLowerCase()
        .replace(/\.substack\.com$/, '');
      return substack.test(name + '.substack.com') ? name : undefined;
    },
    read: async (handle, get) => feedPosts(await get('https://' + handle + '.substack.com/feed')),
  },
  medium: {
    label: 'Medium',
    handle: 'Username',
    example: '@yourname',
    counts: [],
    parse(input) {
      const name = handleFrom(input, ['medium.com/']);
      return /^[A-Za-z0-9._-]{1,60}$/.test(name) ? name : undefined;
    },
    read: async (handle, get) => feedPosts(await get('https://medium.com/feed/@' + handle)),
  },
  devto: {
    label: 'DEV',
    handle: 'Username',
    example: 'yourname',
    counts: ['likes', 'comments'],
    parse(input) {
      const name = handleFrom(input, ['dev.to/']);
      return /^[A-Za-z0-9_]{1,40}$/.test(name) ? name : undefined;
    },
    async read(handle, get) {
      const rows = array(
        json(await get('https://dev.to/api/articles?username=' + handle + '&per_page=50')),
      );
      return rows.map((row) => {
        const post = object(row);
        const url = publicLink(text(post.url));
        invariant(url && url.startsWith('https://dev.to/'), 'Unexpected article.');
        return {
          key: String(count(post.id)),
          url,
          title: plainTitle(words(post.title)),
          format: 'article',
          topic: Array.isArray(post.tag_list) ? topicName(post.tag_list[0]) : '',
          published: published(post.published_timestamp),
          counts: {
            likes: count(post.public_reactions_count),
            comments: count(post.comments_count),
          },
        };
      });
    },
  },
  podcast: {
    label: 'Podcast',
    handle: 'Apple Podcasts link or number',
    example: 'id1000000001',
    counts: [],
    parse(input) {
      const id =
        /^https:\/\/podcasts\.apple\.com\/[^?#]*\/id(\d{4,12})(?:[?#]|$)/.exec(input.trim())?.[1] ??
        /^(?:id)?(\d{4,12})$/.exec(input.trim())?.[1];
      return id;
    },
    async read(handle, get) {
      const data = object(
        json(
          await get(
            'https://itunes.apple.com/lookup?id=' + handle + '&entity=podcastEpisode&limit=50',
          ),
        ),
      );
      const rows = array(data.results).map((row) => object(row));
      if (!rows.length)
        throw new RiscontroError('NOT_FOUND', 'No public podcast with this number.');
      return rows
        .filter((row) => row.wrapperType === 'podcastEpisode')
        .map((row) => {
          const id = String(count(row.trackId));
          return {
            key: id,
            url: 'https://podcasts.apple.com/podcast/id' + handle + '?i=' + id,
            title: plainTitle(words(row.trackName)),
            format: 'episode',
            topic: '',
            published: published(row.releaseDate),
            counts: {},
          };
        });
    },
  },
  hackernews: {
    label: 'Hacker News',
    handle: 'Username',
    example: 'yourname',
    counts: ['likes', 'comments'],
    parse(input) {
      const value = input.trim().replace(/^https:\/\/news\.ycombinator\.com\/user\?id=/, '');
      return /^[A-Za-z0-9_-]{2,15}$/.test(value) ? value : undefined;
    },
    async read(handle, get) {
      const data = object(
        json(
          await get(
            'https://hn.algolia.com/api/v1/search_by_date?tags=story,author_' +
              handle +
              '&hitsPerPage=50',
          ),
        ),
      );
      return array(data.hits).map((row) => {
        const post = object(row),
          id = text(post.objectID);
        invariant(/^\d{1,12}$/.test(id) && post.author === handle, 'Unexpected story.');
        return {
          key: id,
          url: 'https://news.ycombinator.com/item?id=' + id,
          title: plainTitle(words(post.title)),
          format: 'post',
          topic: '',
          published: published(post.created_at),
          counts: { likes: count(post.points ?? 0), comments: count(post.num_comments ?? 0) },
        };
      });
    },
  },
  stackoverflow: {
    label: 'Stack Overflow',
    handle: 'Profile link or user number',
    example: '22656',
    counts: ['likes', 'comments'],
    // Without a key the API answers 300 requests a day for one address.
    daily: 250,
    parse(input) {
      const id = handleFrom(input, ['stackoverflow.com/users/']);
      return /^[1-9]\d{0,9}$/.test(id) ? id : undefined;
    },
    async read(handle, get) {
      const data = object(
        json(
          await get(
            'https://api.stackexchange.com/2.3/users/' +
              handle +
              '/answers?' +
              new URLSearchParams({
                site: 'stackoverflow',
                order: 'desc',
                sort: 'creation',
                pagesize: String(maximumPosts),
                filter: stackFields,
              }),
          ),
        ),
      );
      return array(data.items).map((row) => {
        const post = object(row),
          id = String(count(post.answer_id)),
          score = Number(post.score);
        invariant(Number.isSafeInteger(score), 'Unexpected score.');
        return {
          key: id,
          url: 'https://stackoverflow.com/a/' + id,
          title: plainTitle(decode(words(post.title))),
          format: 'answer',
          topic: Array.isArray(post.tags) && post.tags.length ? topicName(post.tags[0]) : '',
          published: published(new Date(count(post.creation_date) * 1000).toISOString()),
          // A score below zero is not a number of likes.
          counts: known({
            likes: score < 0 ? undefined : score,
            comments: post.comment_count,
          }),
        };
      });
    },
  },
  vimeo: {
    label: 'Vimeo',
    handle: 'Username',
    example: 'yourname',
    counts: ['views', 'likes', 'comments'],
    parse(input) {
      const name = handleFrom(input, ['vimeo.com/']).toLowerCase();
      return /^[a-z0-9]{1,40}$/.test(name) ? name : undefined;
    },
    async read(handle, get) {
      const rows = array(json(await get('https://vimeo.com/api/v2/' + handle + '/videos.json')));
      return rows.map((row) => {
        const post = object(row),
          id = String(count(post.id));
        return {
          key: id,
          url: 'https://vimeo.com/' + id,
          title: plainTitle(words(post.title)),
          format: 'video',
          topic: typeof post.tags === 'string' ? topicName(post.tags.split(',')[0]) : '',
          published: published(text(post.upload_date).slice(0, 10)),
          counts: known({
            views: post.stats_number_of_plays,
            likes: post.stats_number_of_likes,
            comments: post.stats_number_of_comments,
          }),
        };
      });
    },
  },
  speakerdeck: {
    label: 'Speaker Deck',
    handle: 'Username',
    example: 'yourname',
    counts: [],
    parse(input) {
      const name = handleFrom(input, ['speakerdeck.com/']).replace(/\.atom$/, '');
      return /^[A-Za-z0-9_-]{1,40}$/.test(name) ? name : undefined;
    },
    async read(handle, get) {
      const xml = await get('https://speakerdeck.com/' + handle + '.atom');
      invariant(xml.includes('<feed'), 'Expected a talk feed.');
      return blocks(xml, 'entry').flatMap((entry) => {
        const url = publicLink(
          /<link rel="alternate"[^<>]{0,60} href="([^"]{1,400})"/.exec(entry)?.[1] ?? '',
        );
        const id = /Talk\/(\d{1,12})$/.exec(between(entry, 'id').trim())?.[1];
        if (!url || !id) return [];
        return [
          {
            key: id,
            url,
            title: plainTitle(between(entry, 'title')),
            format: 'slides',
            topic: '',
            published: published(between(entry, 'published')),
            counts: {},
          },
        ];
      });
    },
  },
  wordpress: {
    label: 'WordPress',
    handle: 'Blog address',
    example: 'yourname.wordpress.com',
    counts: ['likes', 'comments'],
    // WordPress.com answers for its own blogs and for sites connected through Jetpack.
    // The address is a parameter. Requests go to WordPress.com only.
    parse(input) {
      const site = handleFrom(input, []).toLowerCase();
      return domain.test(site) && site.length <= 253 ? site : undefined;
    },
    async audience(handle, get) {
      const site = object(json(await get(wordpress + handle + '?fields=subscribers_count')));
      return count(site.subscribers_count);
    },
    async read(handle, get) {
      const data = object(
        json(
          await get(
            wordpress +
              handle +
              '/posts/?' +
              new URLSearchParams({
                number: String(maximumPosts),
                type: 'post',
                fields: 'ID,title,date,URL,like_count,discussion,categories',
              }),
          ),
        ),
      );
      return array(data.posts).flatMap((row) => {
        const post = object(row),
          url = publicLink(text(post.URL));
        if (!url) return [];
        // Categories arrive in alphabetical order, so the first of several says nothing.
        const categories = Object.keys(post.categories ? object(post.categories) : {});
        const topic = categories.length === 1 ? categories[0]! : '';
        return [
          {
            key: String(count(post.ID)),
            url,
            title: plainTitle(decode(words(post.title))),
            format: 'article',
            topic: topic === 'Uncategorized' ? '' : topicName(decode(topic)),
            published: published(post.date),
            counts: known({
              likes: post.like_count,
              comments: post.discussion ? object(post.discussion).comment_count : undefined,
            }),
          },
        ];
      });
    },
  },
  ghost: {
    label: 'Ghost',
    handle: 'Publication name',
    example: 'yourname.ghost.io',
    counts: [],
    parse(input) {
      const name = handleFrom(input, [])
        .toLowerCase()
        .replace(/\.ghost\.io$/, '');
      return ghost.test(name + '.ghost.io') ? name : undefined;
    },
    read: async (handle, get) => feedPosts(await get('https://' + handle + '.ghost.io/rss/')),
  },
  tumblr: {
    label: 'Tumblr',
    handle: 'Blog name',
    example: 'yourname',
    counts: [],
    parse(input) {
      const name = handleFrom(input, ['tumblr.com/'])
        .toLowerCase()
        .replace(/\.tumblr\.com$/, '');
      return tumblr.test(name + '.tumblr.com') ? name : undefined;
    },
    read: async (handle, get) => feedPosts(await get('https://' + handle + '.tumblr.com/rss')),
  },
  dailymotion: {
    label: 'Dailymotion',
    handle: 'Username',
    example: 'yourname',
    counts: ['views', 'likes'],
    parse(input) {
      const name = handleFrom(input, ['dailymotion.com/user/', 'dailymotion.com/']);
      return /^[A-Za-z0-9_.-]{1,60}$/.test(name) ? name : undefined;
    },
    async audience(handle, get) {
      const user = await get(
        'https://api.dailymotion.com/user/' + handle + '?fields=followers_total',
      );
      return count(object(json(user)).followers_total);
    },
    async read(handle, get) {
      const data = object(
        json(
          await get(
            'https://api.dailymotion.com/user/' +
              handle +
              '/videos?' +
              new URLSearchParams({
                fields: 'id,title,created_time,views_total,likes_total,tags',
                sort: 'recent',
                limit: String(maximumPosts),
              }),
          ),
        ),
      );
      return array(data.list).map((row) => {
        const post = object(row),
          id = text(post.id);
        invariant(/^x[a-z0-9]{1,20}$/.test(id), 'Unexpected video.');
        return {
          key: id,
          url: 'https://www.dailymotion.com/video/' + id,
          title: plainTitle(words(post.title)),
          format: 'video',
          topic: Array.isArray(post.tags) ? topicName(post.tags[0]) : '',
          published: published(new Date(count(post.created_time) * 1000).toISOString()),
          counts: known({ views: post.views_total, likes: post.likes_total }),
        };
      });
    },
  },
  peertube: {
    label: 'PeerTube',
    handle: 'Full address',
    example: 'name@tilvids.com',
    counts: ['views', 'likes', 'comments'],
    parse(input) {
      const link = /^https:\/\/([a-z0-9.-]+)\/a\/([A-Za-z0-9_.]{1,50})(?:[/?#].*)?$/.exec(
        input.trim(),
      );
      const [name, server] = link
        ? [link[2]!, link[1]!]
        : (input.trim().replace(/^@/, '').split('@') as [string, string | undefined]);
      return server &&
        /^[A-Za-z0-9_.]{1,50}$/.test(name) &&
        peertubeServers.includes(server.toLowerCase())
        ? name + '@' + server.toLowerCase()
        : undefined;
    },
    async read(handle, get) {
      const [name, server] = handle.split('@') as [string, string];
      const data = object(
        json(
          await get(
            'https://' + server + '/api/v1/accounts/' + name + '/videos?count=50&sort=-publishedAt',
          ),
        ),
      );
      return array(data.data).flatMap((row) => {
        const post = object(row),
          id = text(post.uuid),
          url = publicLink(text(post.url));
        invariant(/^[0-9a-f-]{36}$/.test(id), 'Unexpected video.');
        if (!url) return [];
        return [
          {
            key: id,
            url,
            title: plainTitle(words(post.name)),
            format: 'video',
            topic: Array.isArray(post.tags) ? topicName(post.tags[0]) : '',
            published: published(post.publishedAt),
            counts: known({ views: post.views, likes: post.likes, comments: post.comments }),
          },
        ];
      });
    },
  },
  mixcloud: {
    label: 'Mixcloud',
    handle: 'Username',
    example: 'yourname',
    counts: ['views', 'likes', 'comments'],
    parse(input) {
      const name = handleFrom(input, ['mixcloud.com/']);
      return /^[A-Za-z0-9_-]{1,60}$/.test(name) ? name : undefined;
    },
    async read(handle, get) {
      const data = object(
        json(await get('https://api.mixcloud.com/' + handle + '/cloudcasts/?limit=50')),
      );
      return array(data.data).map((row) => {
        const post = object(row),
          url = publicLink(text(post.url));
        invariant(url && url.startsWith('https://www.mixcloud.com/'), 'Unexpected show.');
        const plays = count(post.play_count),
          // A creator who hides plays gets zeros for plays and favorites alike.
          shown = plays > 0;
        const tag = Array.isArray(post.tags) && post.tags.length ? object(post.tags[0]).name : '';
        return {
          key: url,
          url,
          title: plainTitle(words(post.name)),
          format: 'episode',
          topic: topicName(tag),
          published: published(post.created_time),
          counts: known({
            views: shown ? plays : undefined,
            likes: shown ? post.favorite_count : undefined,
            comments: post.comment_count,
          }),
        };
      });
    },
  },
  huggingface: {
    label: 'Hugging Face',
    handle: 'Username',
    example: 'yourname',
    counts: ['likes'],
    parse(input) {
      const name = handleFrom(input, ['huggingface.co/', 'hf.co/']);
      return /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(name) ? name : undefined;
    },
    async read(handle, get) {
      const kinds = [
        ['models', 'model', ''],
        ['datasets', 'dataset', 'datasets/'],
        ['spaces', 'app', 'spaces/'],
      ] as const;
      const found = await Promise.all(
        kinds.map(async ([path, format, prefix]) => {
          const rows = array(
            json(
              await get(
                'https://huggingface.co/api/' +
                  path +
                  '?' +
                  new URLSearchParams({
                    author: handle,
                    sort: 'createdAt',
                    direction: '-1',
                    limit: String(maximumPosts),
                  }),
              ),
            ),
          );
          return rows.map((row) => {
            const post = object(row),
              id = text(post.id);
            invariant(/^[\w.-]{1,96}\/[\w.-]{1,96}$/.test(id), 'Unexpected repository.');
            return {
              key: prefix + id,
              url: 'https://huggingface.co/' + prefix + id,
              title: plainTitle(id.slice(id.indexOf('/') + 1)),
              format,
              topic: topicName(post.pipeline_tag),
              published: published(post.createdAt),
              // Downloads cover the last 30 days only, so they are not a total to compare.
              counts: known({ likes: post.likes }),
            };
          });
        }),
      );
      return found.flat().sort((a, b) => (a.published < b.published ? 1 : -1));
    },
  },
  lobsters: {
    label: 'Lobsters',
    handle: 'Username',
    example: 'yourname',
    counts: ['likes', 'comments'],
    parse(input) {
      const name = handleFrom(input, ['lobste.rs/~', 'lobste.rs/u/']);
      return /^[A-Za-z0-9_-]{1,24}$/.test(name) ? name : undefined;
    },
    async read(handle, get) {
      const rows = array(json(await get('https://lobste.rs/~' + handle + '/stories.json')));
      return rows.map((row) => {
        const post = object(row),
          id = text(post.short_id),
          score = Number(post.score);
        invariant(/^[a-z0-9]{4,10}$/.test(id) && Number.isSafeInteger(score), 'Unexpected story.');
        return {
          key: id,
          url: 'https://lobste.rs/s/' + id,
          title: plainTitle(words(post.title)),
          format: 'post',
          topic: Array.isArray(post.tags) ? topicName(post.tags[0]) : '',
          published: published(post.created_at),
          counts: known({ likes: score < 0 ? undefined : score, comments: post.comment_count }),
        };
      });
    },
  },
  qiita: {
    label: 'Qiita',
    handle: 'Username',
    example: 'yourname',
    counts: ['likes', 'comments'],
    // Without a key the API answers 60 requests an hour for one address.
    daily: 600,
    parse(input) {
      const name = handleFrom(input, ['qiita.com/']);
      return /^[A-Za-z0-9_@-]{1,40}$/.test(name) ? name : undefined;
    },
    async read(handle, get) {
      // Every entry carries its whole text, so ask for fewer of them.
      const rows = array(
        json(await get('https://qiita.com/api/v2/users/' + handle + '/items?per_page=20')),
      );
      return rows.map((row) => {
        const post = object(row),
          id = text(post.id);
        invariant(/^[0-9a-f]{20}$/.test(id), 'Unexpected article.');
        const tag = Array.isArray(post.tags) && post.tags.length ? object(post.tags[0]).name : '';
        return {
          key: id,
          url: 'https://qiita.com/' + handle + '/items/' + id,
          title: plainTitle(words(post.title)),
          format: 'article',
          topic: topicName(tag),
          published: published(post.created_at),
          counts: known({ likes: post.likes_count, comments: post.comments_count }),
        };
      });
    },
  },
} satisfies Record<string, Platform>;
export type PlatformId = keyof typeof platforms;
export const platformIds = Object.keys(platforms) as PlatformId[];
export const isPlatform = (value: string): value is PlatformId => Object.hasOwn(platforms, value);

/** No reliable public read exists for these. Their own exports or a typed count do. */
export const manualPlatforms: Record<string, string> = {
  linkedin: 'LinkedIn',
  x: 'X',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  threads: 'Threads',
  newsletter: 'Newsletter',
  talk: 'Talk or workshop',
  course: 'Course',
  blog: 'Blog',
  reddit: 'Reddit',
  other: 'Other',
};
/** Read with the owner's own key. See keyed.ts. */
export const keyedLabels: Record<string, string> = {
  beehiiv: 'beehiiv',
  kit: 'Kit',
  mailchimp: 'Mailchimp',
  brevo: 'Brevo',
  mailerlite: 'MailerLite',
  buzzsprout: 'Buzzsprout',
  transistor: 'Transistor',
  buttondown: 'Buttondown',
  emailoctopus: 'EmailOctopus',
  getresponse: 'GetResponse',
};
export const platformLabel = (id: string) =>
  isPlatform(id) ? platforms[id].label : (keyedLabels[id] ?? manualPlatforms[id] ?? 'Other');
const homes: [RegExp, PlatformId][] = [
  [/(?:^|\.)youtube\.com$/, 'youtube'],
  [/^bsky\.app$|\.bsky\.social$/, 'bluesky'],
  [/\.substack\.com$/, 'substack'],
  [/^medium\.com$/, 'medium'],
  [/^dev\.to$/, 'devto'],
  [/^podcasts\.apple\.com$/, 'podcast'],
  [/^news\.ycombinator\.com$/, 'hackernews'],
  [/^stackoverflow\.com$/, 'stackoverflow'],
  [/^vimeo\.com$/, 'vimeo'],
  [/^speakerdeck\.com$/, 'speakerdeck'],
  [/\.wordpress\.com$/, 'wordpress'],
  [/\.ghost\.io$/, 'ghost'],
  [/(?:^|\.)tumblr\.com$/, 'tumblr'],
  [/^dailymotion\.com$/, 'dailymotion'],
  [/^mixcloud\.com$/, 'mixcloud'],
  [/^(?:huggingface\.co|hf\.co)$/, 'huggingface'],
  [/^lobste\.rs$/, 'lobsters'],
  [/^qiita\.com$/, 'qiita'],
];
/** Which platform a pasted profile link belongs to. A plain name fits many, so it is not guessed. */
export function platformOf(input: string): PlatformId | undefined {
  const value = input.trim();
  if (value.length > 300) return;
  const address = /^@?[A-Za-z0-9_.]{1,50}@([a-z0-9.-]+)$/i.exec(value)?.[1]?.toLowerCase();
  if (address)
    return mastodonServers.includes(address)
      ? 'mastodon'
      : peertubeServers.includes(address)
        ? 'peertube'
        : undefined;
  if (/^UC[A-Za-z0-9_-]{22}$/.test(value)) return 'youtube';
  if (!/[./]/.test(value)) return;
  const host = URL.parse(
    /^https?:\/\//i.test(value) ? value : 'https://' + value,
  )?.hostname.replace(/^www\./, '');
  if (!host) return;
  if (mastodonServers.includes(host)) return 'mastodon';
  if (peertubeServers.includes(host)) return 'peertube';
  return homes.find(([pattern]) => pattern.test(host))?.[1];
}
/** A chosen platform stays. Without one, the link has to tell. */
export function choosePlatform(platform: string, input: string) {
  const found = platform || platformOf(input);
  if (!found)
    throw new RiscontroError(
      'CONFIG',
      'We do not recognize this link. Choose the platform, or import a file for places we cannot read.',
    );
  return found;
}
export function parseHandle(platform: string, input: string) {
  invariant(isPlatform(platform), 'Choose a supported platform.');
  const handle = input.length <= 300 ? platforms[platform].parse(input) : undefined;
  if (!handle)
    throw new RiscontroError(
      'CONFIG',
      platforms[platform].label +
        ' needs a ' +
        platforms[platform].handle.toLowerCase() +
        ', for example ' +
        platforms[platform].example +
        '.' +
        (platform === 'youtube'
          ? ' On your channel page open More, then Share channel and Copy channel ID.'
          : '') +
        (platform === 'mastodon' ? ' Supported servers: ' + mastodonServers.join(', ') + '.' : '') +
        (platform === 'peertube' ? ' Supported servers: ' + peertubeServers.join(', ') + '.' : ''),
    );
  return handle;
}
export function readAudience(platform: PlatformId, handle: string, fetcher?: Fetcher) {
  const entry: Platform = platforms[platform];
  return entry.audience?.(handle, contentTransport(fetcher));
}
export async function readPlatform(platform: PlatformId, handle: string, fetcher?: Fetcher) {
  const posts = await platforms[platform].read(handle, contentTransport(fetcher));
  return [...new Map(posts.slice(0, maximumPosts).map((post) => [post.key, post])).values()];
}
