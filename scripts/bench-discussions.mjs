// One synthetic installation shares a repository across 100 project views.
// Each view has its own copy of each relevant discussion in its timeline.
import { watchMentions } from '../dist/mentions-watch.js';
import { discussionInbox, inboxSelection } from '../dist/storage/discussion-inbox.js';
import { parseConfig } from '../dist/config.js';
import { SqliteDriver } from '../dist/storage/sqlite.js';
import { Store } from '../dist/storage/store.js';
import { readOwnerReview, markdownReview } from '../dist/review.js';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { statSync, mkdtempSync, rmSync } from 'node:fs';
import assert from 'node:assert/strict';
const now = new Date('2026-03-15T12:00:00Z');
const config = parseConfig({
  version: 1,
  resources: [
    { id: 'repo', provider: 'github', repository: 'example/lib', groups: ['repository'] },
  ],
  projects: Array.from({ length: 100 }, (_, i) => ({
    id: 'project' + i,
    label: 'Project ' + i,
    resources: [{ resource: 'repo', allowShared: true }],
  })),
});
const root = mkdtempSync(join(tmpdir(), 'riscontro-discussions-'));
try {
  const db = join(root, 'watch.db');
  const store = new Store(new SqliteDriver(db));
  await store.migrate();
  await store.register(config, now);
  store.driver.close();
  const policy = {
    maxRequests: 1,
    searches: config.projects.map((p) => ({
      project: p.id,
      resource: 'repo',
      source: 'hacker-news',
    })),
  };
  let calls = 0;
  const fetcher = async (url) => {
    assert.equal(new URL(url).hostname, 'hn.algolia.com');
    calls++;
    return Response.json({
      hits: Array.from({ length: 50 }, (_, i) => ({
        objectID: String(i + 1),
        _tags: ['story'],
        url: 'https://github.com/example/lib',
        created_at: '2026-03-03T02:00:00Z',
        num_comments: calls >= 3 ? i + 1 : i,
      })),
    });
  };
  const cpu = () => {
    const { user, system } = process.cpuUsage();
    return (user + system) / 1000;
  };
  const measure = async (fn) => {
    const a = cpu();
    await fn();
    return Math.round(cpu() - a);
  };
  async function watch(published, changed = 0) {
    const result = await watchMentions(
      db,
      policy,
      { fetch: true, apply: true },
      now,
      config,
      fetcher,
    );
    assert.equal(result.requests, 1);
    assert.equal(result.outcomes.length, 100);
    for (const o of result.outcomes) {
      assert.equal(o.status, 'applied');
      assert.equal(o.published, published);
      assert.deepEqual(o.activity, { changed, moreResponses: changed, firstAnswers: 0 });
    }
  }
  const initial = await measure(() => watch(50)),
    replay = await measure(() => watch(0)),
    refresh = await measure(() => watch(50, 50));
  assert.equal(calls, 3);
  const reader = new Store(new SqliteDriver(db, { readOnly: true }));
  const reviews = await measure(async () => {
    for (let i = 0; i < 3; i++) {
      const data = await readOwnerReview(
        config,
        reader,
        { from: '2026-03-01', to: '2026-03-07' },
        now,
      );
      assert.equal(data.projects.length, 100);
      assert.ok(
        data.projects.every((p) => p.discussions.tracked === 50 && p.discussions.activeDates === 1),
      );
      assert.doesNotMatch(
        markdownReview(data, true),
        /news\.ycombinator|mention:|https:|example\/lib/,
      );
    }
  });
  const inboxBytes = [];
  const pages = [];
  async function readPages(catalog, results) {
    const seen = new Set();
    for (const page of [1, 125, 250]) {
      const output = await discussionInbox(
        catalog,
        reader.driver,
        { from: '2026-03-01', to: '2026-03-07' },
        inboxSelection(new URLSearchParams({ page: String(page) })),
        now,
      );
      assert.equal(output.totals.tracked, 5000);
      assert.equal(output.totals.projects, 100);
      assert.equal(output.items.length, 20);
      for (const item of output.items) {
        assert.ok(item.id.startsWith('mention:' + item.projectId + ':'));
        seen.add(item.id);
      }
      inboxBytes.push(Buffer.byteLength(JSON.stringify(output)));
      results.push(output);
    }
    assert.equal(seen.size, 60);
  }
  const inbox = await measure(() => readPages(config, pages));
  // Keep the matching resource last. Changing the number of unrelated
  // resources must not change any field, order or count on any page.
  const extra = Array.from({ length: 49 }, (_, i) => ({
    id: 'other' + i,
    provider: 'github',
    repository: 'example/other' + i,
    groups: ['repository'],
  }));
  const wide = parseConfig({
    ...config,
    resources: [...extra, ...config.resources],
    projects: config.projects.map((p) => ({
      ...p,
      resources: [...extra.map((r) => ({ resource: r.id, allowShared: true })), ...p.resources],
    })),
  });
  const widePages = [];
  const wideInbox = await measure(() => readPages(wide, widePages));
  assert.deepEqual(widePages, pages);
  reader.driver.close();
  console.log(
    JSON.stringify(
      {
        projects: 100,
        postsPerProject: 50,
        requestsAcrossThreePasses: calls,
        initialCpuMs: initial,
        replayCpuMs: replay,
        refreshCpuMs: refresh,
        threeReviewsCpuMs: reviews,
        threeInboxPagesCpuMs: inbox,
        threeInboxPagesWith50ResourcesCpuMs: wideInbox,
        largestInboxPageBytes: Math.max(...inboxBytes),
        bytes: statSync(db).size,
        peakKiB: process.resourceUsage().maxRSS,
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
