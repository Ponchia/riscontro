import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  checkAccount,
  contentSchema,
  followAccount,
  importPosts,
  libraryItems,
  setTitle,
  unfollowAccount,
} from '../src/content/library.js';
import { contentReport } from '../src/content/report.js';
import { batches, readPosts, type Recognized, type Unknown } from '../web/content-import.js';
import { unzip } from '../web/unzip.js';
import { sheet, zip } from './export-files.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const known = async (file: Uint8Array) => (await readPosts(file)) as Recognized;
const activity = 'https://www.linkedin.com/feed/update/urn:li:activity:700000000000000000';

test('a LinkedIn export joins both post tables and leaves missing counts unknown', async () => {
  const slug =
    'https://www.linkedin.com/posts/ada-example_three-pricing-mistakes-activity-7000000000000000002-AbCd';
  const file = sheet({
    DISCOVERY: [
      ['Overall Performance', '11/21/2026 - 12/20/2026'],
      ['Impressions', 4100],
    ],
    ENGAGEMENT: [
      ['Date', 'Impressions', 'Engagements'],
      ['11/21/2026', 100, 4],
    ],
    'TOP POSTS': [
      ['Maximum of 50 posts available to include in this list'],
      [
        'Post URL',
        'Post Publish Date',
        'Engagements',
        '',
        'Post URL',
        'Post Publish Date',
        'Impressions',
      ],
      [activity + '1', '12/3/2026', 31, '', slug, '12/4/2026', '1,840'],
      [slug, '12/4/2026', 9, '', activity + '3', '12/5/2026', 0],
    ],
  });
  const found = await known(file);
  assert.equal(found.source, 'LinkedIn analytics');
  assert.deepEqual(found.rows, [
    { date: '2026-12-03', platform: 'linkedin', title: '', url: activity + '1/', engagements: 31 },
    {
      date: '2026-12-04',
      platform: 'linkedin',
      title: 'Three pricing mistakes',
      url: activity + '2/',
      engagements: 9,
      views: 1840,
    },
    { date: '2026-12-05', platform: 'linkedin', title: '', url: activity + '3/', views: 0 },
  ]);
  const db = new DatabaseSync(':memory:');
  contentSchema(db);
  const now = new Date('2026-12-21T12:00:00Z');
  importPosts(db, 'a', found.rows, now);
  const items = contentReport(db, 'a', now).posts;
  assert.equal(items[2]!.title, 'LinkedIn post, 3 Dec 2026');
  setTitle(db, 'a', items[2]!.id, 'Named by me');
  // The next export still has no text and must not remove the chosen name.
  assert.deepEqual(importPosts(db, 'a', found.rows, now), { added: 0, updated: 3 });
  assert.equal(contentReport(db, 'a', now).posts[2]!.title, 'Named by me');
  db.close();
});
test('a TikTok export gets its year from the video number, as CSV or spreadsheet', async () => {
  const head = [
    'Time',
    'Video title',
    'Video link',
    'Post time',
    'Total likes',
    'Total comments',
    'Total shares',
    'Total views',
  ];
  // The number's upper bits hold the second the video was made.
  const video = (made: string) =>
    'https://www.tiktok.com/@example/video/' + ((BigInt(Date.parse(made) / 1000) << 32n) + 7n);
  const rows = [
    [
      'January 5',
      'A bell at night #Legends #Sea Photo by Ada, CC BY 4.0',
      video('2026-12-31T23:30:00Z'),
      'January 1',
      '5',
      '0',
      '1',
      '546',
    ],
    ['January 5', '', video('2026-12-20T12:00:00Z'), 'December 20', '0', '0', '0', '0'],
  ];
  const csv = [head, ...rows].map((r) => r.map((c) => '"' + c + '"').join(',')).join('\n');
  const expected = [
    {
      date: '2027-01-01',
      platform: 'tiktok',
      title: 'A bell at night',
      url: rows[0]![2],
      topic: 'legends',
      format: 'video',
      views: 546,
      likes: 5,
      comments: 0,
      shares: 1,
    },
    {
      date: '2026-12-20',
      platform: 'tiktok',
      title: '',
      url: rows[1]![2],
      format: 'video',
      views: 0,
      likes: 0,
      comments: 0,
      shares: 0,
    },
  ];
  for (const file of [
    zip({ 'Content.csv': '\uFEFF' + csv }),
    zip({ 'Content.xlsx': sheet({ Content: [head, ...rows] }) }),
  ]) {
    const found = await known(file);
    assert.equal(found.source, 'TikTok Studio');
    assert.deepEqual(found.rows, expected);
  }
  // In another language the owner matches the columns, and the year still works.
  const own = (await readPosts(
    bytes('Pubblicato,Link\n12 dicembre,' + video('2026-12-12T20:00:00Z')),
    {
      platform: 'tiktok',
      columns: { date: 0, url: 1 },
    },
  )) as Recognized;
  assert.equal(own.rows[0]!.date, '2026-12-12');
  // A day that contradicts the video's number is not guessed.
  await assert.rejects(
    known(
      bytes(
        [head.join(','), 'x,Title,' + video('2026-12-12T20:00:00Z') + ',May 3,1,1,1,1'].join('\n'),
      ),
    ),
    /publication date/,
  );
});
test('one LinkedIn post, X, YouTube and Meta exports are recognized', async () => {
  const single = await known(
    sheet({
      PERFORMANCE: [
        ['Post URL', activity + '4'],
        ['Post Date', '12/13/2026'],
        ['Impressions', 500],
        ['Reactions', '12'],
        ['Reposts', '-'],
      ],
    }),
  );
  assert.deepEqual(single.rows, [
    {
      date: '2026-12-13',
      platform: 'linkedin',
      title: '',
      url: activity + '4/',
      views: 500,
      likes: 12,
    },
  ]);
  const x = await known(
    bytes(
      '\uFEFFPost id,Date,Post text,Post Link,Impressions,Likes,Engagements,Bookmarks,Shares,New follows,Replies,Reposts\n' +
        '1,"Fri, Dec 4, 2026","Prices, plainly",https://x.com/a/status/1,900,20,41,1,0,0,3,5\n' +
        '2,"Sat, Dec 5, 2026",@someone thanks,https://x.com/a/status/2,12,0,0,0,0,0,0,0\n',
    ),
  );
  assert.deepEqual(x.skipped, { replies: 1 });
  assert.deepEqual(x.rows, [
    {
      date: '2026-12-04',
      platform: 'x',
      title: 'Prices, plainly',
      url: 'https://x.com/a/status/1',
      views: 900,
      likes: 20,
      comments: 3,
      shares: 5,
      engagements: 41,
    },
  ]);
  const studio =
    'Content,Video title,Video publish time,Views,Watch time (hours)\nTotal,,,1300,9.5\nabcdefghijk,How to price,"Dec 6, 2026",1300,9.5\n';
  const video = await known(
    zip({ 'Chart data.csv': 'Date,Views\n2026-12-06,3\n', 'Table data.csv': studio }),
  );
  assert.equal(video.source, 'YouTube Studio');
  assert.equal(video.rows[0]!.url, 'https://www.youtube.com/watch?v=abcdefghijk');
  assert.equal(video.rows[0]!.date, '2026-12-06');
  await assert.rejects(
    readPosts(bytes('Content,Video title,Views\nabcdefghijk,A,3\n')),
    /publication dates/,
  );
  const meta = await known(
    bytes(
      'Post ID,Account username,Description,Publish time,Permalink,Post type,Date,Views,Reach,Likes,Shares,Follows,Comments,Saves\n' +
        '1,ada,Studio day,03/15/2026 14:30,https://www.instagram.com/reel/abc/,IG reel,Lifetime,700,500,40,2,1,3,9\n',
    ),
  );
  assert.deepEqual(meta.rows[0], {
    date: '2026-03-15',
    platform: 'instagram',
    title: 'Studio day',
    url: 'https://www.instagram.com/reel/abc/',
    format: 'reel',
    views: 700,
    likes: 40,
    comments: 3,
    shares: 2,
  });
});
test('unknown tables need matched columns, and unclear dates or numbers are refused', async () => {
  const letter = 'Betreff;Gesendet;Geöffnet\nOktober;13.10.2026;1.234\nNovember;02.11.2026;\n';
  const about = (await readPosts(bytes(letter))) as Unknown;
  assert.deepEqual(about.headers, ['Betreff', 'Gesendet', 'Geöffnet']);
  assert.equal(about.guess.title, 0);
  const columns = { title: 0, date: 1, views: 2 };
  assert.deepEqual((await readPosts(bytes(letter), { platform: 'newsletter', columns })).rows, [
    { date: '2026-10-13', platform: 'newsletter', title: 'Oktober', views: 1234 },
    { date: '2026-11-02', platform: 'newsletter', title: 'November' },
  ]);
  const map = (text: string) => readPosts(bytes(text), { platform: 'newsletter', columns });
  await assert.rejects(map('a,b,c\nOne,3/4/2026,1\n'), /two ways/);
  // Text that names a date or a version does not say how the file writes its dates.
  await assert.rejects(map('a,b,c\nWorkshop 13.3.2026,3/4/2026,1\n'), /two ways/);
  const release = await map('a,b,c\nRelease 1.2.10,3/14/2026 9:05 AM,1\nNext,3/4/2026,2\n');
  assert.deepEqual('rows' in release && release.rows.map((row) => row.date), [
    '2026-03-14',
    '2026-03-04',
  ]);
  await assert.rejects(map('a,b,c\nOne,2026-03-04,1.2K\n'), /Row 2: views/);
  await assert.rejects(map('a,b,c\nOne,4 March,1\n'), /day, month and year/);
  await assert.rejects(readPosts(bytes('nothing here')), /no posts/);
  const whole = sheet({ A: [['Post URL'], ['x']] });
  await assert.rejects(readPosts(whole.slice(0, whole.length - 30)), /could not be opened/);
  const bomb = unzip(zip({ 'a.csv': 'a'.repeat(25 * 1024 * 1024) }));
  await assert.rejects(bomb.read('a.csv'), /too large/);
});
test('an import updates the post a followed account already holds', () => {
  const db = new DatabaseSync(':memory:');
  contentSchema(db);
  const url = 'https://www.youtube.com/watch?v=abcdefghijk';
  db.prepare(
    'INSERT INTO content_items(workspace,id,platform,handle,url,title,format,topic,published,seen) VALUES(?,?,?,?,?,?,?,?,?,?)',
  ).run(
    'a',
    'f'.repeat(32),
    'youtube',
    'UC1',
    url,
    'Old',
    'short video',
    '',
    '2026-12-06',
    '2026-12-07',
  );
  const now = new Date('2026-12-21T12:00:00Z');
  const row = { date: '2026-12-06', platform: 'youtube', title: 'New', url, comments: 4 };
  assert.deepEqual(importPosts(db, 'a', [row], now), { added: 0, updated: 1 });
  const [item] = libraryItems(db, 'a', '2026-01-01');
  assert.equal(item!.format, 'short video');
  assert.equal(item!.counts.comments, 4);
  assert.throws(() => setTitle(db, 'a', item!.id, 'Mine'), /added yourself/);
  db.close();
});
test('an account followed later takes over the posts imported before it', async () => {
  const db = new DatabaseSync(':memory:');
  contentSchema(db);
  const now = new Date('2026-12-21T12:00:00Z');
  const url = 'https://example.org/one';
  importPosts(
    db,
    'a',
    [
      { date: '2026-12-06', platform: 'website', title: 'One', url, topic: 'pricing', views: 50 },
      {
        date: '2026-12-05',
        platform: 'website',
        title: 'Home',
        url: 'https://example.org',
        views: 9,
      },
      { date: '2026-12-06', platform: 'x', title: 'Elsewhere', url },
    ],
    now,
  );
  const typed = libraryItems(db, 'a', '').find((item) => item.title === 'One')!;
  db.prepare("INSERT INTO content_advice VALUES('a',?,'t','done','2026-12-20')").run(
    'follow:' + typed.id,
  );
  const entry = (id: string, link: string) =>
    `<item><title>${id}</title><guid>${id}</guid>${link}<pubDate>Sun, 06 Dec 2026 08:00:00 GMT</pubDate></item>`;
  // The last two have no link, so both get the address of the site.
  const feed =
    '<rss><channel>' +
    entry('First', '<link>' + url + '</link>') +
    entry('Second', '') +
    entry('Third', '') +
    '</channel></rss>';
  const account = followAccount(db, 'a', 'website', 'example.org', now);
  const check = () => checkAccount(db, 'a', account, now, async () => new Response(feed));
  assert.equal((await check()).added, 2);
  assert.equal((await check()).added, 0);
  const items = libraryItems(db, 'a', '');
  assert.equal(items.length, 5);
  const [post] = items.filter((item) => item.url === url && item.platform === 'website');
  assert.deepEqual(
    [post!.title, post!.handle, post!.topic, post!.counts],
    ['First', 'example.org', 'pricing', { views: 50 }],
  );
  assert.deepEqual(
    items.filter((item) => !item.handle).map((item) => item.title),
    ['Elsewhere', 'Home'],
  );
  const kept = db.prepare('SELECT count(*) AS n FROM content_readings WHERE item=?').get(post!.id);
  assert.equal(kept!.n, 1);
  assert.equal(db.prepare('SELECT key FROM content_advice').get()!.key, 'follow:' + post!.id);
  unfollowAccount(db, 'a', 'website', 'example.org', true);
  assert.equal(libraryItems(db, 'a', '').length, 2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM content_readings').get()!.n, 1);
  db.close();
});
test('large files are split below the request limits', () => {
  const rows = Array.from({ length: 450 }, (_, i) => ({
    date: '2026-12-01',
    platform: 'x',
    title: 'ü'.repeat(i < 200 ? 140 : 5),
  }));
  const parts = batches(rows);
  assert.equal(parts.flat().length, 450);
  for (const part of parts) {
    assert.ok(part.length <= 200);
    assert.ok(Buffer.byteLength(JSON.stringify(part)) <= 80100);
  }
});
test('the command imports a file with named columns', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'content-import-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'letters.csv'), 'Betreff,Gesendet,Offen\nOktober,2026-01-13,12\n');
  const run = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [
        '--import',
        resolve('node_modules/tsx/dist/loader.mjs'),
        resolve('src/cli.ts'),
        'content',
        'import',
        '--input',
        'letters.csv',
        ...args,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
  assert.match(run().stderr, /Its columns are: Betreff, Gesendet, Offen/);
  const saved = run(
    '--platform',
    'newsletter',
    '--columns',
    'title=Betreff,date=Gesendet,views=Offen',
  );
  assert.match(saved.stdout, /1 posts added/, saved.stderr);
});
