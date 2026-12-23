import { RiscontroError, invariant } from '../errors.js';
import { retryAfterSeconds } from '../retry-after.js';
import type { Fetcher } from '../http.js';
import { between, blocks, decode, label, linkNames, maximumPosts } from './feed.js';
import { plainTitle, publicLink, published, topicName } from './feed.js';
import type { Get, Platform, Post } from './platforms.js';
import { siteFetch } from './site-fetch.js';

const maximumBytes = 3 * 1024 * 1024;
const maximumItems = 2000;
const maximumRequests = 10;
const hostname = new RegExp('^(?:' + label + '\\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$');
/** They refuse outside readers. Their own export files work. */
const closed: [RegExp, string][] = [
  [/(?:^|\.)linkedin\.com$/, 'LinkedIn'],
  [/(?:^|\.)(?:x|twitter)\.com$/, 'X'],
  [/(?:^|\.)instagram\.com$/, 'Instagram'],
  [/(?:^|\.)(?:facebook|fb)\.com$/, 'Facebook'],
  [/(?:^|\.)tiktok\.com$/, 'TikTok'],
  [/(?:^|\.)threads\.(?:net|com)$/, 'Threads'],
  [/(?:^|\.)reddit\.com$/, 'Reddit'],
];

/** Stops at the limit. The caller decides whether the first part is enough. */
export async function limitedBody(response: Response) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maximumBytes) {
      await reader.cancel();
      return { bytes: Buffer.concat(chunks), complete: false };
    }
    chunks.push(value);
  }
  return { bytes: Buffer.concat(chunks), complete: true };
}

function siteUrl(value: string, base?: string) {
  const url = URL.parse(value.trim().replace(/^http:/i, 'https:'), base);
  if (
    url?.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    url.hostname.length > 253 ||
    !hostname.test(url.hostname)
  )
    return;
  url.hash = '';
  return url;
}
/** Old feeds declare their character set in the first line. */
function readable(bytes: Buffer) {
  const name = /^[^<]{0,10}<\?xml[^>]{0,100}encoding=["']([\w-]{1,20})["']/.exec(
    bytes.toString('latin1', 0, 200),
  )?.[1];
  try {
    return new TextDecoder(name ?? 'utf-8').decode(bytes);
  } catch {
    return bytes.toString('utf8');
  }
}

/** One check of one site: a few requests, one shared deadline, no key or cookie. */
export function siteTransport(fetcher?: Fetcher): Get {
  const signal = AbortSignal.timeout(20_000);
  let requests = 0;
  return async (address) => {
    let url = siteUrl(address);
    while (url) {
      if (++requests > maximumRequests)
        throw new RiscontroError('REDIRECT', 'This site sends us in circles. Paste the feed link.');
      let response: Response, body;
      try {
        response = await (fetcher
          ? fetcher(url.href, { redirect: 'manual', credentials: 'omit', signal })
          : siteFetch(url.href, signal));
        if (response.ok) body = (await limitedBody(response)).bytes;
        else await response.body?.cancel();
      } catch {
        throw new RiscontroError(
          'NETWORK',
          'We could not reach this site over a secure connection.',
          true,
        );
      }
      if (body) return readable(body);
      const { status } = response;
      if (status >= 300 && status < 400) {
        url = siteUrl(response.headers.get('location') ?? '', url.href);
        continue;
      }
      if (status === 404 || status === 410)
        throw new RiscontroError('NOT_FOUND', 'There is no page at this address.');
      if (status === 401 || status === 403)
        throw new RiscontroError(
          'PERMISSION',
          'This site does not let automatic readers in. Import a file instead.',
        );
      throw new RiscontroError(
        status === 429 ? 'RATE_LIMIT' : 'UNAVAILABLE',
        'This site is not answering right now.',
        true,
        retryAfterSeconds(response.headers, Date.now(), false),
      );
    }
    throw new RiscontroError('REDIRECT', 'This site sends us to an address we cannot read.');
  };
}

const isFeed = (value: string) => /<(?:rss|feed|rdf:RDF)[\s>]/.test(value.slice(0, 3000));
const attribute = (tag: string, name: string) => {
  const found = new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]{0,1000})"|\'([^\']{0,1000})\')', 'i');
  const match = found.exec(tag);
  return decode(match?.[1] ?? match?.[2] ?? '');
};
const tags = (block: string, name: string) =>
  block.match(new RegExp('<' + name + '\\s[^<>]{1,2000}>', 'gi')) ?? [];

/** The feed a page announces in its head, without the feeds of its comments. */
export function feedLink(page: string, address: string) {
  for (const tag of tags(page, 'link')) {
    if (!/\balternate\b/i.test(attribute(tag, 'rel'))) continue;
    if (!/^application\/(?:rss|atom)\+xml/i.test(attribute(tag, 'type'))) continue;
    const href = attribute(tag, 'href');
    if (/comments?\b/i.test(href + ' ' + attribute(tag, 'title'))) continue;
    const link = siteUrl(href, address);
    if (link) return link.href;
  }
}

/** RSS 2.0, RSS 1.0 and Atom. An entry without a usable date is left out. */
export function sitePosts(xml: string, address: string): Post[] {
  const link = (value: string) => {
    const url = value.trim() ? siteUrl(value, address) : undefined;
    return url && publicLink(url.href);
  };
  const posts = [
    ...blocks(xml, 'item', maximumItems),
    ...blocks(xml, 'entry', maximumItems),
  ].flatMap((entry) => {
    const date = ['pubDate', 'published', 'dc:date', 'updated']
      .map((name) => between(entry, name).trim())
      .find((value) => Number.isFinite(Date.parse(value)));
    if (!date) return [];
    const links = tags(entry, 'link');
    const enclosures = [
      ...tags(entry, 'enclosure'),
      ...links.filter((tag) => attribute(tag, 'rel') === 'enclosure'),
    ];
    const media = enclosures.map((tag) => attribute(tag, 'type')).join(' ');
    const page = links.find((tag) => /^(?:alternate)?$/.test(attribute(tag, 'rel')));
    const id = between(entry, 'guid').trim() || between(entry, 'id').trim();
    const url =
      link(between(entry, 'link')) ??
      link(page ? attribute(page, 'href') : '') ??
      link(/^https?:/i.test(id) ? id : '') ??
      link(attribute(enclosures[0] ?? '', 'url')) ??
      link(address);
    if (!url) return [];
    const topic = topicName(
      decode(between(entry, 'category')) || attribute(tags(entry, 'category')[0] ?? '', 'term'),
    );
    return [
      {
        key: id || url,
        url,
        // Short posts often have no title. Their first words do.
        title: plainTitle(
          decode(between(entry, 'title') || between(entry, 'description')).slice(0, 2000),
        ),
        format: media.includes('audio/')
          ? 'episode'
          : media.includes('video/')
            ? 'video'
            : 'article',
        topic: topic === 'uncategorized' ? '' : topic,
        published: published(date),
        counts: {},
        ...linkNames(entry),
      },
    ];
  });
  // Most feeds start with the newest entry. Some start with the first one ever.
  return posts.sort((a, b) => b.published.localeCompare(a.published)).slice(0, maximumPosts);
}

export const website: Platform = {
  label: 'Website',
  handle: 'Blog, website or podcast feed address',
  example: 'yourname.com',
  counts: [],
  open: true,
  parse(input) {
    const value = input.trim().replace(/^feed:(?:\/\/)?/i, '');
    if (/\s/.test(value)) return;
    const url = siteUrl(/^https?:\/\//i.test(value) ? value : 'https://' + value);
    if (!url) return;
    const refused = closed.find(([pattern]) => pattern.test(url.hostname))?.[1];
    if (refused)
      throw new RiscontroError(
        'CONFIG',
        refused + ' does not let other services read posts. Import its file or add posts by hand.',
      );
    for (const name of [...url.searchParams.keys()]) {
      // A paid feed carries its password in the link. It is not ours to keep.
      if (/^(?:.*token|auth|.*key|secret|sig|signature|password|pass)$/i.test(name))
        throw new RiscontroError(
          'CONFIG',
          'This looks like a private feed link. Use the public address instead.',
        );
      if (/^(?:utm_.*|fbclid|gclid)$/i.test(name)) url.searchParams.delete(name);
    }
    return url.host + (url.pathname === '/' ? '' : url.pathname) + url.search;
  },
  async read(handle, get) {
    const address = 'https://' + handle;
    const page = await get(address);
    if (isFeed(page)) return sitePosts(page, address);
    const announced = feedLink(page, address);
    const usual = ['/feed', '/rss.xml', '/feed.xml', '/index.xml', '/atom.xml'];
    const places = announced
      ? [announced]
      : handle.includes('/')
        ? []
        : usual.map((p) => new URL(p, address).href);
    for (const place of places) {
      try {
        const xml = await get(place);
        if (isFeed(xml)) return sitePosts(xml, place);
      } catch (error) {
        invariant(error instanceof RiscontroError, 'Unexpected failure.');
        if (announced || error.code !== 'NOT_FOUND') throw error;
      }
    }
    throw new RiscontroError(
      'NOT_FOUND',
      'We found no feed at this address. Paste the feed link itself, often yourname.com/feed.',
    );
  },
};
