import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, type LazyApiContext } from '../src/api/handler.js';
import { database, fixture, now } from './helpers.js';
import { seedDemo, demoReleaseDate } from '../src/demo.js';
import { addDays, dateInZone } from '../src/time.js';
import { Store } from '../src/storage/store.js';
import { SqliteDriver } from '../src/storage/sqlite.js';

const token = 'synthetic-query-token-long-enough';
function request(path: string, auth = true) {
  return new Request('https://pulse.example' + path, {
    headers: auth ? { Authorization: 'Bearer ' + token } : {},
  });
}
for (const path of [
  '/api/v1/projects/project/report?resource=unselected',
  '/api/v1/projects/project/report?from=2026-10-12&from=2026-10-13',
  '/api/v1/projects/project/report?format=json&format=csv',
  '/api/v1/plan?provider=npm',
  '/api/v1/export?resource=source',
  '/api/v1/health?from=2026-10-01',
  '/api/v1/projects/project/investigation?limit=5&unknown=true',
  '/api/v1/runs?limit=1e2',
  '/api/v1/projects/project/report?format=xml',
  '/api/v1/projects/project/report?days=2&from=2026-10-12',
  '/api/v1/projects/project/report?days=367',
  '/api/v1/projects/project/release-review',
  '/api/v1/projects/project/release-review?date=2026-02-29',
  '/api/v1/projects/project/release-review?date=2026-10-10&days=91',
  '/api/v1/projects/project/release-review?date=2026-10-10&days=0',
  '/api/v1/projects/project/release-review?date=2026-10-10&days=1e1',
  '/api/v1/projects/project/release-review?date=2026-10-10&date=2026-10-11',
  '/api/v1/projects/project/release-review?date=2026-10-10&from=2026-10-01',
]) {
  test(`API refuses ignored/ambiguous query before private data access: ${path}`, async () => {
    let loads = 0;
    const context: LazyApiContext = {
      apiToken: token,
      secrets: {},
      asset: async () => new Response('static'),
      now: () => now,
      loadData: async () => {
        loads++;
        throw new Error('must not load private state');
      },
    };
    const unauthorized = await handle(request(path, false), context);
    assert.equal(unauthorized.status, 401, 'authentication precedes input diagnostics');
    const response = await handle(request(path), context);
    assert.equal(response.status, 400, await response.text());
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(loads, 0);
  });
}

test('release reviews exclude the release day and withhold missing or unfinished periods', async () => {
  const driver = new SqliteDriver(':memory:');
  try {
    const store = new Store(driver);
    await store.migrate();
    const config = await seedDemo(store, now);
    driver.database.exec('PRAGMA query_only=ON');
    const read = (project: string, date: string) =>
      handle(request('/api/v1/projects/' + project + '/release-review?date=' + date), {
        config,
        store,
        apiToken: token,
        secrets: {},
        asset: async () => new Response('static'),
        now: () => now,
      });
    const date = demoReleaseDate(now);
    const response = await read('bronto-ui', date);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    assert.equal(result.demo, true);
    assert.equal(result.followUpDate, null);
    assert.deepEqual(result.before, { from: addDays(date, -7), to: addDays(date, -1) });
    assert.deepEqual(result.after, { from: addDays(date, 1), to: addDays(date, 7) });
    const views = result.rows.find((row: { metric: string }) => row.metric === 'github.views');
    assert.deepEqual([views.before.value, views.after.value, views.absoluteChange], [167, 266, 99]);
    assert.ok(!result.rows.some((row: { metric: string }) => row.metric === 'github.stars'));
    const sparse = await (await read('bronto-annotations', addDays(date, 11))).json();
    const missing = sparse.rows.find((row: { metric: string }) => row.metric === 'github.views');
    assert.equal(missing.absoluteChange, null);
    assert.match(missing.reason, /coverage/);
    const pending = await (await read('bronto-ui', addDays(dateInZone(now), -1))).json();
    assert.equal(pending.followUpDate, addDays(dateInZone(now), 8));
    assert.equal(pending.rows.length, 4, 'missing after dates must not duplicate daily series');
    assert.ok(
      pending.rows.every((row: { absoluteChange: number | null }) => row.absoluteChange === null),
    );
    assert.equal((await read('unknown', date)).status, 404);
  } finally {
    driver.close();
  }
});

test('API days selection uses the same completed-day window as the CLI', async () => {
  const config = fixture('npm');
  const store = await database(config);
  try {
    const response = await handle(request('/api/v1/projects/project/report?days=2'), {
      config,
      store,
      apiToken: token,
      secrets: {},
      asset: async () => new Response('static'),
      now: () => now,
    });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).window, { from: '2026-10-12', to: '2026-10-13' });
  } finally {
    store.driver.close?.();
  }
});

for (const path of [
  '/api/v1/review?resource=unselected',
  '/api/v1/review?from=2026-10-11&from=2026-10-12',
  '/api/v1/review?format=csv',
  '/api/v1/review?days=367',
]) {
  test(
    'review rejects ignored or repeated selectors before private data access: ' + path,
    async () => {
      let loads = 0;
      const c: LazyApiContext = {
        apiToken: token,
        secrets: {},
        asset: async () => new Response('static'),
        now: () => now,
        loadData: async () => {
          loads++;
          throw Error('must not read the private database');
        },
      };
      assert.equal((await handle(request(path, false), c)).status, 401);
      const response = await handle(request(path), c);
      assert.equal(response.status, 400);
      assert.equal(loads, 0);
    },
  );
}

for (const path of [
  '/api/v1/plan?resource=../foreign',
  '/api/v1/plan?group=views;sync',
  '/api/v1/plan?resource=source&resource=other',
  '/api/v1/plan?group=',
  '/api/v1/plan?limit=100',
]) {
  test(
    'focused plan refuses unsafe or ambiguous selectors before reading private data: ' + path,
    async () => {
      let loads = 0;
      const context: LazyApiContext = {
        apiToken: token,
        secrets: {},
        asset: async () => new Response('static'),
        now: () => now,
        loadData: async () => {
          loads++;
          throw Error('private data must not be accessed');
        },
      };
      assert.equal((await handle(request(path, false), context)).status, 401);
      const response = await handle(request(path), context);
      assert.equal(response.status, 400);
      assert.equal(loads, 0);
    },
  );
}
