import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHandle, readPlatform } from '../src/content/platforms.js';
import { siteFetch, type SiteFetchSeam } from '../src/content/site-fetch.js';
import { feedLink, siteTransport, sitePosts } from '../src/content/site.js';
import type { Fetcher } from '../src/http.js';
import { gzipSync } from 'node:zlib';
import { authority, instance } from './tls-fixture.js';

const item = (body: string) => '<rss version="2.0"><channel>' + body + '</channel></rss>';
const pages =
  (known: Record<string, string | [number, string]>, seen: string[] = []): Fetcher =>
  async (url) => {
    seen.push(String(url));
    const page = known[String(url)];
    if (page === undefined) return new Response('', { status: 404 });
    return typeof page === 'string'
      ? new Response(page)
      : new Response(null, { status: page[0], headers: { location: page[1] } });
  };

test('a site address becomes one plain https address without private parts', () => {
  for (const [input, handle] of [
    ['Ada.Example.org', 'ada.example.org'],
    ['http://example.org/', 'example.org'],
    ['feed://example.org/rss', 'example.org/rss'],
    ['https://example.org/blog/?feed=rss2&utm_source=x#top', 'example.org/blog/?feed=rss2'],
    ['https://social.example.org/@ada', 'social.example.org/@ada'],
  ])
    assert.equal(parseHandle('website', input!), handle);
  for (const refused of [
    'localhost',
    'https://127.0.0.1/',
    'https://0x7f.1/',
    'https://2130706433/',
    'https://[::1]/',
    'https://example.org:8443/',
    'https://me:pw@example.org/',
    'ftp://example.org/',
    'example.org/a b',
  ])
    assert.throws(() => parseHandle('website', refused), /needs a/, refused);
  assert.throws(() => parseHandle('website', 'https://example.org/f?auth=abc'), /private feed/);
  assert.throws(() => parseHandle('website', 'https://www.linkedin.com/in/ada'), /LinkedIn/);
});

test('the announced feed is found, and the usual places only from a front page', async () => {
  const feed = item(
    '<item><title>One</title><link>https://example.org/1</link><pubDate>Wed, 01 Jul 2026 08:00:00 GMT</pubDate></item>',
  );
  const head =
    '<!doctype html><link rel="alternate" type="application/rss+xml" title="Comments Feed" href="/comments/feed/">' +
    "<link href='/feed.xml?a=1&amp;b=2' type='application/rss+xml' rel='alternate'>";
  assert.equal(feedLink(head, 'https://example.org/blog/'), 'https://example.org/feed.xml?a=1&b=2');
  assert.equal(
    feedLink(
      '<link rel="alternate" type="application/rss+xml" href="https://10.0.0.1/">',
      'https://example.org',
    ),
    undefined,
  );
  const announced = pages({
    'https://example.org/': [301, 'http://www.example.org/'],
    'https://www.example.org/': head,
    'https://example.org/feed.xml?a=1&b=2': feed,
  });
  assert.equal((await readPlatform('website', 'example.org', announced))[0]!.title, 'One');
  const seen: string[] = [];
  const usual = pages(
    { 'https://example.org/': '<html>', 'https://example.org/rss.xml': feed },
    seen,
  );
  assert.equal((await readPlatform('website', 'example.org', usual)).length, 1);
  assert.equal(seen.length, 3);
  const asked = pages({ 'https://example.org/?p=1': '<html>', 'https://example.org/feed': feed });
  assert.equal((await readPlatform('website', 'example.org?p=1', asked)).length, 1);
  const inner = pages({ 'https://example.org/about': '<html>' }, ((seen.length = 0), seen));
  await assert.rejects(readPlatform('website', 'example.org/about', inner), /found no feed/);
  assert.equal(seen.length, 1);
});

test('redirects stay on public https names and end', async () => {
  for (const place of [
    'https://127.0.0.1/',
    'https://localhost/',
    'https://a.example:22/',
    'file:///etc',
  ])
    await assert.rejects(
      siteTransport(pages({ 'https://example.org/': [302, place] }))('https://example.org'),
      /cannot read/,
    );
  const seen: string[] = [];
  await assert.rejects(
    siteTransport(pages({ 'https://example.org/': [302, '/'] }, seen))('https://example.org'),
    /in circles/,
  );
  assert.equal(seen.length, 10);
});

test('RSS, Atom and podcast entries keep their own identity, words and newest dates', () => {
  const rss = sitePosts(
    item(
      '<item><title><![CDATA[It&#8217;s <b>time</b>]]></title><link>http://example.org/a?utm_source=rss</link><guid>a-1</guid><category>Uncategorized</category><pubDate>Mon, 01 Jun 2026 08:00:00 +0000</pubDate></item>' +
        '<item><title>No date</title><link>https://example.org/b</link></item>' +
        '<item><description>&lt;p&gt;Just a note&lt;/p&gt;</description><guid>https://example.org/c</guid><pubDate>Wed, 03 Jun 2026 08:00:00 GMT</pubDate></item>' +
        '<item><title>Talk</title><guid>ep-1</guid><enclosure url="https://cdn.example.org/1.mp3" length="1" type="audio/mpeg"/><pubDate>Tue, 02 Jun 2026 08:00:00 GMT</pubDate></item>',
    ),
    'https://example.org/feed',
  );
  assert.deepEqual(
    rss.map(({ key, url, title, format, topic, published }) => [
      key,
      url,
      title,
      format,
      topic,
      published,
    ]),
    [
      [
        'https://example.org/c',
        'https://example.org/c',
        'Just a note',
        'article',
        '',
        '2026-06-03',
      ],
      ['ep-1', 'https://cdn.example.org/1.mp3', 'Talk', 'episode', '', '2026-06-02'],
      ['a-1', 'https://example.org/a', 'It’s time', 'article', '', '2026-06-01'],
    ],
  );
  const [atom] = sitePosts(
    '<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>tag:1</id><link rel="edit" href="/edit"/><link href="/post"/><title type="html">Hi</title><category term="Pricing"/><updated>2026-06-05T10:00:00Z</updated></entry></feed>',
    'https://example.org/atom.xml',
  );
  assert.deepEqual(
    [atom!.url, atom!.topic, atom!.published],
    ['https://example.org/post', 'pricing', '2026-06-05'],
  );
  const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toUTCString();
  const oldestFirst = Array.from(
    { length: 80 },
    (_, n) => `<item><title>${n}</title><guid>${n}</guid><pubDate>${day(n)}</pubDate></item>`,
  );
  const kept = sitePosts(item(oldestFirst.join('')), 'https://example.org/feed');
  assert.deepEqual([kept.length, kept[0]!.title, kept.at(-1)!.title], [50, '79', '30']);
});

test('an RSS 1.0 contents list is not an entry, and a tag may continue on the next line', () => {
  const entry = (n: number, gap = ' ') =>
    `<item${gap}rdf:about="https://example.org/${n}"><title>Post ${n}</title><link>https://example.org/${n}</link><dc:date>2026-07-0${n}</dc:date></item>`;
  const rdf = sitePosts(
    '<rdf:RDF><channel rdf:about="https://example.org/"><items><rdf:Seq><rdf:li resource="https://example.org/3"/></rdf:Seq></items></channel>' +
      entry(3) +
      entry(2, '\r\n  ') +
      entry(1, '\t') +
      '</rdf:RDF>',
    'https://example.org/index.rdf',
  );
  assert.deepEqual(
    rdf.map((post) => post.title),
    ['Post 3', 'Post 2', 'Post 1'],
  );
});

test('the connection goes only to checked public addresses, sends no identity and verifies the name', async (t) => {
  const ca = authority();
  const server = await instance(ca.issue({ names: ['example.org'] }), (request, response) => {
    if (request.url === '/zip')
      return void response.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('hello'));
    if (request.url === '/bomb')
      return void response
        .writeHead(200, { 'content-encoding': 'gzip' })
        .end(gzipSync(Buffer.alloc(40 * 1024 * 1024)));
    if (request.url === '/br')
      return void response.writeHead(200, { 'content-encoding': 'br' }).end('x');
    response.writeHead(200, { 'set-cookie': 'a=b' }).end('plain');
  });
  t.after(() => server.close());
  const answers =
    (addresses: string[]): SiteFetchSeam['resolve'] =>
    (_host, done) =>
      done(
        null,
        addresses.map((address) => ({ address, family: 4 })),
      );
  const seam = {
    resolve: answers(['127.0.0.1']),
    admitted: () => true,
    port: server.port,
    ca: ca.certificate,
  };
  const { admitted: _, ...real } = seam;
  const read = (url: string, options: unknown = seam) =>
    siteFetch(url, AbortSignal.timeout(5000), options as SiteFetchSeam);
  const plain = await read('https://example.org/');
  assert.equal(await plain.text(), 'plain');
  assert.equal(plain.headers.get('set-cookie'), null);
  assert.deepEqual(Object.keys(server.seen[0]!.headers).sort(), [
    'accept',
    'accept-encoding',
    'connection',
    'host',
    'user-agent',
  ]);
  assert.equal(await (await read('https://example.org/zip')).text(), 'hello');
  // Reading stops at the limit instead of unpacking everything.
  const { limitedBody } = await import('../src/content/site.js');
  const bomb = await limitedBody(await read('https://example.org/bomb'));
  assert.equal(bomb.complete, false);
  assert.ok(bomb.bytes.length <= 3 * 1024 * 1024);
  await assert.rejects(read('https://example.org/br'));
  await assert.rejects(read('https://other.example/'), /altname|does not match/i);
  const before = server.connections;
  for (const addresses of [
    ['127.0.0.1'],
    ['10.0.0.1'],
    ['100.64.0.6'],
    ['169.254.169.254'],
    ['192.168.1.1'],
    ['93.184.215.14', '10.0.0.1'],
    ['::1'],
    [],
  ])
    await assert.rejects(
      read('https://example.org/', { ...real, resolve: answers(addresses) }),
      /refused/,
    );
  for (const literal of [
    'https://127.0.0.1/',
    'https://[::1]/',
    'http://example.org/',
    'https://example.org:1/',
  ])
    await assert.rejects(read(literal), /refused/);
  assert.equal(server.connections, before);
});
