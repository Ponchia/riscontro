// Disposable independent synthetic SQLite stores. Never accepts an operator path.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../dist/config.js';
import { installationDatabasePath } from '../dist/installation.js';
import { Store } from '../dist/storage/store.js';
import { SqliteDriver } from '../dist/storage/sqlite.js';
import { batchDigests } from '../dist/digest-batch.js';
import { handle } from '../dist/api/handler.js';
import { days } from '../dist/time.js';
import { collected, entry } from '../dist/collectors/context.js';

const root = mkdtempSync(join(tmpdir(), 'riscontro-bench-'));
const ids = Array.from({ length: 100 }, (_, i) => 'owner-' + i.toString().padStart(3, '0'));
const now = new Date('2026-01-05T12:00:00Z');
const window = { from: '2025-11-01', to: '2026-01-04' };
try {
  for (const [i, id] of ids.entries()) {
    const dir = join(root, id);
    mkdirSync(join(dir, 'digests'), { recursive: true, mode: 0o700 });
    const config = parseConfig({
      version: 1,
      demo: true,
      connections: [],
      resources: [{ id: 'pkg', provider: 'npm', package: id }],
      projects: [{ id: 'project', label: id, resources: [{ resource: 'pkg' }] }],
    });
    writeFileSync(join(dir, 'riscontro.config.json'), JSON.stringify(config), { mode: 0o600 });
    const driver = new SqliteDriver(installationDatabasePath(dir));
    try {
      const store = new Store(driver);
      await store.migrate();
      await store.register(config, now);
      const resource = config.resources[0],
        key = 'pkg:downloads';
      assert.ok(await store.acquire(key, 'bench'));
      const run = await store.begin(resource, 'downloads', window, now);
      const rows = days(window).map((day, j) => entry('npm.downloads', day, i + j));
      await store.publish(
        run,
        resource,
        'downloads',
        collected(window, rows),
        key,
        'bench',
        0,
        now,
        500,
      );
      await store.release(key, 'bench');
    } finally {
      driver.close();
    }
  }
  const timings = [];
  // Handler only, with bounded concurrency. Each owner gets a fresh read-only
  // connection and its own synthetic credential. No ports, DNS or providers.
  const concurrency = 8;
  const tokens = ids.map(() => crypto.randomUUID());
  const latency = [];
  const apiStart = performance.now();
  for (let offset = 0; offset < ids.length; offset += concurrency) {
    await Promise.all(
      ids.slice(offset, offset + concurrency).map(async (id, i) => {
        const start = performance.now();
        const db = new SqliteDriver(installationDatabasePath(join(root, id)), { readOnly: true });
        try {
          const store = new Store(db);
          const config = await store.getConfig();
          const apiToken = tokens[offset + i];
          const request = (token) =>
            handle(
              new Request('https://example.invalid/api/v1/review?days=30', {
                headers: { authorization: 'Bearer ' + token },
              }),
              {
                config,
                store,
                apiToken,
                secrets: {},
                now: () => now,
                asset: async () => new Response(''),
              },
            );
          assert.equal((await request(tokens[(offset + i + 1) % ids.length])).status, 401);
          const response = await request(apiToken);
          assert.equal(response.status, 200);
          const review = await response.json();
          assert.deepEqual(
            review.projects.map((p) => p.project.label),
            [id],
          );
          latency.push(performance.now() - start);
        } finally {
          db.close();
        }
      }),
    );
  }
  const handler = {
    concurrency,
    pairs: latency.length,
    elapsedMs: Math.round(performance.now() - apiStart),
    p95PairMs: Math.round(latency.sort((a, b) => a - b)[94]),
  };
  for (const expected of ['Created', 'Unchanged']) {
    const start = performance.now(),
      before = process.cpuUsage();
    const result = await batchDigests(root, ids, {
      cadence: 'weekly',
      apply: true,
      compact: true,
      now,
    });
    const cpu = process.cpuUsage(before);
    timings.push({
      expected,
      elapsedMs: Math.round(performance.now() - start),
      cpuMs: Math.round((cpu.user + cpu.system) / 1000),
    });
    assert.equal(result.failed, 0);
    assert.equal(result.outcomes.length, ids.length);
    assert.ok(result.outcomes.every((x) => x.status === expected));
  }
  for (const id of ids) {
    const archive = join(root, id, 'digests');
    const files = readdirSync(archive);
    assert.equal(files.length, 1);
    const output = readFileSync(join(archive, files[0]), 'utf8');
    assert.deepEqual(output.match(/owner-\d{3}/g), [id]);
  }
  console.log(
    JSON.stringify({
      installations: ids.length,
      daysPerInstallation: days(window).length,
      handler,
      timings,
      peakProcessMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    }),
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
