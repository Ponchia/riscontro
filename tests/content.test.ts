import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  checkAccount,
  contentAccounts,
  contentCsv,
  contentSchema,
  followAccount,
  importPosts,
  libraryItems,
  removePost,
  setTopic,
  unfollowAccount,
} from '../src/content/library.js';
import {
  contentTransport,
  parseHandle,
  platformIds,
  platformOf,
  readPlatform,
} from '../src/content/platforms.js';
import { adviceResult, answerAdvice, clearLead, weeklyAdvice } from '../src/content/advice.js';
import { linkNames } from '../src/content/feed.js';
import type { PlatformId } from '../src/content/platforms.js';
import type { Fetcher } from '../src/http.js';
import { contentReport, rhythm } from '../src/content/report.js';
import { formatContent } from '../src/content/cli.js';
import { contentRows, contentTemplate } from '../web/content-csv.js';

const now = new Date('2026-07-20T12:00:00Z');
const at = (days: number) => new Date(+now + days * 86400000);
const library = () => {
  const db = new DatabaseSync(':memory:');
  contentSchema(db);
  return db;
};
const answer = (body: unknown) => async () =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body));
const video = (id: string, title: string, published: string, views: number, likes = 3) =>
  `<entry><yt:videoId>${id}</yt:videoId><title>${title}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${id}"/><published>${published}T10:00:00+00:00</published><media:starRating count="${likes}" average="5"/><media:statistics views="${views}"/></entry>`;
const channel = 'UC' + 'a'.repeat(22);
const feed = (...entries: string[]) => '<?xml version="1.0"?><feed>' + entries.join('') + '</feed>';

test('platform readers keep public counts, own posts and plain titles only', async () => {
  const [clip] = await readPlatform(
    'youtube',
    channel,
    answer(
      feed(
        video('abcdefghijk', 'Prices &amp; &lt;b&gt;fees&lt;/b&gt; #Pricing', '2026-07-01', 120),
      ),
    ),
  );
  assert.deepEqual(clip, {
    key: 'abcdefghijk',
    url: 'https://www.youtube.com/watch?v=abcdefghijk',
    title: 'Prices & fees #Pricing',
    format: 'video',
    topic: 'pricing',
    published: '2026-07-01',
    counts: { views: 120, likes: 3 },
  });
  const post = (id: string, extra = {}) => ({
    post: {
      uri: 'at://did:plc:abc/app.bsky.feed.post/' + id,
      record: { text: 'Line one\nline two', createdAt: '2026-07-02T09:00:00Z' },
      likeCount: 4,
      replyCount: 0,
      repostCount: 1,
    },
    ...extra,
  });
  const posts = await readPlatform(
    'bluesky',
    'name.example',
    answer({ feed: [post('3abc'), post('3xyz', { reason: { by: 'someone' } })] }),
  );
  assert.equal(posts.length, 1);
  assert.equal(posts[0]!.title, 'Line one line two');
  assert.deepEqual(posts[0]!.counts, { likes: 4, comments: 0, shares: 1 });
  const [episode] = await readPlatform(
    'substack',
    'letters',
    answer(
      '<rss><channel><item><title><![CDATA[A <i>quiet</i> week]]></title><link>https://letters.substack.com/p/week?utm_source=x</link><pubDate>Fri, 03 Jul 2026 08:00:00 GMT</pubDate></item></channel></rss>',
    ),
  );
  assert.equal(episode!.title, 'A quiet week');
  assert.equal(episode!.url, 'https://letters.substack.com/p/week');
  assert.deepEqual(episode!.counts, {}); // No counts is not zero.
});
test('a link in a post is recognised by its name, however the platform writes it', async () => {
  const link = 'https://cal.com/ada/call?utm_source=x&utm_medium=post&utm_campaign=';
  const inFeed = (body: string) =>
    answer(
      '<rss><channel><item><title>A</title><link>https://letters.substack.com/p/a?utm_campaign=own-address</link><pubDate>Fri, 03 Jul 2026 08:00:00 GMT</pubDate>' +
        body +
        '</item></channel></rss>',
    );
  const names = async (platform: PlatformId, handle: string, fetcher: Fetcher) =>
    (await readPlatform(platform, handle, fetcher)).map((post) => post.names);
  const html = '<a href="' + link.replaceAll('&', '&amp;') + 'price">Book</a>';
  assert.deepEqual(
    await names(
      'substack',
      'letters',
      inFeed('<content:encoded><![CDATA[' + html + ']]></content:encoded>'),
    ),
    [['own-address', 'price']],
  );
  assert.deepEqual(
    await names(
      'website',
      'letters.example',
      inFeed(
        '<description>' +
          html.replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
          ' and ' +
          link.replaceAll('&', '&amp;') +
          'second. More</description>',
      ),
    ),
    [['own-address', 'price', 'second']],
  );
  const bluesky = {
    post: {
      uri: 'at://did:plc:abc/app.bsky.feed.post/3abc',
      record: {
        text: 'Book: cal.com/ada/call?utm...',
        facets: [{ features: [{ uri: link + 'price' }] }],
        createdAt: '2026-07-02T09:00:00Z',
      },
      likeCount: 0,
      replyCount: 0,
      repostCount: 0,
    },
  };
  assert.deepEqual(await names('bluesky', 'name.example', answer({ feed: [bluesky] })), [
    ['price'],
  ]);
  const described = video('abcdefghijk', 'A', '2026-07-01', 1).replace(
    '</entry>',
    '<media:description>Book ' +
      link.replaceAll('&', '&amp;') +
      'price%20x or ' +
      link.replaceAll('&', '&amp;') +
      'video\nBye</media:description></entry>',
  );
  assert.deepEqual(await names('youtube', channel, answer(feed(described))), [['video']]);
});
test('names that an owner chose elsewhere are read whole, or not at all', () => {
  const found = (text: string) => linkNames('https://x.example/?utm_campaign=' + text).names;
  assert.deepEqual(found('Spring_Launch-2026.v2&x=1'), ['Spring_Launch-2026.v2']);
  assert.deepEqual(found('spring. More'), ['spring']);
  for (const other of ['spring%20sale', 'spring.%20', '', 'a'.repeat(61)])
    assert.equal(found(other), undefined);
});
test('answers, videos and talks keep only what the platform publishes', async () => {
  const answers = await readPlatform(
    'stackoverflow',
    '12',
    answer({
      items: [
        {
          answer_id: 7,
          title: 'Sort &quot;keys&quot;',
          score: 8,
          comment_count: 1,
          creation_date: 1782900000,
          tags: ['go'],
        },
        {
          answer_id: 8,
          title: 'Other',
          score: -2,
          comment_count: 0,
          creation_date: 1782900000,
          tags: [],
        },
      ],
    }),
  );
  assert.equal(answers[0]!.title, 'Sort "keys"');
  assert.equal(answers[0]!.published, '2026-07-01');
  assert.deepEqual(answers[0]!.counts, { likes: 8, comments: 1 });
  assert.deepEqual(answers[1]!.counts, { comments: 0 });
  const video = { id: 5, title: 'Reel', upload_date: '2026-07-01 23:10:00', tags: 'design, film' };
  const videos = await readPlatform(
    'vimeo',
    'studio',
    answer([
      { ...video, stats_number_of_plays: 40 },
      { ...video, id: 6 },
    ]),
  );
  assert.deepEqual(
    videos.map((v) => v.counts),
    [{ views: 40 }, {}],
  ); // Hidden is not zero.
  assert.equal(videos[0]!.topic, 'design');
  const [talk] = await readPlatform(
    'speakerdeck',
    'ada',
    answer(
      '<feed><entry><id>tag:speakerdeck.com,2005:Talk/33</id><published>2026-07-01T08:00:00Z</published><link rel="alternate" type="text/html" href="https://speakerdeck.com/ada/pricing"/><title>Pricing</title></entry></feed>',
    ),
  );
  assert.equal(talk!.url, 'https://speakerdeck.com/ada/pricing');
  assert.equal(parseHandle('stackoverflow', 'https://stackoverflow.com/users/12/ada'), '12');
});

test('newer platforms keep hidden counts unknown and never use a partial total', async () => {
  const [article] = await readPlatform(
    'wordpress',
    'ada.wordpress.com',
    answer({
      posts: [
        {
          ID: 4,
          title: 'Fees &amp; terms',
          URL: 'https://ada.wordpress.com/2026/07/01/fees/',
          date: '2026-07-01T08:00:00+02:00',
          like_count: 3,
          discussion: { comment_count: 1 },
          categories: { Pricing: {} },
        },
      ],
    }),
  );
  assert.deepEqual(
    [article!.title, article!.topic, article!.counts],
    ['Fees & terms', 'pricing', { likes: 3, comments: 1 }],
  );
  const show = {
    name: 'Set',
    created_time: '2026-07-01T08:00:00Z',
    tags: [{ name: 'Folk' }],
    comment_count: 2,
  };
  const shows = await readPlatform(
    'mixcloud',
    'ada',
    answer({
      data: [
        { ...show, url: 'https://www.mixcloud.com/ada/one/', play_count: 9, favorite_count: 0 },
        { ...show, url: 'https://www.mixcloud.com/ada/two/', play_count: 0, favorite_count: 0 },
      ],
    }),
  );
  assert.deepEqual(
    shows.map((s) => s.counts),
    [{ views: 9, likes: 0, comments: 2 }, { comments: 2 }],
  );
  const repositories = await readPlatform('huggingface', 'ada', async (url) =>
    Response.json(
      String(url).includes('/api/spaces')
        ? [{ id: 'ada/demo', createdAt: '2026-07-02T08:00:00Z', likes: 4, downloads: 900 }]
        : [],
    ),
  );
  assert.deepEqual(repositories[0]!.counts, { likes: 4 });
  assert.equal(repositories[0]!.url, 'https://huggingface.co/spaces/ada/demo');
  const [video] = await readPlatform(
    'dailymotion',
    'ada',
    answer({
      list: [{ id: 'x1ab', title: 'Reel', created_time: 1782900000, views_total: 5, tags: [] }],
    }),
  );
  assert.deepEqual([video!.published, video!.counts], ['2026-07-01', { views: 5 }]);
  const [clip] = await readPlatform(
    'peertube',
    'ada@tilvids.com',
    answer({
      data: [
        {
          uuid: '44b952f8-b95b-479b-ae99-317bc02324e5',
          url: 'https://tilvids.com/videos/watch/44b952f8-b95b-479b-ae99-317bc02324e5',
          name: 'Reel',
          publishedAt: '2026-07-01T08:00:00Z',
          views: 8,
          likes: 1,
          comments: 0,
        },
      ],
    }),
  );
  assert.deepEqual(clip!.counts, { views: 8, likes: 1, comments: 0 });
  const [story] = await readPlatform(
    'lobsters',
    'ada',
    answer([
      { short_id: 'ab12cd', title: 'Go', created_at: '2026-07-01T08:00:00Z', score: -1, tags: [] },
    ]),
  );
  assert.deepEqual(story!.counts, {});
  const [note] = await readPlatform(
    'qiita',
    'ada',
    answer([
      {
        id: '643e7eacf7ce862e2ad2',
        title: 'Go',
        created_at: '2026-07-01T23:30:00+09:00',
        likes_count: 2,
        comments_count: 0,
        tags: [],
      },
    ]),
  );
  assert.deepEqual([note!.published, note!.counts], ['2026-07-01', { likes: 2, comments: 0 }]);
});
test('a profile link names its platform and a plain name does not', () => {
  for (const [link, platform, handle] of [
    ['https://bsky.app/profile/ada.example', 'bluesky', 'ada.example'],
    ['ada.bsky.social', 'bluesky', 'ada.bsky.social'],
    ['@ada@mastodon.social', 'mastodon', 'ada@mastodon.social'],
    ['https://hachyderm.io/@ada', 'mastodon', 'ada@hachyderm.io'],
    ['https://tilvids.com/a/ada/videos', 'peertube', 'ada@tilvids.com'],
    ['https://letters.substack.com/about', 'substack', 'letters'],
    ['https://medium.com/@ada', 'medium', 'ada'],
    ['https://dev.to/ada', 'devto', 'ada'],
    ['https://www.tumblr.com/ada', 'tumblr', 'ada'],
    ['https://ada.tumblr.com/', 'tumblr', 'ada'],
    ['ada.ghost.io', 'ghost', 'ada'],
    ['https://ada.wordpress.com/blog', 'wordpress', 'ada.wordpress.com'],
    ['https://www.dailymotion.com/ada', 'dailymotion', 'ada'],
    ['https://www.mixcloud.com/ada/', 'mixcloud', 'ada'],
    ['https://huggingface.co/ada', 'huggingface', 'ada'],
    ['https://lobste.rs/~ada', 'lobsters', 'ada'],
    ['https://qiita.com/ada', 'qiita', 'ada'],
    ['https://news.ycombinator.com/user?id=ada', 'hackernews', 'ada'],
    ['https://podcasts.apple.com/ch/podcast/talk/id1000000001', 'podcast', '1000000001'],
  ] as const) {
    assert.equal(platformOf(link), platform, link);
    assert.equal(parseHandle(platform, link), handle, link);
  }
  for (const site of ['example.org', 'https://example.org/ada', 'https://dev.to.example.org/a'])
    assert.equal(platformOf(site), 'website', site);
  for (const unknown of [
    'ada',
    '@ada',
    'ada@example.org',
    'https://127.0.0.1/ada',
    'http://[::1]/',
  ])
    assert.equal(platformOf(unknown), undefined, unknown);
});

test('accounts cannot select another origin and redirects are refused', async () => {
  let requests = 0;
  const get = contentTransport(async () => {
    requests++;
    return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/' } });
  });
  for (const url of [
    'http://dev.to/api',
    'https://dev.to:8443/',
    'https://user@dev.to/',
    'https://127.0.0.1/',
    'https://a.b.substack.com/feed',
    'https://substack.com.example.org/feed',
    'https://a.b.ghost.io/rss/',
    'https://ghost.io.example.org/rss/',
    'https://a.b.tumblr.com/rss',
  ])
    await assert.rejects(get(url), /Unapproved/);
  assert.equal(requests, 0);
  await assert.rejects(get('https://dev.to/api'), /redirects/);
  for (const [platform, handle] of [
    ['substack', 'evil.example.org/x'],
    ['substack', 'a.b'],
    ['mastodon', 'me@127.0.0.1'],
    ['mastodon', 'me@unlisted.example'],
    ['medium', 'x/../../y z'],
    ['youtube', '@handle'],
    ['bluesky', 'localhost'],
    ['devto', 'a?b=c&d'],
    ['wordpress', '127.0.0.1'],
    ['wordpress', 'localhost'],
    ['peertube', 'me@unlisted.example'],
    ['ghost', 'a.b'],
  ]) {
    try {
      const parsed = parseHandle(platform!, handle!);
      assert.match(parsed, /^[A-Za-z0-9._@-]+$/);
      assert.ok(!parsed.includes('/'));
    } catch (error) {
      assert.match((error as Error).message, /needs a/);
    }
  }
  assert.throws(() => parseHandle('youtube', '@handle'), /Copy channel ID/);
  assert.equal(parseHandle('mastodon', 'https://mastodon.social/@me'), 'me@mastodon.social');
  assert.equal(platformIds.length, 21);
});

test('a new YouTube channel is read from its uploads list and shown by name', async () => {
  const db = library();
  followAccount(db, 'n', 'youtube', channel, now);
  const [account] = contentAccounts(db, 'n');
  const asked: string[] = [];
  const answers = (uploads: Response) => async (url: string | URL | Request) => {
    const { searchParams } = new URL(String(url));
    asked.push(searchParams.get('playlist_id') ?? 'channel');
    return searchParams.has('playlist_id')
      ? uploads
      : new Response('<feed><title>Ada &amp; Films</title></feed>');
  };
  const none = await checkAccount(
    db,
    'n',
    account!,
    now,
    answers(new Response('', { status: 404 })),
  );
  assert.deepEqual([none.status, none.posts], ['success', 0]);
  const waiting = contentReport(db, 'n', now);
  assert.equal(waiting.accounts[0]!.name, 'Ada & Films');
  assert.match(waiting.suggestion.title, /will appear here/);
  // Only a missing list means no videos. Any other failure is reported.
  const failed = await checkAccount(
    db,
    'n',
    account!,
    at(1),
    answers(new Response('', { status: 500 })),
  );
  assert.equal(failed.status, 'failed');
  const first = feed(video('abcdefghijk', 'First film', '2026-07-01', 0));
  const found = await checkAccount(db, 'n', account!, at(2), answers(new Response(first)));
  assert.deepEqual([found.status, found.added], ['success', 1]);
  assert.deepEqual(new Set(asked), new Set(['channel', 'UU' + 'a'.repeat(22)]));
  db.close();
});
test('checks store changes only, keep history on failure and respect an owner’s topic', async () => {
  const db = library();
  followAccount(db, 'a', 'youtube', channel, now);
  const [account] = contentAccounts(db, 'a');
  const read = (views: number, title = 'Talk #news') =>
    answer(feed(video('abcdefghijk', title, '2026-07-01', views)));
  await checkAccount(db, 'a', account!, now, read(100));
  const id = libraryItems(db, 'a', '2026-01-01')[0]!.id;
  setTopic(db, 'a', id, 'Pricing');
  await checkAccount(db, 'a', account!, at(1), read(100));
  await checkAccount(db, 'a', account!, at(2), read(140));
  const values = () =>
    db
      .prepare("SELECT day,value FROM content_readings WHERE metric='views' ORDER BY day")
      .all()
      .map((r) => [r.day, r.value]);
  assert.deepEqual(values(), [
    ['2026-07-20', 100],
    ['2026-07-22', 140],
  ]);
  const before = libraryItems(db, 'a', '2026-01-01');
  assert.equal(before[0]!.topic, 'pricing');
  const limited = await checkAccount(
    db,
    'a',
    account!,
    at(3),
    async () => new Response(null, { status: 429, headers: { 'retry-after': '259200' } }),
  );
  assert.equal(limited.status, 'failed');
  assert.deepEqual(libraryItems(db, 'a', '2026-01-01'), before);
  assert.ok(contentAccounts(db, 'a')[0]!.due >= +at(6)); // Longer than the daily check.
  const broken = await checkAccount(
    db,
    'a',
    account!,
    at(7),
    answer(feed(video('abcdefghijk', 'x', '2026-07-01', 1), video('bad', 'y', '2026-07-01', 1))),
  );
  assert.equal(broken.status, 'failed');
  assert.deepEqual(libraryItems(db, 'a', '2026-01-01'), before);
  // Another workspace has its own rows. Removing one leaves the other.
  followAccount(db, 'b', 'youtube', channel, now);
  await checkAccount(db, 'b', account!, now, read(5));
  unfollowAccount(db, 'a', 'youtube', channel, true);
  assert.equal(libraryItems(db, 'a', '2026-01-01').length, 0);
  assert.equal(libraryItems(db, 'b', '2026-01-01').length, 1);
});

test('posts are compared with the usual result on their own platform, and only when settled', () => {
  const db = library();
  const row = (date: string, platform: string, title: string, views?: number, topic = '') => ({
    date,
    platform,
    title,
    topic,
    ...(views === undefined ? {} : { views }),
  });
  importPosts(
    db,
    'a',
    [
      row('2026-07-01', 'linkedin', 'one', 100, 'pricing'),
      row('2026-07-02', 'linkedin', 'two', 100),
      row('2026-07-03', 'linkedin', 'three', 100),
      row('2026-07-04', 'linkedin', 'standout', 300, 'pricing'),
      row('2026-07-19', 'linkedin', 'fresh', 9000),
      row('2026-07-05', 'newsletter', 'letter', 5000),
      row('2026-07-06', 'talk', 'uncounted'),
    ],
    now,
  );
  const report = contentReport(db, 'a', now, 90);
  const post = (title: string) => report.posts.find((p) => p.title === title)!;
  assert.equal(post('standout').multiple, 3);
  assert.deepEqual(
    report.best.map((p) => p.title),
    ['standout'],
  );
  assert.equal(post('fresh').settled, false);
  assert.equal(post('fresh').multiple, null);
  assert.equal(post('letter').multiple, null); // One letter has no usual result.
  assert.deepEqual(post('uncounted').counts, {});
  assert.equal(report.platforms.find((p) => p.platform === 'talk')!.metric, null);
  assert.equal(report.platforms.find((p) => p.platform === 'linkedin')!.usual, 100);
  assert.match(report.suggestion.title, /standout/);
  assert.deepEqual(report.patterns, []); // Two posts do not make a pattern.
  assert.doesNotMatch(JSON.stringify(report.suggestion), /because|caused/);
  assert.match(contentReport(db, 'empty', now).suggestion.title, /Add the places/);
});
test('old strong posts come back once, and a quiet period is not an empty library', () => {
  const db = library();
  const row = (date: string, title: string, views: number, platform = 'linkedin') => ({
    date,
    platform,
    title,
    views,
  });
  importPosts(
    db,
    'a',
    [
      row('2025-01-01', 'Pricing', 900),
      row('2025-01-02', 'Repeated', 800),
      row('2025-01-03', 'plain', 100),
      row('2025-01-04', 'also plain', 100),
      row('2025-01-05', 'third plain', 100),
      row('2025-02-05', 'repeated', 100),
      row('2025-02-06', 'fourth plain', 100),
      row('2025-01-06', 'Lonely letter', 9000, 'newsletter'),
    ],
    now,
  );
  const report = contentReport(db, 'a', now, 90, true);
  assert.deepEqual(
    report.again.map((p) => [p.title, p.multiple]),
    [['Pricing', 9]],
  );
  assert.equal(report.posts.length, 0);
  assert.equal(report.total, 8);
  assert.match(report.suggestion.title, /Publish something small/);
  assert.match(
    formatContent(report),
    /Worth sharing again\n  9.0×  LinkedIn {8}Pricing, 2025-01-01/,
  );
});

test('CSV rows are checked before import and a repeated import updates counts', () => {
  const rows = contentRows(contentTemplate);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]!.views, 1840);
  assert.equal(rows[1]!.likes, undefined);
  const db = library(),
    later = new Date('2026-11-01T12:00:00Z');
  assert.deepEqual(importPosts(db, 'a', rows, later), { added: 2, updated: 0 });
  assert.deepEqual(importPosts(db, 'a', [{ ...rows[0], views: 2000 }], later), {
    added: 0,
    updated: 1,
  });
  assert.equal(
    libraryItems(db, 'a', '2026-01-01').find((i) => i.platform === 'linkedin')!.counts.views,
    2000,
  );
  assert.equal(contentRows('Date;Platform;Title;Impressions\n2026-07-01;X;"a;b";12')[0]!.views, 12);
  assert.throws(() => contentRows('date,platform,title,views\n2026-07-01,x,a,"1,840"'), /Row 1/);
  assert.throws(() => contentRows('date,title\n2026-07-01,a'), /platform column/);
  for (const bad of [
    { date: '2026-02-30', platform: 'x', title: 'a' },
    { date: '2027-01-01', platform: 'x', title: 'a' },
    { date: '2026-07-01', platform: 'unknown', title: 'a' },
    { date: '2026-07-01', platform: 'x', title: 'a', url: 'javascript:alert(1)' },
    { date: '2026-07-01', platform: 'x', title: 'a', views: -1 },
  ])
    assert.throws(() => importPosts(db, 'a', [bad], later), { code: 'SCHEMA' });
  assert.equal(libraryItems(db, 'a', '2026-01-01').length, 2);
});

test('the content command keeps a private library and help stays specific', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'content-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      ['--import', resolve('node_modules/tsx/dist/loader.mjs'), resolve('src/cli.ts'), ...args],
      { cwd: dir, encoding: 'utf8' },
    );
  assert.match(run('content').stderr, /No content library yet/);
  const demo = run('content', '--demo');
  assert.equal(demo.status, 0, demo.stderr);
  assert.match(demo.stdout, /SYNTHETIC/);
  await writeFile(join(dir, 'posts.csv'), 'date,platform,title,views\n2026-01-05,x,Hello,12\n');
  assert.match(run('content', 'import', '--input', 'posts.csv').stdout, /1 posts added/);
  assert.equal((await stat(join(dir, '.riscontro/content.db'))).mode & 0o777, 0o600);
  assert.equal(JSON.parse(run('content', '--days', '366', '--json').stdout).posts.length, 1);
  const help = run('brief', '--help').stdout;
  assert.match(help, /riscontro brief/);
  assert.doesNotMatch(help, /riscontro sync/);
  assert.match(run('help', 'all').stdout, /riscontro backfill/);
  assert.match(run('reprot').stderr, /Did you mean riscontro report/);
  assert.doesNotMatch(run('synthetic-secret-value').stderr, /synthetic-secret/);
});

test('a weekday is named only with five posts, another day to compare and a clear lead', () => {
  const plan = (tuesdays: number, lead: number) => {
    const db = library();
    const rows = [];
    // 2026-07-07 is a Tuesday and 2026-07-09 a Thursday.
    for (let week = 0; week < 5; week++) {
      const shift = (date: string) =>
        new Date(+new Date(date) - week * 7 * 86400000).toISOString().slice(0, 10);
      if (week < tuesdays)
        rows.push({
          date: shift('2026-07-07'),
          platform: 'linkedin',
          title: 't' + week,
          views: lead,
        });
      rows.push({ date: shift('2026-07-09'), platform: 'linkedin', title: 'h' + week, views: 100 });
    }
    importPosts(db, 'w', rows, now);
    return contentReport(db, 'w', now).patterns.filter((p) => p.kind === 'weekday');
  };
  assert.deepEqual(plan(5, 300), [
    { kind: 'weekday', name: 'Tuesday', posts: 5, multiple: 1.5, clear: true },
  ]);
  assert.deepEqual(plan(4, 300), []);
  assert.deepEqual(plan(5, 120), []);
  // A launch day with many posts is one good day, not a good weekday.
  const db = library();
  const day = (date: string, views: number, count = 5) =>
    Array.from({ length: count }, (_, i) => ({
      date,
      platform: 'tiktok',
      title: 'A film with a caption that goes on well past what a suggestion needs, number ' + i,
      views: views + i,
    }));
  importPosts(db, 'l', [...day('2026-07-04', 500), ...day('2026-07-06', 100, 7)], now);
  const launch = contentReport(db, 'l', now);
  assert.deepEqual(launch.patterns, []);
  assert.match(launch.suggestion.title, /^Follow up on “A film with .{30,60}…”$/);
});

test('a topic is suggested only when its lead is too large for luck', () => {
  const plan = (pricing: number[]) => {
    const db = library();
    const others = [60, 70, 80, 90, 100, 110, 120, 130, 140, 150];
    importPosts(
      db,
      'w',
      [
        ...pricing.map((views) => ({ topic: 'pricing', views })),
        ...others.map((views) => ({ topic: 'studio', views })),
      ].map((row, i) => ({
        ...row,
        date: new Date(+new Date('2026-07-10') - i * 86400000).toISOString().slice(0, 10),
        platform: 'linkedin',
        title: 'post ' + i,
      })),
      now,
    );
    const report = contentReport(db, 'w', now);
    return {
      clear: report.patterns.find((p) => p.name === 'pricing')?.clear,
      suggested: report.suggestions.some((entry) => entry.key === 'topic:pricing'),
    };
  };
  assert.deepEqual(plan([200, 210, 220, 230, 240]), { clear: true, suggested: true });
  // The typical post is well ahead here too, but three posts can do that by luck.
  assert.deepEqual(plan([50, 200, 210]), { clear: false, suggested: false });
  assert.equal(clearLead([9, 9, 9, 9, 9], [1, 2, 3, 4, 5], 1), true);
  assert.equal(clearLead([9, 9, 9, 9, 9], [1, 2, 3, 4, 5], 20), false); // The best of many looks good.
  assert.equal(clearLead([1, 1, 1000], [1, 1, 1, 1], 1), false);
  assert.equal(clearLead([], [1], 1), false);
});

test('one suggestion stays for the week, takes an answer and does not come back soon', () => {
  const db = library();
  const at = (date: string) => new Date(date + 'T09:00Z');
  const offer = (...keys: string[]) => ({
    suggestions: [
      ...keys.map((key) => ({
        key,
        title: 'T ' + key,
        detail: '',
        urgent: key.startsWith('pace'),
      })),
      { key: '', title: 'Nothing special', detail: '' },
    ],
  });
  const week = (date: string, ...keys: string[]) => weeklyAdvice(db, 'w', offer(...keys), at(date));
  // 2026-07-20 is a Monday.
  assert.equal(week('2026-07-20', 'topic:a', 'topic:b').key, 'topic:a');
  assert.equal(week('2026-07-24', 'topic:b', 'topic:a').key, 'topic:a'); // A new order changes nothing.
  answerAdvice(db, 'w', { key: 'topic:a', answer: 'skipped' }, at('2026-07-24'));
  assert.equal(week('2026-07-24', 'topic:a', 'topic:b').key, 'topic:b');
  assert.equal(week('2026-07-25', 'topic:b', 'pace:n').key, 'pace:n'); // This cannot wait.
  assert.equal(week('2026-07-26', 'topic:b').key, 'topic:b');
  answerAdvice(db, 'w', { key: 'topic:b', answer: 'done' }, at('2026-07-26'));
  const done = week('2026-07-26', 'topic:a', 'topic:b', 'topic:c');
  assert.equal(done.done, true);
  assert.match(done.title, /T topic:b/);
  assert.equal(week('2026-07-27', 'topic:a', 'topic:b', 'topic:c').key, 'topic:c');
  // With everything answered or shown, say so instead of repeating or claiming no standout.
  assert.match(week('2026-08-03', 'topic:a', 'topic:b', 'topic:c').title, /Nothing new/);
  assert.equal(week('2026-08-03').title, 'Nothing special');
  assert.equal(week('2026-09-28', 'topic:a', 'topic:b', 'topic:c').key, 'topic:c');
  assert.equal(week('2027-02-01', 'topic:a').key, 'topic:a');
  assert.equal(weeklyAdvice(db, 'other', offer('topic:b'), at('2026-07-26')).key, 'topic:b');
  for (const input of [{ key: 'topic:x', answer: 'done' }, { key: 'topic:a', answer: 'x' }, null])
    assert.throws(() => answerAdvice(db, 'w', input, at('2026-07-26')), /suggestion changed/);
});

test('a finished suggestion is followed by how later posts did, and forgets a removed post', () => {
  const db = library();
  const row = (date: string, title: string, views: number, topic = '') => ({
    date,
    platform: 'linkedin',
    title,
    views,
    topic,
  });
  importPosts(
    db,
    'w',
    [
      ...['01', '02', '03', '04', '05'].map((d) => row('2026-06-' + d, 'old ' + d, 100)),
      row('2026-07-08', 'on topic', 200, 'pricing'),
      row('2026-07-09', 'off topic', 100),
      row('2026-07-19', 'too young', 900, 'pricing'),
    ],
    now,
  );
  const report = contentReport(db, 'w', now);
  const add = (key: string, state: string, date: string) =>
    db.prepare('INSERT INTO content_advice VALUES(?,?,?,?,?)').run('w', key, key, state, date);
  add('topic:pricing', 'done', '2026-07-06');
  assert.deepEqual(adviceResult(db, 'w', report, now), {
    title: 'topic:pricing',
    day: '2026-07-06',
    posts: 1,
    typical: 2,
  });
  assert.equal(adviceResult(db, 'w', report, new Date('2026-07-10T09:00Z')), undefined);
  const { id } = report.posts.find((p) => p.title === 'on topic')!;
  add('follow:' + id, 'shown', '2026-07-13');
  removePost(db, 'w', id);
  assert.deepEqual(
    db
      .prepare('SELECT key FROM content_advice')
      .all()
      .map((r) => r.key),
    ['topic:pricing'],
  );
});

test('weeks with and without a post are compared only where the library is complete', () => {
  const db = library();
  const week = (n: number) =>
    new Date(+new Date('2026-07-06') - n * 7 * 86400000).toISOString().slice(0, 10);
  importPosts(
    db,
    'w',
    [0, 2, 4, 6, 9].map((n) => ({ date: week(n), platform: 'linkedin', title: 'p' + n, views: 1 })),
    now,
  );
  const weeks = Array.from({ length: 13 }, (_, n) => ({
    from: week(n),
    outcomes: [0, 2, 4, 6, 9].includes(n) ? 5 : n === 1 ? null : 2,
  }));
  // Week 1 has no result. Weeks before the oldest post are not quiet weeks.
  assert.deepEqual(rhythm(db, 'w', weeks), {
    published: { weeks: 5, typical: 5 },
    quiet: { weeks: 4, typical: 2 },
  });
  assert.equal(rhythm(db, 'w', weeks.slice(0, 7)), undefined);
  assert.equal(rhythm(library(), 'w', weeks), undefined);
});

test('the whole library downloads as a safe file that can be imported again', () => {
  const db = library();
  importPosts(
    db,
    'w',
    [
      { date: '2019-01-05', platform: 'linkedin', title: '=HYPERLINK("x")', views: 0 },
      { date: '2026-07-01', platform: 'newsletter', title: 'A, "quoted" letter', clicks: 4 },
    ],
    now,
  );
  const file = contentCsv(db, 'w');
  assert.match(file, /"'=HYPERLINK/); // Spreadsheets must not run a title.
  const rows = contentRows(file);
  const again = library();
  assert.deepEqual(importPosts(again, 'w', rows, now), { added: 2, updated: 0 });
  const counts = libraryItems(again, 'w', '').map((item) => item.counts);
  assert.deepEqual(counts, [{ clicks: 4 }, { views: 0 }]); // Unknown stays unknown.
});

test('followers are kept per day, shown as a change and never block the posts', async () => {
  const db = library();
  followAccount(db, 'w', 'bluesky', 'ada.bsky.social', now);
  const account = { platform: 'bluesky', handle: 'ada.bsky.social' };
  const reply = (followersCount?: number) => async (input: unknown) =>
    String(input).includes('getProfile')
      ? followersCount === undefined
        ? new Response('', { status: 500 })
        : Response.json({ followersCount })
      : Response.json({ feed: [] });
  const read = (when: Date) => contentReport(db, 'w', when).accounts[0]!;
  await checkAccount(db, 'w', account, now, reply());
  assert.equal(read(now).audience, null); // Withheld is not zero.
  assert.equal(read(now).issue, null);
  await checkAccount(db, 'w', account, now, reply(40));
  assert.deepEqual(read(now).audience, { day: '2026-07-20', value: 40, since: null });
  await checkAccount(db, 'w', account, at(5), reply(37));
  assert.deepEqual(read(at(5)).audience, {
    day: '2026-07-25',
    value: 37,
    since: { day: '2026-07-20', value: 40 },
  });
  unfollowAccount(db, 'w', account.platform, account.handle, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM content_audience').get()!.n, 0);
});
