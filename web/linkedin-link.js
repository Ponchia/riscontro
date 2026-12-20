export const feed = 'https://www.linkedin.com/feed/update/';

export function publicPostLink(link) {
  if (typeof link !== 'string' || link.length > 2048 || /[\u0000-\u001f\u007f]/.test(link)) return;
  // Only keep the platform identifier. Slugs can contain names and post text.
  const path = link.split(/[?#]/, 1)[0];
  const update =
    /^https:\/\/(?:www\.)?linkedin\.com\/feed\/update\/(urn:li:(?:activity|share|ugcPost):[1-9]\d{0,19})\/?$/.exec(
      path,
    );
  if (update) return feed + update[1] + '/';
  const slug =
    /^https:\/\/(?:www\.)?linkedin\.com\/posts\/[A-Za-z0-9_%.-]+-activity-([1-9]\d{0,19})-[A-Za-z0-9_-]+\/?$/.exec(
      path,
    );
  if (!slug) return;
  return feed + 'urn:li:activity:' + slug[1] + '/';
}
