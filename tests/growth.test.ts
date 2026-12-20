import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { monitorCycle } from '../src/monitor.js';
import { saveCampaign } from '../src/campaign.js';
import { impact, benchmark } from '../src/impact.js';
import { growthAlerts } from '../src/growth-alerts.js';
import { parseReadings, updateReadings } from '../src/growth-records.js';
import { projectReport } from '../src/report.js';
import { demoConfig, seedDemo } from '../src/demo.js';
import { Store } from '../src/storage/store.js';
import { SqliteDriver } from '../src/storage/sqlite.js';
import { addDays, reportRange } from '../src/time.js';
import { mentions } from '../src/mentions.js';
import { handle } from '../src/api/handler.js';
import { fixture, now, window } from './helpers.js';

async function setup(t: TestContext, demo = false) {
  const dir = mkdtempSync(join(tmpdir(), 'riscontro-growth-')),
    path = join(dir, 'private.db');
  const store = new Store(new SqliteDriver(path));
  t.after(() => {
    store.driver.close?.();
    rmSync(dir, { recursive: true, force: true });
  });
  await store.migrate();
  const config = demo ? await seedDemo(store, now) : fixture();
  if (!demo) await store.register(config, now);
  return { dir, path, store, config };
}

test('dated checks round-trip with campaigns, never overwrite a stale check and disappear on forget', async (t) => {
  const { dir, path, store, config } = await setup(t);
  const input = join(dir, 'reddit.json');
  const write = (comments: number) =>
    writeFileSync(
      input,
      JSON.stringify([
        {
          visibility: 'PUBLIC',
          kind: 'promotion',
          date: window.from,
          url: 'https://redd.it/abc',
          comments,
        },
      ]),
    );
  const record = (on: string, apply = true) =>
    mentions(
      path,
      'project',
      { source: 'reviewed', resource: 'source', input, 'observed-on': on, apply },
      now,
    );
  write(0);
  const id = (await record(window.from)).posts[0]!.id;
  write(7);
  await record(window.to, false);
  const read = (db = store) => impact(config, db, 'project', window, now);
  assert.equal((await read()).history[0]?.readings.length, 1);
  await record(window.to);
  await record(window.to);
  write(9);
  await assert.rejects(record(window.from), { code: 'CONFLICT' });
  const campaign = { id: 'launch', label: 'Launch', channel: 'Reddit', ...window };
  await saveCampaign(path, 'project', campaign, undefined, false);
  assert.equal((await read()).campaigns.length, 0);
  await saveCampaign(path, 'project', campaign, undefined, true);
  await assert.rejects(
    saveCampaign(path, 'project', { ...campaign, label: 'Changed' }, undefined, true),
    { code: 'CONFLICT' },
  );
  await assert.rejects(
    saveCampaign(path, 'project', { ...campaign, to: '2027-01-02' }, undefined, true),
  );
  const result = await read();
  assert.deepEqual(
    result.history[0]?.readings.map((s) => s.counts.Comments),
    [0, 7],
  );
  assert.equal(result.events.find((e) => e.id === id)?.kind, 'promotion');
  assert.equal(result.campaigns[0]?.discussions, 1);
  await assert.rejects(
    store.register(
      { ...config, projects: config.projects.map((p) => ({ ...p, id: 'other' })) },
      now,
    ),
    { code: 'CONFLICT' },
  );
  const archive = await store.export(),
    copy = new Store(new SqliteDriver(':memory:'));
  t.after(() => copy.driver.close?.());
  await copy.migrate();
  await assert.rejects(copy.import({ ...archive, growth: [{ key: 'config', value: '{}' }] }));
  assert.equal(await copy.getConfig(), undefined);
  await copy.import(archive);
  assert.deepEqual(await read(copy), result);
  await mentions(path, 'project', { forget: id, apply: true }, now);
  await saveCampaign(path, 'project', undefined, 'launch', true);
  assert.equal((await read()).history.length, 0);
  assert.equal((await store.export()).growth, undefined);
});

test('same-day updates replace one reading and retain the last 90 observed dates', () => {
  let data: string | undefined;
  for (let i = 0; i < 92; i++) {
    const on = addDays('2026-01-01', i);
    data = updateReadings(
      data,
      '2026-01-01',
      undefined,
      'Bluesky · #example · Replies ' + i + ' · Checked ' + on,
    );
  }
  data = updateReadings(
    data,
    '2026-01-01',
    undefined,
    'Bluesky · #example · Likes 0 · Checked 2026-04-02',
  );
  const rows = parseReadings(data!, '2026-01-01');
  assert.equal(rows.length, 90);
  assert.equal(rows[0]?.on, '2026-01-03');
  assert.deepEqual(rows.at(-1)?.counts, { Likes: 0 });
});

test('impact API protects project data and compares only matched public dates and complete campaigns', async (t) => {
  const { store, config } = await setup(t, true);
  const token = 'synthetic-api-token-long-enough-for-this-test';
  const read = (query: string, auth = true) =>
    handle(
      new Request('https://example.invalid/api/v1/projects/bronto-ui/impact?' + query, {
        headers: auth ? { Authorization: 'Bearer ' + token } : {},
      }),
      {
        apiToken: token,
        secrets: {},
        store,
        config,
        now: () => now,
        asset: async () => new Response(''),
      },
    );
  assert.equal((await read('', false)).status, 401);
  for (const q of ['peer=bronto-ui', 'peer=unknown', 'peer=personal&peer=sense6', 'url=bad'])
    assert.equal((await read(q)).status, 400);
  const res = await read('peer=bronto-annotations');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const result = (await res.json()) as Awaited<ReturnType<typeof impact>>;
  assert.deepEqual(
    result.comparison?.rows.map((r) => r.metric),
    ['github.stars'],
  );
  assert.equal(result.comparison?.rows[0]?.gap, 45);
  assert.equal(result.campaigns[0]?.rows.find((r) => r.metric === 'npm.downloads')?.change, 658);
  assert.ok(result.alerts.some((a) => a.kind === 'spike'));
  assert.ok(result.events.some((e) => e.kind === 'release'));
  const own = await projectReport(config, store, 'bronto-ui', reportRange({}, now), now);
  const other = await projectReport(config, store, 'bronto-annotations', own.window, now);
  const stars = other.cards.find((c) => c.metric === 'github.stars')!;
  stars.points.pop();
  assert.equal(benchmark(config, own, other, now)[0]?.gap, null);
  const privateConfig = demoConfig();
  privateConfig.resources.find((r) => r.id === stars.resourceId)!.connection = 'private';
  assert.equal(benchmark(privateConfig, own, other, now).length, 0);
  const card = own.cards.find((c) => c.metric === 'github.views')!;
  for (const p of card.points) p.value = 20;
  card.points.at(-1)!.value = 0;
  assert.ok(growthAlerts(own).some((a) => a.kind === 'drop'));
  card.points.at(-2)!.quality = 'sampled';
  assert.ok(!growthAlerts(own).some((a) => a.kind === 'drop'));
  const partial = await impact(
    config,
    store,
    'bronto-ui',
    { from: result.campaigns[0]!.from, to: own.window.to },
    now,
  );
  assert.equal(partial.campaigns[0]!.rows[0]?.change, null);
});

test('monitor previews offline, shares no private links in weekly files, suppresses repeats and releases its lease', async (t) => {
  const { path, dir, store, config } = await setup(t, true);
  const archive = join(dir, 'weekly');
  const plan = await monitorCycle(path, config, { archive }, undefined, now);
  assert.equal(plan.mode, 'plan');
  assert.ok(!readdirSync(dir).includes('weekly'));
  await assert.rejects(
    monitorCycle(path, config, { archive, apply: true, sync: true }, undefined, now),
  );
  const trigger = () => monitorCycle(path, config, { archive, apply: true }, undefined, now);
  const first = await trigger();
  assert.equal(first.weekly?.status, 'Created');
  const review = readFileSync(join(archive, first.weekly.filename), 'utf8');
  assert.match(review, /^# Riscontro weekly priorities · Synthetic demo/);
  assert.match(review, /Review campaign followup/);
  assert.doesNotMatch(review, /Review campaign launch/);
  assert.ok(first.alertFile);
  assert.ok((first.alerts ?? 0) > 0);
  const again = await trigger();
  assert.equal(again.weekly, undefined);
  assert.equal(again.alerts, 0);
  for (const name of readdirSync(archive)) {
    assert.equal(statSync(join(archive, name)).mode & 0o077, 0);
    assert.doesNotMatch(readFileSync(join(archive, name), 'utf8'), /mention:|#brontoui|Replies 6/);
  }
  assert.equal(await store.acquire('riscontro-monitor', 'busy'), true);
  await assert.rejects(trigger(), { code: 'CONFLICT' });
  await store.release('riscontro-monitor', 'busy');
});

test('scheduled public searches stay opt-in and update history via the actual watchlist runner', async (t) => {
  const { path, store, config, dir } = await setup(t);
  const archive = join(dir, 'digest'),
    policy = {
      maxRequests: 1,
      searches: [{ project: 'project', resource: 'source', source: 'hacker-news' }],
    };
  let calls = 0;
  const run = (at: Date, apply = false) =>
    monitorCycle(
      path,
      config,
      { archive, input: 'watch.json', apply, fetch: apply },
      policy,
      at,
      async () =>
        Response.json({
          hits: [
            {
              objectID: '92',
              _tags: ['story'],
              url: 'https://github.com/example/project',
              created_at: '2026-10-12T12:00:00Z',
              num_comments: ++calls,
            },
          ],
        }),
    );
  await run(now);
  assert.equal(calls, 0);
  const first = await run(now, true);
  assert.ok(first.alertFile);
  assert.match(readFileSync(join(archive, first.alertFile.filename), 'utf8'), /1 new match/);
  const next = new Date('2026-10-15T12:00:00Z');
  const changed = await run(next, true);
  assert.ok(changed.alertFile);
  const message = readFileSync(join(archive, changed.alertFile.filename), 'utf8');
  assert.match(message, /1 returning thread/);
  assert.doesNotMatch(message, /news\.ycombinator|example\/project|mention:/);
  assert.equal(calls, 2);
  const result = await impact(
    config,
    store,
    'project',
    { from: window.from, to: '2026-10-15' },
    next,
  );
  assert.deepEqual(
    result.history[0]?.readings.map((r) => r.counts.Comments),
    [1, 2],
  );
});
