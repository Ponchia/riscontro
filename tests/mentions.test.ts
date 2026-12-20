import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stackRead } from '../src/stack-quota.js';
import { mentions, formatMentions } from '../src/mentions.js';
import { discussionChange } from '../src/discussion-changes.js';
import { watchMentions } from '../src/mentions-watch.js';
import { readOwnerReview, markdownReview } from '../src/review.js';
import { discussionSearch, discussionPosts } from '../src/collectors/discussions.js';
import { projectReport } from '../src/report.js';
import { projectBrief, markdownBrief } from '../src/brief.js';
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
async function setup(t: TestContext, demo = false) {
  const dir = mkdtempSync(join(tmpdir(), 'discussion-'));
  const path = join(dir, 'private.db');
  const input = join(dir, 'posts.json');
  const shared = { resource: 'source', allowShared: true, effectiveFrom: window.from };
  const config = parseConfig({
    ...fixture('github'),
    demo,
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

test('a shared report snapshot preserves mixed timeline order and keeps project discussions separate', async (t) => {
  const { config, store } = await setup(t);
  const ids = ['a', 'ab', 'b'];
  for (const [i, id] of [
    'release',
    'mention:a:1',
    'mention:b:1',
    'mention:ab:1',
    'mention:a:2',
    'other',
    'mention:incomplete',
    'mention:b:2',
  ].entries()) {
    await store.addAnnotation({
      id,
      resourceId: 'source',
      date: i % 2 ? window.from : window.to,
      kind: id === 'release' ? 'release' : 'note',
      title: id,
    });
  }
  const all = await store.annotations(['source'], window);
  const snapshot = await store.reportingSnapshot(config, window, { required: true });
  try {
    await store.addAnnotation({
      id: 'later',
      resourceId: 'source',
      date: window.to,
      kind: 'note',
      title: 'New observation',
    });
    for (const project of [...ids, 'unknown', 'a', 'b']) {
      const expected = all.filter(
        (a) => !a.id.startsWith('mention:') || a.id.startsWith('mention:' + project + ':'),
      );
      const found = await snapshot.annotations(['source'], window, project);
      assert.deepEqual(found, expected);
      found[0]!.title = 'Modified by caller';
    }
    assert.deepEqual(await snapshot.annotations(['source'], window), all);
    assert.ok((await store.annotations(['source'], window, 'a')).some((a) => a.id === 'later'));
  } finally {
    snapshot.driver.close?.();
  }
  await assert.rejects(
    snapshot.annotations(['source'], window, 'b'),
    /outside this report snapshot/,
  );
});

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
  assert.deepEqual(updated.posts[0]?.change, {
    baseline: 'Saved file',
    counters: [{ name: 'Likes', from: 10, to: 24, delta: 14 }],
  });
  assert.match(formatMentions(updated), /Likes 10 → 24 \(\+14\)/);
  assert.equal((await mentions(path, 'a', {}, now)).posts[0]?.change, undefined);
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

test('demos allow offline watchlist planning but refuse dispatch, and disabled resources cannot be planned', async (t) => {
  const { path, config, store } = await setup(t, true);
  const policy = { maxRequests: 1, searches: [{ project: 'a', ...hn }] };
  let calls = 0;
  const run = (fetch = false) =>
    watchMentions(path, policy, { fetch }, now, undefined, async () => {
      calls++;
      return Response.json({ hits: [] });
    });
  assert.equal((await run()).plannedRequests, 1);
  await assert.rejects(run(true), { code: 'CONFIG' });
  await store.register(
    { ...config, resources: config.resources.map((r) => ({ ...r, enabled: false })) },
    now,
  );
  await assert.rejects(run(), { code: 'CONFIG' });
  assert.equal(calls, 0);
});

test('watchlist plans unique requests before dispatch, shares one response and keeps public post details out of reviews', async (t) => {
  const { path, config, store } = await setup(t);
  const a = { project: 'a', ...blue },
    b = { project: 'b', ...blue };
  const policy = { maxRequests: 2, searches: [a, { project: 'a', ...hn }, b] };
  let called = 0;
  const fetcher = async (url: RequestInfo | URL) => {
    called++;
    return Response.json(
      String(url).includes('bsky.app') ? { posts: [post, post] } : { hits: [story] },
    );
  };
  const apply = { fetch: true, apply: true };
  const run = (input: unknown) => watchMentions(path, input, apply, now, config, fetcher);
  for (const bad of [
    { ...policy, maxRequests: 1 },
    { ...policy, maxRequests: 21 },
    { ...policy, extra: true },
    { ...policy, searches: [a, a] },
    { ...policy, searches: [a, { ...b, project: 'missing' }] },
    { ...policy, searches: [a, { ...b, tag: 'input with spaces' }] },
    { ...policy, searches: [a, { ...b, input: 'private.json' }] },
  ])
    await assert.rejects(run(bad));
  await assert.rejects(watchMentions(path, policy, { apply: true }, now, config, fetcher));
  const plan = await watchMentions(path, policy, {}, now, config, fetcher);
  assert.equal(plan.plannedRequests, 2);
  assert.equal(plan.requests, 0);
  assert.equal(called, 0);
  const preview = await watchMentions(path, policy, { fetch: true }, now, config, fetcher);
  assert.equal(preview.requests, 2);
  assert.equal(called, 2);
  assert.equal((await store.annotations(['source'], window)).length, 0);
  const result = await run(policy);
  assert.equal(called, 4);
  assert.equal(result.requests, 2);
  assert.deepEqual(
    result.outcomes.map((row) => [row.index, 'published' in row ? row.published : null]),
    [
      [0, 2],
      [2, 1],
    ],
  );
  assert.doesNotMatch(JSON.stringify(result), /did:|example|https:|mention:|private-/);
  const again = await run(policy);
  assert.ok(again.outcomes.every((row) => 'published' in row && row.published === 0));
  const changed = async (url: RequestInfo | URL) =>
    Response.json(
      String(url).includes('bsky.app')
        ? { posts: [{ ...post, replyCount: 3, likeCount: 8 }] }
        : { hits: [{ ...story, num_comments: 9, points: 19 }] },
    );
  for (const [applying, expected] of [
    [false, [2, 1]],
    [true, [2, 1]],
    [true, [0, 0]],
  ] as const) {
    const revision = await watchMentions(
      path,
      policy,
      { fetch: true, apply: applying },
      now,
      config,
      changed,
    );
    assert.equal(revision.requests, 2);
    assert.deepEqual(
      revision.outcomes.map((row) => 'activity' in row && row.activity),
      expected.map((count) => ({ changed: count, moreResponses: count, firstAnswers: 0 })),
    );
    assert.doesNotMatch(
      JSON.stringify(revision),
      /did:|example|https:|mention:|private-|Likes|Replies/,
    );
  }
  const review = await readOwnerReview(config, store, window, now);
  assert.deepEqual(review.projects[0]?.discussions, {
    tracked: 2,
    activeDates: 1,
    latest: window.from,
    releaseInPeriod: false,
  });
  assert.equal(review.projects[1]?.discussions?.tracked, 1);
  for (const compact of [false, true]) {
    const summary = markdownReview(review, compact);
    assert.match(summary, /Public discussions.*Tracked 2.*Active dates 1/);
    assert.doesNotMatch(
      summary,
      /did:plc|private-body|bsky\.app|mention:|news\.ycombinator|#example/i,
    );
  }
  assert.equal(
    (await readOwnerReview(config, store, { from: window.to, to: window.to }, now)).projects[0]
      ?.discussions,
    undefined,
  );
});

test('one denied provider pauses its remaining searches and withholds only dependent projects', async (t) => {
  const { path, config } = await setup(t);
  const list = {
    maxRequests: 3,
    searches: [
      { project: 'a', ...hn },
      { project: 'a', ...blue },
      { project: 'a', ...blue, tag: 'other' },
      { project: 'b', ...hn },
    ],
  };
  const result = await watchMentions(
    path,
    list,
    { apply: true, fetch: true },
    now,
    config,
    async (url) => {
      if (String(url).includes('bsky.app'))
        return new Response('private-response', { status: 429 });
      return Response.json({ hits: [story] });
    },
  );
  assert.equal(result.requests, 2);
  assert.deepEqual(result.outcomes[0], {
    index: 0,
    status: 'failed',
    failedSearch: 1,
    code: 'RATE_LIMIT',
  });
  assert.equal(result.outcomes[1]?.status, 'applied');
  assert.equal((await mentions(path, 'a', {}, now)).posts.length, 0);
  assert.equal((await mentions(path, 'b', {}, now)).posts.length, 1);
});

const dev = {
  type_of: 'article',
  slug: 'example-intro',
  url: 'https://dev.to/demo/example-intro',
  tag_list: ['example'],
  title: 'private caption',
  comments_count: 5,
  public_reactions_count: 6,
  published_at: '2026-10-12T10:00:00Z',
};
const question = {
  question_id: 123,
  link: 'https://stackoverflow.com/questions/123/private-title',
  tags: ['example'],
  creation_date: Date.parse(window.from + 'T14:00:00Z') / 1000,
  view_count: 16,
  is_answered: false,
  answer_count: 0,
  owner: { display_name: 'private name' },
};
const developer = { source: 'devto', resource: 'source', tag: 'example' };
const stack = { source: 'stack-overflow', resource: 'source', tag: 'example' };

test('developer discussions use explicit tags, supported links and trustworthy zero-answer evidence', async (t) => {
  const { path, config, input, store } = await setup(t);
  const analyze = (query: typeof developer, raw: unknown) =>
    discussionPosts(raw, discussionSearch(config.resources[0]!, query), now, 100);
  assert.throws(() => analyze({ ...developer, tag: 'a/b' }, []));
  assert.throws(() => analyze({ ...stack, tag: 'other;tag' }, { items: [] }));
  assert.throws(() =>
    analyze(developer, [{ ...dev, url: 'https://dev.to.invalid/demo/example-intro' }]),
  );
  assert.throws(() => analyze(developer, [{ ...dev, slug: 'another' }]));
  assert.equal(analyze(developer, [{ ...dev, tag_list: ['examples'] }]).posts.length, 0);
  assert.equal(analyze(stack, { items: [{ ...question, tags: ['examples'] }] }).posts.length, 0);
  for (const delta of [
    { question_id: 12 },
    { answer_count: undefined },
    { answer_count: -1 },
    { is_answered: true },
    { creation_date: 9999999999 },
    { link: 'https://stackoverflow.com.invalid/questions/123' },
  ])
    assert.throws(() => analyze(stack, { items: [{ ...question, ...delta }] }));
  const variant = (id: number, delta: Record<string, unknown>) => ({
    ...question,
    question_id: id,
    link: 'https://stackoverflow.com/questions/' + id,
    ...delta,
  });
  writeFileSync(
    input,
    JSON.stringify({
      items: [
        question,
        variant(124, { closed_date: 1 }),
        variant(125, { answer_count: 1 }),
        variant(126, { locked_date: 1 }),
      ],
    }),
  );
  assert.equal((await mentions(path, 'a', { ...stack, input, apply: true }, now)).requests, 0);
  let report = await projectReport(config, store, 'a', window, now);
  assert.equal(report.discussions?.unanswered, 1);
  assert.deepEqual(
    report.annotations.filter((a) => a.needsAnswer).map((a) => a.url),
    ['https://stackoverflow.com/questions/123'],
  );
  assert.match(
    markdownReview(await readOwnerReview(config, store, window, now), true),
    /Questions with no answers at last check.*1/,
  );
  const live = { fetch: true, apply: true, 'quota-root': dirname(path), changes: true };
  const list = {
    maxRequests: 2,
    searches: [
      { ...developer, project: 'a' },
      { ...stack, project: 'a' },
    ],
  };
  const fetcher = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.redirect, 'manual');
    assert.equal(new Headers(init?.headers).get('authorization'), null);
    if (u.hostname === 'dev.to') {
      assert.equal(u.pathname, '/api/articles');
      assert.equal(u.searchParams.get('tag'), 'example');
      return Response.json([dev]);
    }
    assert.equal(
      u.href,
      'https://api.stackexchange.com/2.3/questions?site=stackoverflow&tagged=example&order=desc&sort=activity&pagesize=50',
    );
    return Response.json({ items: [{ ...question, answer_count: 2, is_answered: true }] });
  };
  await assert.rejects(
    watchMentions(path, list, { fetch: true }, now, config, async () =>
      assert.fail('preflight should block'),
    ),
    { code: 'CONFIG' },
  );
  const result = await watchMentions(path, list, live, now, config, fetcher);
  assert.equal(result.requests, 2);
  assert.equal(result.outcomes[0]?.status, 'applied');
  const applied = result.outcomes[0]!;
  assert.ok('changes' in applied && applied.changes);
  assert.equal(applied.changes.items[0]?.reason, 'first-answer');
  assert.equal(applied.changes.items[0]?.url, 'https://stackoverflow.com/questions/123');
  assert.deepEqual('activity' in applied && applied.activity, {
    changed: 1,
    moreResponses: 1,
    firstAnswers: 1,
  });
  report = await projectReport(config, store, 'a', window, now);
  assert.equal(report.discussions?.unanswered, undefined);
  assert.ok(report.annotations.some((a) => a.title.includes('Answers 2')));
  assert.ok(report.annotations.some((a) => a.title.includes('Reactions 6')));
  assert.doesNotMatch(JSON.stringify(report.annotations), /private/);
  const denied = await watchMentions(path, list, live, now, config, fetcher);
  assert.equal(denied.requests, 1);
  assert.equal(denied.outcomes[0]?.status, 'failed');
});

test('only compare shared counters and distinguish a restricted question from a reply', () => {
  const before = ' · Checked 2026-10-12',
    after = ' · Checked 2026-10-13';
  const label = 'DEV · #example · ';
  const earlier = label + 'Comments 3 · Reactions 42' + before;
  assert.equal(discussionChange(earlier, label + 'Comments 3' + after), undefined);
  assert.equal(discussionChange(earlier, label + 'Comments 3 · Reactions 42' + after), undefined);
  assert.deepEqual(discussionChange(earlier, label + 'Comments 1' + after)?.counters, [
    { name: 'Comments', from: 3, to: 1, delta: -2 },
  ]);
  assert.equal(discussionChange(label + 'Comments 4' + after, earlier), undefined);
  assert.equal(discussionChange(earlier, label + 'Comments 4 · Comments 7' + after), undefined);
  assert.equal(
    discussionChange(earlier, 'Hacker News · project link · Comments 4' + after),
    undefined,
  );
  const question = 'Stack Overflow · #example · ';
  assert.deepEqual(
    discussionChange(question + 'No answers' + before, question + 'Closed or restricted' + after),
    {
      baseline: 'Checked 2026-10-12',
      counters: [],
      status: { from: 'unanswered', to: 'restricted' },
    },
  );
});

test('Stack Overflow duplicate, concurrent and provider waits survive reopening without holding a project database lock', async (t) => {
  const { path } = await setup(t);
  let timestamp = now.getTime();
  const root = dirname(path);
  const read = (id: string, data: unknown = { items: [] }) =>
    stackRead(
      root,
      id,
      async () => data,
      () => timestamp,
    );
  const wait = async (id: string) =>
    assert.rejects(
      stackRead(
        root,
        id,
        async () => assert.fail('must not dispatch'),
        () => timestamp,
      ),
      { code: 'RATE_LIMIT' },
    );
  await stackRead(
    root,
    'a',
    async () => {
      await assert.rejects(read('b'), { code: 'CONFLICT' });
      return { items: [] };
    },
    () => timestamp,
  );
  await wait('a');
  await read('b', { items: [], backoff: 120 });
  timestamp += 119999;
  await wait('a');
  timestamp += 1;
  await read('a', { items: [], quota_remaining: 0 });
  await wait('c');
  timestamp += 86400000;
  await read('c');
});

test('Mastodon matches local public originals by tag and canonical post, refreshes counters and shares one anonymous request', async (t) => {
  const { config, path, input, store } = await setup(t);
  const selector = { source: 'mastodon', tag: 'Example', resource: 'source' };
  const id = '123456789012345678';
  const status = {
    id,
    visibility: 'public',
    reblog: null,
    url: 'https://mastodon.social/@ExampleDev/' + id,
    created_at: '2026-10-13T00:30:00+02:00',
    account: { username: 'ExampleDev', acct: 'ExampleDev', note: 'private-profile' },
    tags: [{ name: 'examPLE' }],
    content: 'private-body',
    replies_count: 2,
    favourites_count: 3,
    reblogs_count: 1,
  };
  writeFileSync(
    input,
    JSON.stringify([
      status,
      status,
      ...['private', 'unlisted', 'direct'].map((visibility) => ({
        ...status,
        visibility,
        id: '2',
      })),
      { ...status, id: '3', reblog: status },
      { ...status, id: '4', account: { ...status.account, acct: 'ExampleDev@elsewhere.invalid' } },
      { ...status, id: '5', tags: [{ name: 'examples' }] },
    ]),
  );
  const saved = await mentions(path, 'a', { ...selector, input, apply: true }, now);
  assert.equal(saved.requests, 0);
  assert.equal(saved.posts.length, 1);
  assert.equal(saved.posts[0]?.url, status.url);
  assert.equal(saved.posts[0]?.date, window.from);
  assert.match(saved.posts[0]!.title, /Mastodon · #example · Replies 2 · Favourites 3 · Boosts 1/);
  assert.doesNotMatch(JSON.stringify(await store.export()), /private-(body|profile)/);
  const endpoint = 'https://mastodon.social/api/v1/timelines/tag/example?local=true&limit=40';
  const policy = {
    maxRequests: 1,
    searches: [
      { ...selector, project: 'a' },
      { ...selector, tag: 'example', project: 'b' },
    ],
  };
  const result = await watchMentions(
    path,
    policy,
    { fetch: true, apply: true },
    now,
    config,
    async (url, init) => {
      assert.equal(String(url), endpoint);
      assert.equal(init?.credentials, 'omit');
      assert.equal(init?.redirect, 'manual');
      assert.equal(init?.referrerPolicy, 'no-referrer');
      assert.equal(init?.method, 'GET');
      assert.equal(init?.headers, undefined);
      return Response.json([{ ...status, replies_count: 4 }]);
    },
  );
  assert.equal(result.requests, 1);
  assert.deepEqual(
    result.outcomes.map((o) => 'activity' in o && o.activity?.moreResponses),
    [1, 0],
  );
  assert.doesNotMatch(JSON.stringify(result), /ExampleDev|mastodon.social|private-/);
  const resource = config.resources[0]!;
  for (const tag of [undefined, '#example', 'bad/tag', '1example', 'a'.repeat(49)])
    assert.throws(() => discussionSearch(resource, { ...selector, tag }));
  assert.throws(() => discussionSearch(resource, { ...selector, account: did }));
  for (const change of [
    { id: 123 },
    { url: status.url + '?x' },
    { url: status.url.replace('.social', '.social.invalid') },
    { reblogs_count: -1 },
  ])
    await assert.rejects(
      mentions(path, 'a', { ...selector, fetch: true, apply: true }, now, config, async () =>
        Response.json([
          { ...status, replies_count: 9 },
          { ...status, ...change },
        ]),
      ),
    );
  assert.match((await mentions(path, 'a', {}, now)).posts[0]!.title, /Replies 4/);
  const client = new HttpClient(async () => assert.fail('unexpected request'));
  for (const url of [
    endpoint.replace('local=true', 'local=false'),
    endpoint.replace('limit=40', 'limit=41'),
    endpoint + '&max_id=1',
    endpoint.replace('/tag/example', '/home'),
    endpoint.replace('.social', '.social.invalid'),
  ])
    await assert.rejects(client.json(url), { code: 'CONFIG' });
  await assert.rejects(client.json(endpoint, { headers: { 'X-Test': 'fixture' } }), {
    code: 'CONFIG',
  });
  assert.equal(client.requests, 0);
});

test('reviewed public LinkedIn posts use stable links and separate promotion from mentions', async (t) => {
  const { path, input, store, config } = await setup(t);
  const options = { resource: 'source', source: 'linkedin', input };
  const item = {
    url: 'https://www.linkedin.com/posts/private-author_private-slug-activity-7123456789123456789-abc?tracking=private-data',
    date: window.from,
    kind: 'promotion',
    visibility: 'PUBLIC',
    comments: 3,
    reactions: 4,
  };
  const url = 'https://www.linkedin.com/feed/update/urn:li:activity:7123456789123456789/';
  const save = (data: unknown) => writeFileSync(input, JSON.stringify(data));
  save([item, { ...item, url }]);
  const preview = await mentions(path, 'a', options, now);
  assert.equal(preview.scanned, 2);
  assert.equal(preview.requests, 0);
  assert.equal(preview.posts.length, 1);
  assert.equal(preview.posts[0]?.url, url);
  assert.equal((await store.annotations(['source'], window)).length, 0);
  const apply = { ...options, apply: true };
  const imported = await mentions(path, 'a', { ...apply, only: preview.posts[0]!.id }, now);
  assert.match(imported.posts[0]!.title, /LinkedIn · Promotion · Comments 3 · Reactions 4/);
  assert.equal((await mentions(path, 'a', apply, now)).posts[0]?.action, 'unchanged');
  assert.equal((await mentions(path, 'b', {}, now)).posts.length, 0);
  const brief = projectBrief(await projectReport(config, store, 'a', window, now));
  assert.equal(brief.discussions?.linkedinPageOrPromotion, 1);
  assert.match(markdownBrief(brief), /LinkedIn Page posts or promotions · 1/);
  assert.doesNotMatch(JSON.stringify(brief), /linkedin\.com|Reactions 4/);
  assert.doesNotMatch(JSON.stringify(await store.export()), /private-(author|slug|data)/);
  for (const bad of [
    { url: url.replace('.com/', '.com.invalid/') },
    { url: url + 'extra' },
    { visibility: 'CONNECTIONS' },
    { kind: 'other' },
    { date: '2099-01-01' },
    { comments: -1 },
    { date: window.to },
  ]) {
    save([item, { ...item, ...bad }]);
    await assert.rejects(mentions(path, 'a', apply, now));
  }
  save(Array(101).fill(item));
  await assert.rejects(mentions(path, 'a', apply, now), { code: 'ROW_LIMIT' });
  assert.equal((await store.annotations(['source'], window)).length, 1);
  let requests = 0;
  const fetcher = async () => {
    requests++;
    return Response.json([]);
  };
  await assert.rejects(
    mentions(
      path,
      'a',
      { source: 'linkedin', resource: 'source', fetch: true },
      now,
      config,
      fetcher,
    ),
    { code: 'CONFIG' },
  );
  await assert.rejects(
    watchMentions(
      path,
      { maxRequests: 1, searches: [{ project: 'a', source: 'linkedin', resource: 'source' }] },
      { fetch: true },
      now,
      config,
      fetcher,
    ),
  );
  assert.equal(requests, 0);
});

test('saved LinkedIn API records match structured mentions and hashtags and use publication dates', async (t) => {
  const { path, input, store } = await setup(t);
  const account = 'urn:li:organization:1234';
  const base = { source: 'linkedin', resource: 'source', input };
  const match = { ...base, account };
  const post = {
    author: 'urn:li:person:private-author',
    id: 'urn:li:share:100',
    publishedAt: Date.parse(window.from + 'T14:00:00Z'),
    lastModifiedAt: Date.parse(window.to + 'T14:00:00Z'),
    lifecycleState: 'PUBLISHED',
    visibility: 'PUBLIC',
    commentary: 'private-body @[Name](urn:li:organization:1234)\n{hashtag|\\#|ExampleLib}',
  };
  const save = (data: unknown) => writeFileSync(input, JSON.stringify(data));
  save({
    elements: [
      post,
      { ...post, author: account, id: 'urn:li:ugcPost:101', commentary: '' },
      { ...post, id: 'urn:li:share:102', commentary: 'Name #ExampleLib' },
      { ...post, id: 'urn:li:share:103', commentary: '@[Name](urn:li:organization:12345)' },
      { ...post, id: 'urn:li:share:104', commentary: '\\@[Name](urn:li:organization:1234)' },
      { ...post, id: 'urn:li:share:105', visibility: 'CONNECTIONS' },
      { ...post, id: 'urn:li:share:106', lifecycleState: 'DRAFT' },
    ],
  });
  const result = await mentions(path, 'a', { ...match, apply: true }, now);
  assert.deepEqual(
    result.posts.map((p) => p.title),
    ['LinkedIn · Organization mention · Saved file', 'LinkedIn · Page post · Saved file'],
  );
  assert.ok(result.posts.every((p) => p.date === window.from));
  assert.equal((await mentions(path, 'a', { ...base, tag: 'examplelib' }, now)).posts.length, 1);
  assert.doesNotMatch(
    JSON.stringify(await store.export()),
    /private-author|private-body|urn:li:organization/,
  );
  save({ results: { [post.id]: post } });
  assert.equal((await mentions(path, 'a', match, now)).posts.length, 1);
  for (const invalid of [
    { ...post, id: 'urn:li:comment:1' },
    { ...post, publishedAt: 1742345678 },
    { results: { other: post } },
  ]) {
    save(invalid);
    await assert.rejects(mentions(path, 'a', match, now));
  }
  save(post);
  await assert.rejects(mentions(path, 'a', { ...match, tag: 'Example' }, now));
  await assert.rejects(mentions(path, 'a', { ...base, account: 'urn:li:person:1234' }, now));
});

test('watchlist follow-up identifies changing threads and ignores one project without extra fetches or deletion', async (t) => {
  const { path, config } = await setup(t);
  const watch = { maxRequests: 1, searches: ['a', 'b'].map((project) => ({ project, ...blue })) };
  const preview = { changes: true, fetch: true };
  const apply = { ...preview, apply: true };
  let calls = 0;
  let replies = 0;
  const fetcher = async () => {
    calls++;
    return Response.json({ posts: [{ ...post, replyCount: replies }] });
  };
  const id = 'mention:a:' + 'a'.repeat(64);
  for (const ignore of [[id, id], ['bad'], [id.replace(':a:', ':c:')], Array(501).fill(id)])
    await assert.rejects(watchMentions(path, { ...watch, ignore }, apply, now, config, fetcher));
  await assert.rejects(watchMentions(path, watch, { changes: true }, now, config, fetcher));
  assert.equal(calls, 0);
  const initial = await watchMentions(path, watch, preview, now, config, fetcher);
  const a = initial.outcomes[0]!;
  assert.ok('changes' in a && a.changes);
  const first = a.changes.items[0]!;
  assert.equal(first.reason, 'new');
  assert.match(first.id, /^mention:a:/);
  assert.match(first.url!, /^https:\/\/bsky\.app\//);
  assert.doesNotMatch(
    JSON.stringify(initial),
    /private-body|private-profile|private-query|#example/,
  );
  const muted = { ...watch, ignore: [first.id] };
  const plan = await watchMentions(path, muted, {}, now, config, fetcher);
  assert.equal(plan.ignoreRules, 1);
  assert.doesNotMatch(JSON.stringify(plan), /mention:|https:/);
  assert.equal(calls, 1);
  const saved = await watchMentions(path, muted, apply, now, config, fetcher);
  assert.deepEqual(
    saved.outcomes.map((o) => 'ignored' in o && [o.matches, o.ignored, o.published]),
    [
      [1, 1, 0],
      [1, 0, 1],
    ],
  );
  assert.equal((await mentions(path, 'a', {}, now)).posts.length, 0);
  await watchMentions(path, watch, { fetch: true, apply: true }, now, config, fetcher);
  replies = 3;
  const changed = await watchMentions(path, muted, apply, now, config, fetcher);
  const b = changed.outcomes[1]!;
  assert.ok('changes' in b && b.changes);
  assert.equal(b.changes.items[0]?.reason, 'more-responses');
  assert.equal(b.changes.items[0]?.change?.counters[0]?.delta, 3);
  assert.match((await mentions(path, 'a', {}, now)).posts[0]!.title, /Replies 0/);
  assert.match((await mentions(path, 'b', {}, now)).posts[0]!.title, /Replies 3/);
  const replay = await watchMentions(path, muted, apply, now, config, fetcher);
  assert.ok(replay.outcomes.every((o) => 'changes' in o && o.changes?.items.length === 0));
  const summary = await watchMentions(path, watch, { fetch: true }, now, config, fetcher);
  assert.doesNotMatch(JSON.stringify(summary), /mention:|https:|did:|Replies|changes/);
  assert.equal(calls, 6);
});

test('watchlist detail caps output while surfacing a late reply ahead of new posts', async (t) => {
  const { path, config } = await setup(t);
  const input = { maxRequests: 1, searches: [{ project: 'a', ...hn }] };
  const get = (hits: unknown[]) =>
    watchMentions(path, input, { fetch: true, apply: true, changes: true }, now, config, async () =>
      Response.json({ hits }),
    );
  await get([story]);
  const additions = Array.from({ length: 25 }, (_, i) => ({ ...story, objectID: String(i + 100) }));
  const result = await get([...additions, { ...story, num_comments: 9 }]);
  const outcome = result.outcomes[0]!;
  assert.ok('changes' in outcome && outcome.changes);
  assert.equal(outcome.published, 26);
  assert.equal(outcome.changes.items.length, 10);
  assert.equal(outcome.changes.omitted, 16);
  assert.equal(outcome.changes.items[0]?.reason, 'more-responses');
  assert.equal(outcome.changes.items[0]?.url, 'https://news.ycombinator.com/item?id=42');
  assert.equal(outcome.changes.items[1]?.reason, 'new');
  assert.equal((await mentions(path, 'a', {}, now)).posts.length, 26);
});

test('dated LinkedIn rechecks are selective, chronological and preserve known counts and publication dates', async (t) => {
  const { path, input } = await setup(t);
  const post = {
    url: 'https://www.linkedin.com/feed/update/urn:li:activity:123/',
    date: window.from,
    visibility: 'PUBLIC',
    kind: 'promotion',
    comments: 2,
    reactions: 4,
  };
  const save = (...items: unknown[]) => writeFileSync(input, JSON.stringify(items));
  const options = { resource: 'source', source: 'linkedin', input };
  save(post);
  const original = await mentions(path, 'a', { ...options, apply: true }, now);
  const id = original.posts[0]!.id;
  const updated = { ...post, comments: 5, reactions: 3 };
  save(updated);
  assert.equal(
    (await mentions(path, 'a', { ...options, apply: true }, now)).posts[0]?.action,
    'unchanged',
  );
  const review = { ...options, 'observed-on': window.to };
  const preview = await mentions(path, 'a', review, now);
  assert.equal(preview.requests, 0);
  assert.deepEqual(preview.posts[0]?.change, {
    baseline: 'Saved file',
    counters: [
      { name: 'Comments', from: 2, to: 5, delta: 3 },
      { name: 'Reactions', from: 4, to: 3, delta: -1 },
    ],
  });
  assert.match(formatMentions(preview), /Comments 2 → 5 \(\+3\)/);
  assert.equal((await mentions(path, 'a', {}, now)).posts[0]?.title, original.posts[0]?.title);
  const apply = { ...review, apply: true };
  const result = await mentions(path, 'a', { ...apply, only: id }, now);
  assert.equal(result.posts[0]?.action, 'refresh');
  assert.equal(result.posts[0]?.date, window.from);
  assert.equal((await mentions(path, 'a', apply, now)).posts[0]?.action, 'unchanged');
  const next = { ...apply, 'observed-on': '2026-10-14' };
  const other = { ...post, url: post.url.replace('123', '456') };
  save(other, post);
  await assert.rejects(mentions(path, 'a', apply, now), { code: 'CONFLICT' });
  await assert.rejects(mentions(path, 'a', { ...apply, 'observed-on': window.from }, now), {
    code: 'CONFLICT',
  });
  for (const delta of [{ reactions: undefined }, { kind: 'mention' }, { date: window.to }]) {
    save({ ...post, ...delta });
    await assert.rejects(mentions(path, 'a', next, now), { code: 'CONFLICT' });
  }
  save({ ...post, comments: undefined, reactions: undefined });
  await assert.rejects(mentions(path, 'a', next, now), { code: 'CONFIG' });
  save(other, { ...updated, comments: 0 });
  for (const bad of [
    { 'observed-on': '2026-10-11' },
    { 'observed-on': '2026-10-15' },
    { 'observed-on': '2026-02-29' },
    { tag: 'example' },
    { source: 'devto' },
  ])
    await assert.rejects(mentions(path, 'a', { ...next, ...bad }, now), { code: 'CONFIG' });
  const later = await mentions(path, 'a', { ...next, only: id }, now);
  assert.equal(later.posts[0]?.change?.baseline, 'Reviewed ' + window.to);
  assert.equal(later.posts[0]?.change?.counters[0]?.delta, -5);
  assert.equal((await mentions(path, 'a', {}, now)).posts.length, 1);
  assert.equal((await mentions(path, 'b', {}, now)).posts.length, 0);
});

test('reviewed links merge aliases, preserve native counts and refresh only the chosen project', async (t) => {
  const { path, input, store, config } = await setup(t);
  const save = (...items: unknown[]) => writeFileSync(input, JSON.stringify(items));
  const common = { date: window.from, visibility: 'PUBLIC', kind: 'mention' };
  const reddit = {
    ...common,
    url: 'https://old.reddit.com/r/private/comments/AbC123/private_title/?ref=private',
    comments: 3,
  };
  const tweet = {
    ...common,
    kind: 'promotion',
    url: 'https://twitter.com/private_name/status/98765?s=private',
    likes: 20,
    replies: 0,
    reposts: 3,
  };
  const video = {
    ...common,
    url: 'https://youtu.be/demo_vid-01?si=private',
    comments: 4,
    views: 400,
  };
  const cfg = { source: 'reviewed', resource: 'source', input, 'observed-on': window.from };
  save(
    reddit,
    tweet,
    video,
    { ...reddit, url: 'https://redd.it/abc123' },
    { ...tweet, url: 'https://x.com/i/status/98765' },
    { ...video, url: 'https://youtube.com/shorts/demo_vid-01' },
  );
  const preview = await mentions(path, 'a', cfg, now);
  assert.equal(preview.requests, 0);
  assert.equal(preview.scanned, 6);
  assert.equal(preview.posts.length, 3);
  assert.deepEqual(
    preview.posts.map((p) => p.url),
    [
      'https://www.reddit.com/comments/abc123/',
      'https://x.com/i/status/98765',
      'https://www.youtube.com/watch?v=demo_vid-01',
    ],
  );
  assert.equal((await mentions(path, 'a', {}, now)).posts.length, 0);
  const applied = await mentions(path, 'a', { ...cfg, apply: true }, now);
  assert.equal(applied.posts.length, 3);
  assert.equal((await mentions(path, 'b', {}, now)).posts.length, 0);
  assert.doesNotMatch(
    JSON.stringify(await store.export()),
    /private_title|private_name|=private|r\/private/,
  );
  const brief = projectBrief(await projectReport(config, store, 'a', window, now));
  assert.deepEqual(
    brief.discussions?.sources.map((s) => s.name),
    ['Reddit', 'X', 'YouTube'],
  );
  assert.equal(brief.discussions?.promotions, 1);
  assert.equal(brief.discussions?.linkedinPageOrPromotion, undefined);
  assert.doesNotMatch(markdownBrief(brief), /x\.com|demo_vid|98765|abc123/);
  save({ ...tweet, replies: 5 }, { ...video, views: 412 }, { ...reddit, comments: 1 });
  const updates = await mentions(path, 'a', { ...cfg, 'observed-on': window.to, apply: true }, now);
  assert.deepEqual(
    updates.posts.map((row) => row.change?.counters[0]?.delta),
    [5, 12, -2],
  );
  assert.equal((await mentions(path, 'a', {}, now)).posts.length, 3);
});
test('reviewed import refuses unsupported links, counters and conflicting duplicates before writes', async (t) => {
  const { path, input } = await setup(t);
  const post = {
    date: window.from,
    visibility: 'PUBLIC',
    kind: 'mention',
    url: 'https://x.com/example/status/456',
    likes: 2,
  };
  const cfg = { source: 'reviewed', input, resource: 'source', apply: true };
  for (const value of [
    { url: 'https://twitter.com.bad.example/foo/status/9' },
    { url: 'https://x.com@example.com/foo/status/9' },
    { url: 'https://www.youtube.com/watch?v=demo_vid-01&v=demo_vid-02' },
    { url: 'https://www.youtube.com/watch?v=short' },
    { url: 'https://www.reddit.com/r/demo/comments/abc/private/comment', likes: undefined },
    { url: 'https://www.reddit.com/r/demo/s/opaque', likes: undefined },
    { url: 'https://reddit.com/comments/demo/', likes: 3 },
    { url: 'https://x.com/i/status/456', likes: 3 },
    { visibility: 'PRIVATE' },
    { views: -1 },
    { text: 'should never be included' },
  ]) {
    writeFileSync(input, JSON.stringify([post, { ...post, ...value }]));
    await assert.rejects(mentions(path, 'a', cfg, now));
  }
  writeFileSync(input, JSON.stringify([post]));
  await assert.rejects(mentions(path, 'a', { ...cfg, source: 'linkedin' }, now));
  await assert.rejects(mentions(path, 'a', { ...cfg, tag: 'demo' }, now));
  await assert.rejects(
    mentions(path, 'a', { ...cfg, input: undefined, fetch: true }, now, undefined, async () =>
      assert.fail('offline only'),
    ),
    { code: 'CONFIG' },
  );
  assert.equal((await mentions(path, 'a', {}, now)).posts.length, 0);
});
