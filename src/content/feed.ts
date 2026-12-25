import { invariant } from '../errors.js';
import { day } from '../time.js';

/** The newest posts one check keeps. */
export const maximumPosts = 50;
/** One label of a host name, lower case. */
export const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';

const names: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};
/** One pass only, so an encoded entity cannot decode twice into markup. */
export function decode(value: string) {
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
/** Names of campaign links in a post. Everything else in its text is read past. */
export function linkNames(source: string): { names?: string[] } {
  // An address inside HTML inside a feed is encoded twice.
  const found = decode(decode(source)).matchAll(
    /[?&#](?:utm_campaign|client_reference_id)=([a-z0-9](?:[\w.-]{0,58}[\w-])?)(?!\.?[\w%-])/gi,
  );
  const names = [...new Set([...found].map((match) => match[1]!))];
  return names.length ? { names } : {};
}
export function between(block: string, name: string) {
  const open = new RegExp('<' + name + '(?:\\s[^<>]{0,500})?>').exec(block);
  if (!open) return '';
  const start = open.index + open[0].length;
  const end = block.indexOf('</' + name + '>', start);
  if (end < 0) return '';
  const raw = block.slice(start, end).trim();
  return raw.startsWith('<![CDATA[') && raw.endsWith(']]>') ? raw.slice(9, -3) : decode(raw);
}
export function blocks(xml: string, name: string, maximum = maximumPosts) {
  const found: string[] = [];
  let at = 0;
  while (found.length < maximum) {
    const start = xml.indexOf('<' + name, at);
    if (start < 0) break;
    // RSS 1.0 lists its entries in <items> first. That is another tag, not an entry.
    if (!/[\s>]/.test(xml[start + name.length + 1] ?? '')) {
      at = start + 1;
      continue;
    }
    const end = xml.indexOf('</' + name + '>', start);
    if (end < 0) break;
    found.push(xml.slice(start, end));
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
export const topicName = (value: unknown) =>
  typeof value === 'string' ? plainTitle(value, '').toLowerCase().slice(0, 40) : '';
