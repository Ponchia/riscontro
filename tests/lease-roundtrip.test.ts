import test from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/storage/store.js';
import { SqliteDriver } from '../src/storage/sqlite.js';
import type { Statement } from '../src/storage/driver.js';
import { fixture, now, window } from './helpers.js';
import { sync } from '../src/sync.js';

class Counted extends SqliteDriver {
  reads = 0;
  batches = 0;
  guarded = 0;
  override async guardedBatch(guard: Statement, statements: Statement[]) {
    this.guarded++;
    return super.guardedBatch(guard, statements);
  }
  override async all<T extends Record<string, unknown>>(statement: Statement): Promise<T[]> {
    this.reads++;
    return super.all<T>(statement);
  }
  override async batch(statements: Statement[]): Promise<void> {
    this.batches++;
    return super.batch(statements);
  }
}

test('lease acquisition is atomic and uses one DB call without weakening ownership', async () => {
  const driver = new Counted(':memory:');
  const store = new Store(driver);
  try {
    await store.migrate();
    driver.reads = 0;
    driver.batches = 0;

    assert.equal(await store.acquire('dataset', 'owner-1'), true);
    assert.equal(driver.reads, 1);
    assert.equal(driver.batches, 0, 'acquire must not require a preceding write batch');
    assert.equal(await store.acquire('dataset', 'owner-2'), false);
    assert.equal(driver.reads, 2);
    assert.equal(driver.batches, 0);
    assert.equal(
      (
        await driver.all<{ owner: string }>({
          sql: 'SELECT owner FROM leases WHERE key=?',
          params: ['dataset'],
        })
      )[0]?.owner,
      'owner-1',
      'a denied contender must not replace the active lease',
    );
    await store.release('dataset', 'owner-2');
    assert.equal(await store.acquire('dataset', 'owner-3'), false);
    await store.release('dataset', 'owner-1');
    assert.equal(await store.acquire('dataset', 'owner-3'), true);
    await store.release('dataset', 'owner-3');

    assert.equal(await store.acquire('expired', 'owner-stale', -1), true);
    assert.equal(await store.acquire('expired', 'owner-new'), true);
    assert.equal(
      (
        await driver.all<{ owner: string }>({
          sql: 'SELECT owner FROM leases WHERE key=?',
          params: ['expired'],
        })
      )[0]?.owner,
      'owner-new',
    );
    await store.release('expired', 'owner-stale');
    assert.equal(await store.acquire('expired', 'owner-late'), false);
  } finally {
    driver.close();
  }
});

test('a small SQLite refresh commits twice, leaves fetch unlocked and rolls back a failed pointer switch', async () => {
  const driver = new Counted(':memory:');
  const store = new Store(driver);
  const config = fixture('npm');
  try {
    await store.migrate();
    await store.register(config);
    driver.batches = 0;
    let calls = 0;
    const run = () =>
      sync(
        config,
        store,
        {},
        {
          now,
          window,
          fetcher: async () => {
            assert.equal(driver.database.isTransaction, false);
            calls++;
            return Response.json({
              package: '@example/package',
              start: window.from,
              end: window.to,
              downloads: [{ day: window.from, downloads: calls }],
            });
          },
        },
      );
    assert.equal((await run())[0]?.status, 'success');
    assert.equal(driver.guarded, 2);
    assert.equal(driver.batches, 0);
    assert.equal(await store.acquire('source:downloads', 'other'), true);
    assert.equal((await run())[0]?.status, 'skipped');
    assert.equal(calls, 1);
    assert.equal((await store.runs()).length, 1);
    await store.release('source:downloads', 'other');
    driver.database.exec(
      "CREATE TRIGGER stop_switch BEFORE INSERT ON partitions BEGIN SELECT RAISE(ABORT,'test'); END",
    );
    assert.equal((await run())[0]?.status, 'failed');
    assert.equal(driver.database.prepare('SELECT COUNT(*) AS n FROM observations').get()?.n, 1);
    assert.equal((await store.observations('source', window))[0]?.value, 1);
    assert.equal(driver.database.prepare('SELECT COUNT(*) AS n FROM leases').get()?.n, 0);
  } finally {
    driver.close();
  }
});
