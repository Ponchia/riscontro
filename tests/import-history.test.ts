import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { importHistory } from '../src/import-history.js';
import { Store } from '../src/storage/store.js';
import { SqliteDriver } from '../src/storage/sqlite.js';
import { projectReport } from '../src/report.js';
import { fixture, now, window } from './helpers.js';
import { parseConfig } from '../src/config.js';

function directory(t: { after: (cb: () => void) => void }) {
  const root = mkdtempSync(join(tmpdir(), 'riscontro-history-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return join(root, 'history.db');
}
const npm = {
  package: '@example/package',
  start: '2026-10-10',
  end: '2026-10-13',
  downloads: [
    { day: '2026-10-10', downloads: 0 },
    { day: '2026-10-12', downloads: 14 },
    { day: '2026-10-13', downloads: 5 },
  ],
};

test('sparse imports preserve prior publications, retries, provider failures, schedules and portable backups', async (t) => {
  const db = directory(t),
    config = fixture('npm');
  const load = (input: unknown, apply = true) =>
    importHistory(config, 'source', input, db, apply, now);
  assert.equal((await load(npm, false)).newDays, 3);
  assert.equal(existsSync(db), false);
  const driver = new SqliteDriver(db),
    store = new Store(driver);
  t.after(() => driver.close());
  await store.migrate();
  await store.register(config, now);
  const failed = await store.begin(config.resources[0]!, 'downloads', window, now);
  await store.fail(failed, 'NETWORK', 'Synthetic failure', 1, now);
  await load({ ...npm, downloads: [{ day: '2026-10-12', downloads: 19 }] });
  const before = await store.export();
  const preview = await load(npm, false);
  assert.equal(preview.newDays, 2);
  assert.equal(preview.skippedPublishedDays, 1);
  assert.deepEqual({ ...(await store.export()), exportedAt: before.exportedAt }, before);
  await load(npm);
  const range = { from: npm.start, to: npm.end };
  const observed = await store.observations('source', range);
  assert.deepEqual(
    observed.map((o) => [o.to, o.value]),
    [
      ['2026-10-10', 0],
      ['2026-10-12', 19],
      ['2026-10-13', 5],
    ],
  );
  assert.equal(observed[2]?.quality, 'provisional');
  assert.equal((await store.coverage('source', range)).length, 3);
  assert.equal((await store.latestRuns('source'))[0]?.status, 'failed');
  assert.equal((await store.runHeads()).successful.length, 0);
  assert.equal((await store.regularRunHeads()).latest[0]?.id, failed);
  assert.deepEqual(
    await store.schedulingHeads([{ resource: config.resources[0]!, group: 'downloads' }]),
    await store.regularRunHeads(),
  );
  assert.deepEqual(
    await store.earliestPublished([{ resourceId: 'source', group: 'downloads' }]),
    [],
  );
  const report = await projectReport(config, store, 'project', range, now);
  assert.ok(report.warnings.some((w) => w.includes('historical file')));
  assert.deepEqual(report.cards[0]?.coverage.missingDays, ['2026-10-11']);
  const saved = await store.export();
  assert.equal((await load(npm)).newDays, 0);
  assert.deepEqual({ ...(await store.export()), exportedAt: saved.exportedAt }, saved);
  const restored = new Store(new SqliteDriver(':memory:'));
  t.after(() => restored.driver.close?.());
  await restored.migrate();
  await restored.import(saved);
  assert.deepEqual(await projectReport(config, restored, 'project', range, now), report);
});

test('a live lease or interrupted publication leaves no partial history or staged run', async (t) => {
  const db = directory(t),
    config = fixture('npm');
  const driver = new SqliteDriver(db),
    store = new Store(driver);
  t.after(() => driver.close());
  await store.migrate();
  await store.register(config, now);
  const load = () => importHistory(config, 'source', npm, db, true, now);
  assert.ok(await store.acquire('source:downloads', 'other'));
  await assert.rejects(load(), { code: 'CONFLICT' });
  await store.release('source:downloads', 'other');
  driver.database.exec(
    "CREATE TRIGGER stop_import BEFORE INSERT ON partitions WHEN NEW.day='2026-10-12' BEGIN SELECT RAISE(ABORT,'fixture interruption'); END",
  );
  await assert.rejects(load(), /fixture interruption/);
  for (const table of ['runs', 'partitions', 'observations', 'leases'])
    assert.equal(driver.database.prepare('SELECT count(*) AS n FROM ' + table).get()?.n, 0);
  driver.database.exec('DROP TRIGGER stop_import');
  assert.equal((await load()).newDays, 3);
  await assert.rejects(
    importHistory({ ...config, name: 'different' }, 'source', npm, db, true, now),
    { code: 'CONFLICT' },
  );
});

test('GitHub daily archives bind the repository and group and retain unique counts separately', async (t) => {
  const db = directory(t),
    config = fixture('github', { groups: ['clones'], repositoryId: 12 });
  const row = { timestamp: '2026-10-12T00:00:00Z', count: 10, uniques: 4 };
  const github = { repository: 'example/project', repositoryId: 12, per: 'day', clones: [row] };
  const load = (input: unknown) => importHistory(config, 'source', input, db, true, now);
  for (const change of [
    { repository: 'other/repo' },
    { repositoryId: 13 },
    { per: 'week' },
    { views: [row] },
    { clones: [row, row] },
    { clones: [{ ...row, uniques: 11 }] },
    { clones: [{ ...row, timestamp: '2026-10-12T03:00:00Z' }] },
  ])
    await assert.rejects(load({ ...github, ...change }));
  assert.equal(existsSync(db), false);
  await load(github);
  const store = new Store(new SqliteDriver(db, { readOnly: true }));
  t.after(() => store.driver.close?.());
  assert.deepEqual(
    (await store.observations('source', window)).map((o) => [o.metric, o.value]),
    [
      ['github.clones', 10],
      ['github.unique_cloners', 4],
    ],
  );
});

test('PyPI Stats requires a matching normalized name and mirror-free daily buckets', async (t) => {
  const db = directory(t);
  const config = parseConfig({
    ...fixture('npm'),
    resources: [{ id: 'source', provider: 'pypi', package: 'test-lib' }],
  });
  const row = { date: window.from, category: 'without_mirrors', downloads: 9 };
  const data = { package: 'Test_Lib', type: 'overall_downloads', data: [row] };
  const load = (input: unknown) => importHistory(config, 'source', input, db, true, now);
  for (const change of [
    { package: 'other' },
    { type: 'recent' },
    { data: [{ ...row, category: 'with_mirrors' }] },
    { data: [{ ...row, date: '2026-10-14' }] },
    { data: [{ ...row, downloads: -1 }] },
    { data: [{ ...row, downloads: 1.5 }] },
    { data: [{ ...row, unexpected: 'private' }] },
  ])
    await assert.rejects(load({ ...data, ...change }));
  assert.equal(existsSync(db), false);
  await load(data);
  const store = new Store(new SqliteDriver(db, { readOnly: true }));
  t.after(() => store.driver.close?.());
  assert.equal((await store.observations('source', window))[0]?.value, 9);
});
