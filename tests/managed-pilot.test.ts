import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { makeSession } from '../src/api/auth.js';
import { handle, type ApiContext } from '../src/api/handler.js';
import { SqliteDriver } from '../src/storage/sqlite.js';
import { Store } from '../src/storage/store.js';
import { fixture, now, publish, sample, window } from './helpers.js';

// Exercise separate installation roots, including deliberately identical
// project and resource IDs. Only generated sessions and synthetic data.
test('independent pilot installations retain separate access, recovery and deletion boundaries', async () => {
  const root = await mkdtemp(join(tmpdir(), 'riscontro-pilot-'));
  const drivers = new Set<SqliteDriver>();
  const open = async (name: string) => {
    const driver = new SqliteDriver(join(root, name, 'pulse.db'));
    drivers.add(driver);
    const store = new Store(driver);
    await store.migrate();
    return { driver, store };
  };
  const create = async (name: string, value: number) => {
    const { driver, store } = await open(name);
    const config = fixture('github', { groups: ['views'] });
    config.demo = true;
    config.projects[0]!.label = name;
    await store.register(config, now);
    await publish(store, config, [sample(window.from, value), sample(window.to, 0)]);
    const apiToken = crypto.randomUUID();
    const ctx: ApiContext = {
      store,
      config,
      apiToken,
      secrets: { TEST_TOKEN: crypto.randomUUID() },
      asset: async () => new Response(''),
      now: () => now,
    };
    return { driver, ctx, cookie: await makeSession(apiToken, now.getTime()) };
  };
  const read = (ctx: ApiContext, cookie: string) =>
    handle(
      new Request('https://example.invalid/api/v1/projects/project/report?days=2', {
        headers: { Cookie: 'pulse_session=' + cookie },
      }),
      ctx,
    );
  const verify = async (ctx: ApiContext, cookie: string, label: string, count: number) => {
    const response = await read(ctx, cookie);
    assert.equal(response.status, 200);
    const report = await response.json();
    assert.equal(report.project.label, label);
    assert.equal(
      report.cards.find((card: { metric: string }) => card.metric === 'github.views').value,
      count,
    );
    return report;
  };
  try {
    const a = await create('studio-a', 17),
      b = await create('studio-b', 42);
    const original = await verify(a.ctx, a.cookie, 'studio-a', 17);
    await verify(b.ctx, b.cookie, 'studio-b', 42);
    assert.equal((await read(b.ctx, a.cookie)).status, 401);
    assert.equal((await read(a.ctx, b.cookie)).status, 401);
    const backup = JSON.stringify(await a.ctx.store.export());
    assert.ok(
      !backup.includes(a.ctx.apiToken) &&
        !backup.includes(a.ctx.secrets.TEST_TOKEN!) &&
        !backup.includes('studio-b'),
    );
    const archive = join(root, 'backup.json');
    await writeFile(archive, backup, { flag: 'wx', mode: 0o600 });
    await assert.rejects(b.ctx.store.import(JSON.parse(backup)), /empty database/);
    a.ctx.apiToken = crypto.randomUUID();
    assert.equal((await read(a.ctx, a.cookie)).status, 401);
    a.driver.close();
    drivers.delete(a.driver);
    await rm(join(root, 'studio-a'), { recursive: true });
    await verify(b.ctx, b.cookie, 'studio-b', 42);
    const { driver, store } = await open('restored');
    await store.import(JSON.parse(await readFile(archive, 'utf8')));
    const config = await store.getConfig();
    assert.ok(config);
    const restored = { ...a.ctx, store, config };
    assert.equal((await read(restored, a.cookie)).status, 401);
    const newSession = await makeSession(restored.apiToken, now.getTime());
    assert.deepEqual(await verify(restored, newSession, 'studio-a', 17), original);
    assert.equal(driver.database.prepare('PRAGMA integrity_check').get()?.integrity_check, 'ok');
    assert.deepEqual(driver.database.prepare('PRAGMA foreign_key_check').all(), []);
    driver.close();
    drivers.delete(driver);
    await rm(join(root, 'restored'), { recursive: true });
    await rm(archive);
    await verify(b.ctx, b.cookie, 'studio-b', 42);
  } finally {
    for (const driver of drivers) driver.close();
    await rm(root, { recursive: true, force: true });
  }
});
