import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtemp, rm, symlink, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compactBatch } from '../src/compact-batch.js';
import { prepareInstallation, openInstallation } from '../src/installation.js';
import { collected } from '../src/collectors/context.js';
import { recordReview, readReviewRecord } from '../src/journal.js';
import { fixture, sample, window } from './helpers.js';

async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'riscontro-cleanup-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('storage preview and bounded cleanup preserve partial runs, fresh rows, active history and frozen reviews', async (t) => {
  const root = await setup(t);
  const owners = ['studio'];
  const config = fixture();
  const dir = join(root, owners[0]!);
  const old = new Date('2020-01-01T00:00:00Z');
  await prepareInstallation(root, owners[0]!, config, true);
  await unlink(join(dir, 'dashboard.env'));
  const { store } = await openInstallation(dir, 'collect');
  try {
    const resource = config.resources[0]!;
    const write = async (day: string, value: number, when: Date, full = false) => {
      const range = full ? window : { from: day, to: day };
      const id = await store.startCollection(resource, 'views', range, when, 'writer');
      assert.ok(id);
      const data = collected(
        range,
        full ? [sample(window.from, 8), sample(window.to, 7)] : [sample(day, value)],
      );
      await store.publish(
        id,
        resource,
        'views',
        data,
        'source:views',
        'writer',
        1,
        when,
        100,
        true,
      );
    };
    await write(window.from, 8, old, true);
    const review = await recordReview(
      config,
      store,
      {
        id: 'storage-review-0001',
        projectId: 'project',
        window,
        question: 'What did the original evidence show?',
        conclusion: 'Preserve the first reading.',
      },
      new Date('2026-10-14T12:00:00Z'),
    );
    await write(window.to, 4, new Date());
    await write(window.to, 0, new Date());
    const snapshot = await store.export();
    const before = await compactBatch(root, owners, { apply: false });
    assert.equal(before.failed, 0);
    assert.ok(before.bytes > 0);
    assert.equal(before.totals.observations, 4);
    assert.equal(before.totals.active, 2);
    assert.equal(before.totals.eligible, 1);
    assert.equal(before.totals.removed, 0);
    assert.equal(await store.acquire('source:views', 'busy'), true);
    const busy = await compactBatch(root, owners, { apply: true });
    assert.equal(busy.deferred, 1);
    assert.equal(busy.totals.removed, 0);
    await store.release('source:views', 'busy');
    const result = await compactBatch(root, owners, { apply: true });
    assert.equal(result.totals.removed, 1);
    assert.equal(result.failed, 0);
    assert.doesNotMatch(JSON.stringify(result), /studio|example|project|source/);
    const again = await compactBatch(root, owners, { apply: true });
    assert.equal(again.totals.observations, 3);
    assert.equal(again.totals.removed, 0);
    assert.deepEqual(
      (await store.observations('source', window)).map((x) => x.value),
      [8, 0],
    );
    assert.deepEqual({ ...(await store.export()), exportedAt: snapshot.exportedAt }, snapshot);
    assert.deepEqual(await readReviewRecord(config, store, 'project', review.id), review);
  } finally {
    store.driver.close?.();
  }
});

test('cleanup bounds work per owner and per pass, signals disk pressure and refuses linked paths', async (t) => {
  const root = await setup(t);
  const owners = Array.from({ length: 11 }, (_, i) => 'owner-' + i);
  for (const id of owners) {
    await prepareInstallation(root, id, fixture('npm'), true);
    const { store } = await openInstallation(join(root, id), 'collect');
    try {
      await store.driver.batch([
        {
          sql: "INSERT INTO runs(id,resource_id,group_id,from_day,to_day,status,started_at,finished_at) VALUES('staged','source','downloads','2020-01-01','2020-01-01','failed','2020-01-01','2020-01-02')",
        },
        {
          sql: `WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i<1001)
        INSERT INTO observations SELECT 'staged',CAST(i AS TEXT),'source','downloads','2020-01-01','npm.downloads','2020-01-01','2020-01-01','UTC','daily','{}',1,NULL,NULL,'observed','v1' FROM seq`,
        },
      ]);
    } finally {
      store.driver.close?.();
    }
  }
  await assert.rejects(
    compactBatch(root, [...owners, owners[0]], { apply: true }),
    /different installation/,
  );
  await assert.rejects(compactBatch(root, owners, { apply: true, maxMiB: 0 }), /whole number/);
  const pass = await compactBatch(root, owners, { apply: true, maxMiB: 1 });
  assert.equal(pass.overBudget, true);
  assert.equal(pass.totals.eligible, 11011);
  assert.equal(pass.totals.removed, 10000);
  assert.equal(pass.deferred, 11);
  await symlink(join(root, owners[0]!), join(root, 'linked'), 'dir');
  const next = await compactBatch(root, ['linked', ...owners], { apply: true, maxMiB: 100 });
  assert.equal(next.failed, 1);
  assert.equal(next.overBudget, null);
  assert.equal(next.totals.removed, 1010);
  assert.equal(next.deferred, 1);
  assert.equal((await compactBatch(root, owners, { apply: true })).totals.removed, 1);
});
