import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mentions } from '../src/mentions.js';
import { discussionSearch, discussionPosts } from '../src/collectors/discussions.js';
import { projectReport } from '../src/report.js';
import { parseConfig } from '../src/config.js';
import { SqliteDriver } from '../src/storage/sqlite.js';
import { Store } from '../src/storage/store.js';
import { HttpClient } from '../src/http.js';
import { fixture, now, window } from './helpers.js';

const did = 'did:plc:' + 'a'.repeat(24);
const actor = 'did:plc:' + 'b'.repeat(24);
const record = {
  $type: 'app.bsky.feed.post',
  text: 'private-body #example',
  createdAt: '2026-10-13T01:00:00+02:00',
  facets: [
    {
      features: [
        { $type: 'app.bsky.richtext.facet#mention', did },
        { $type: 'app.bsky.richtext.facet#tag', tag: 'Example' },
        {
          $type: 'app.bsky.richtext.facet#link',
          uri: 'https://github.com/example/project/issues/2?private-query',
        },
      ],
    },
  ],
};
const post = {
  uri: 'at://' + actor + '/app.bsky.feed.post/3example5',
  author: { did: actor, handle: 'private-profile' },
  record,
  likeCount: 10,
  replyCount: 0,
};
const story = {
  objectID: '42',
  _tags: ['story'],
  url: 'https://github.com/Example/Project/?private-query',
  title: 'private-title',
  author: 'private-name',
  created_at: '2026-10-12T10:00:00Z',
  num_comments: 8,
  points: 15,
};
const blue = { source: 'bluesky', resource: 'source', tag: 'example' };
const hn = { source: 'hacker-news', resource: 'source' };
async function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'discussion-'));
  const path = join(dir, 'private.db');
  const input = join(dir, 'posts.json');
  const shared = { resource: 'source', allowShared: true, effectiveFrom: window.from };
  const config = parseConfig({
    ...fixture('github'),
    projects: ['a', 'b'].map((id) => ({ id, label: id, resources: [shared] })),
  });
  const store = new Store(new SqliteDriver(path));
  t.after(() => {
    store.driver.close?.();
    rmSync(dir, { force: true, recursive: true });
  });
  await store.migrate();
  await store.register(config, now);
  return { path, input, config, store };
}

test('discovery requires source evidence and never matches free text, lookalikes or a different account', () => {
  const source = fixture('github').resources[0]!;
  const read = (query: Parameters<typeof discussionSearch>[1], data: unknown) =>
    discussionPosts(data, discussionSearch(source, query), now, 100).posts;
  const posts = [post, post, { ...post, record: { ...record, facets: [] }, uri: 'ignored' }];
  assert.equal(read(blue, { posts }).length, 1);
  assert.equal(read({ ...blue, tag: undefined, account: did }, { posts }).length, 1);
  assert.equal(read({ ...blue, tag: undefined, account: actor }, { posts }).length, 0);
  assert.equal(read({ ...blue, tag: undefined }, { posts }).length, 1);
  assert.equal(
    read(blue, { posts: [{ ...post, record: { ...record, facets: [], tags: ['example'] } }] })
      .length,
    1,
  );
  assert.equal(
    read(hn, {
      hits: [
        story,
        ...[
          'github.com.invalid/example/project',
          'github.com/example/project-x',
          'github.com/fork/project',
          'github.com@example.org/example/project',
          'example.org/?github.com/example/project',
        ].map((url) => ({ ...story, url: 'https://' + url, objectID: '99' })),
        { ...story, _tags: ['comment'], objectID: '88' },
      ],
    }).length,
    1,
  );
  for (const options of [
    { ...blue, tag: 'Example private' },
    { ...blue, account: did },
    { ...hn, tag: 'no' },
    { source: 'unknown' },
  ])
    assert.throws(() => discussionSearch(source, options));
  assert.throws(() => read(blue, { posts: [{ ...post, author: { did } }] }), /identifier/);
  assert.throws(() => read(blue, { posts: Array(101).fill(post) }), { code: 'ROW_LIMIT' });
});

test('preview, replay, refresh, attribution, restore and selective removal preserve the private timeline', async (t) => {
  const { path, input, config, store } = await setup(t);
  const saved = { ...blue, input };
  const early = {
    ...post,
    uri: post.uri + '1',
    record: { ...record, createdAt: '2026-10-11T00:00:00Z' },
  };
  writeFileSync(input, JSON.stringify({ posts: [post, post, early] }));
  const preview = await mentions(path, 'a', saved, now);
  assert.equal(preview.mode, 'preview');
  assert.equal(preview.posts.length, 1);
  assert.equal(preview.posts[0]?.date, window.from);
  assert.equal(preview.requests, 0);
  assert.deepEqual((await mentions(path, 'a', {}, now)).posts, []);
  const apply = { ...saved, apply: true };
  const selected = preview.posts[0]!.id;
  await assert.rejects(
    mentions(path, 'a', { ...apply, only: 'mention:a:' + '0'.repeat(64) }, now),
    { code: 'NOT_FOUND' },
  );
  const first = await mentions(path, 'a', { ...apply, only: selected }, now);
  const id = first.posts[0]!.id;
  assert.equal(first.posts[0]?.action, 'add');
  assert.equal((await mentions(path, 'a', apply, now)).posts[0]?.action, 'unchanged');
  const updated = await mentions(
    path,
    'a',
    { ...blue, fetch: true, apply: true },
    now,
    config,
    async (url, init) => {
      assert.equal(new URL(String(url)).searchParams.get('q'), '#example');
      assert.equal(init?.credentials, 'omit');
      assert.equal(init?.headers, undefined);
      assert.equal(init?.redirect, 'manual');
      return Response.json({ posts: [{ ...post, likeCount: 24 }] });
    },
  );
  assert.equal(updated.requests, 1);
  assert.equal(updated.posts[0]?.action, 'refresh');
  assert.match(updated.posts[0]!.title, /Replies 0 · Likes 24/);
  assert.equal((await mentions(path, 'a', apply, now)).posts[0]?.action, 'unchanged');
  const archive = await store.export();
  assert.equal(archive.annotations.length, 1);
  assert.equal(archive.runs.length, 0);
  assert.doesNotMatch(JSON.stringify(archive), /private-body|private-profile|private-query/);
  const restored = new Store(new SqliteDriver(':memory:'));
  t.after(() => restored.driver.close?.());
  await restored.migrate();
  await restored.import(archive);
  const report = await projectReport(config, restored, 'a', window, now);
  assert.equal(report.annotations[0]?.url, 'https://bsky.app/profile/' + actor + '/post/3example5');
  assert.equal((await projectReport(config, restored, 'b', window, now)).annotations.length, 0);
  assert.equal((await mentions(path, 'b', {}, now)).posts.length, 0);
  await assert.rejects(mentions(path, 'b', { forget: id, apply: true }, now));
  await mentions(path, 'a', { forget: id }, now);
  assert.equal((await mentions(path, 'a', {}, now)).posts.length, 1);
  await mentions(path, 'a', { forget: id, apply: true }, now);
  assert.equal((await mentions(path, 'a', {}, now)).posts.length, 0);
});

test('anonymous story requests stay bounded, fail closed on partial data and never replace a good result on failure', async (t) => {
  const { path, config, store } = await setup(t);
  const run = (response: Response) =>
    mentions(path, 'a', { ...hn, fetch: true, apply: true }, now, config, async (url) => {
      const u = new URL(String(url));
      assert.equal(u.origin, 'https://hn.algolia.com');
      assert.equal(u.searchParams.get('restrictSearchableAttributes'), 'url');
      return response;
    });
  const added = await run(Response.json({ hits: [story] }));
  assert.equal(added.posts[0]?.url, 'https://news.ycombinator.com/item?id=42');
  assert.doesNotMatch(JSON.stringify(added), /private-/);
  await assert.rejects(
    run(
      Response.json({
        hits: [
          { ...story, points: 22 },
          { ...story, objectID: 'invalid' },
        ],
      }),
    ),
  );
  await assert.rejects(run(Response.redirect('https://example.invalid')), { code: 'REDIRECT' });
  await assert.rejects(run(new Response('private-body', { status: 429 })), { code: 'RATE_LIMIT' });
  await assert.rejects(run(new Response('x'.repeat(2 * 1024 * 1024 + 1))), { code: 'ROW_LIMIT' });
  await run(Response.json({ hits: [] }));
  assert.match((await store.annotations(['source'], window))[0]!.title, /Points 15/);
  const client = new HttpClient(async () => {
    assert.fail('unexpected request');
  });
  const approved = discussionSearch(config.resources[0]!, hn).url;
  for (const url of [
    approved + '&query=extra',
    approved.replace('search_by_date', 'other'),
    approved + '&key=private',
    approved.replace('hitsPerPage=50', 'hitsPerPage=10000'),
  ])
    await assert.rejects(client.json(url), { code: 'CONFIG' });
  await assert.rejects(client.json(approved, { headers: { 'X-Test': 'fixture' } }), {
    code: 'CONFIG',
  });
  assert.equal(client.requests, 0);
});
