export const feed = 'https://www.linkedin.com/feed/update/';

export const metrics = {
  LinkedIn: ['Comments', 'Reactions'],
  Reddit: ['Comments'],
  X: ['Replies', 'Likes', 'Reposts', 'Views'],
  YouTube: ['Comments', 'Likes', 'Views'],
};

// Use a single parser for the draft, offline import and outbound links.
// Never resolve redirects or retain usernames, community names or query tracking.
export function reviewedLink(link) {
  if (typeof link !== 'string' || link.length > 2048 || /[\u0000-\u001f\u007f]/.test(link)) return;
  const path = link.split(/[?#]/, 1)[0];
  const reddit =
    /^https:\/\/(?:(?:(?:www|old|np|m)\.)?reddit\.com\/(?:r\/[A-Za-z0-9_]{1,32}\/)?comments\/([A-Za-z0-9]{1,16})(?:\/[A-Za-z0-9_%.-]+)?|redd\.it\/([A-Za-z0-9]{1,16}))\/?$/.exec(
      path,
    );
  if (reddit) {
    const id = (reddit[1] ?? reddit[2]).toLowerCase();
    return { label: 'Reddit', id, url: 'https://www.reddit.com/comments/' + id + '/' };
  }
  const status =
    /^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,15}|i\/web)\/status\/([1-9]\d{0,19})\/?$/.exec(
      path,
    );
  if (status) return { label: 'X', id: status[1], url: 'https://x.com/i/status/' + status[1] };
  let video =
    /^https:\/\/(?:youtu\.be\/|(?:(?:www|m)\.)?youtube\.com\/(?:shorts|live)\/)([a-zA-Z0-9_-]{11})\/?$/.exec(
      path,
    )?.[1];
  if (/^https:\/\/(?:(?:www|m)\.)?youtube\.com\/watch\/?$/.test(path)) {
    const ids = new URL(link).searchParams.getAll('v');
    if (ids.length === 1 && /^[A-Za-z0-9_-]{11}$/.test(ids[0])) video = ids[0];
  }
  if (video)
    return { label: 'YouTube', id: video, url: 'https://www.youtube.com/watch?v=' + video };
  const update =
    /^https:\/\/(?:www\.)?linkedin\.com\/feed\/update\/(urn:li:(?:activity|share|ugcPost):[1-9]\d{0,19})\/?$/.exec(
      path,
    );
  if (update)
    return { label: 'LinkedIn', id: update[1].split(':').pop(), url: feed + update[1] + '/' };
  const slug =
    /^https:\/\/(?:www\.)?linkedin\.com\/posts\/[A-Za-z0-9_%.-]+-activity-([1-9]\d{0,19})-[A-Za-z0-9_-]+\/?$/.exec(
      path,
    );
  if (!slug) return;
  return { label: 'LinkedIn', id: slug[1], url: feed + 'urn:li:activity:' + slug[1] + '/' };
}
