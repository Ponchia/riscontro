import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { importHistory, historyTemplate, archiveTemplate } from '../src/import-history.js';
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
  assert.equal(preview.missingDays, 1);
  assert.equal(preview.differingDays, 1);
  const blocked = await importHistory(config, 'source', npm, db, true, now, {
    failOnConflict: true,
  });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.newDays, 2);
  assert.equal(blocked.publishedDays, 0);
  assert.deepEqual(preview.firstDifferences, ['2026-10-12']);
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
  assert.equal((await load(npm, false)).matchingDays, 2);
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

function website(provider: 'plausible' | 'umami' | 'matomo') {
  const local = provider === 'matomo';
  const base = { id: 'site', provider, connection: 'stats' };
  return parseConfig({
    version: 1,
    connections: [
      {
        id: 'stats',
        provider,
        tokenEnv: 'STATS_TOKEN',
        ...(local
          ? {
              selfHosted: {
                instance: 'local',
                hostname: 'stats.example.org',
                port: 443,
                addressEnv: 'STATS_ADDRESS',
              },
            }
          : {}),
      },
    ],
    resources: [
      provider === 'plausible'
        ? { ...base, siteId: 'example.org', timezone: 'Europe/Zurich' }
        : provider === 'umami'
          ? { ...base, websiteId: 'site-1' }
          : {
              ...base,
              instance: 'local',
              siteId: 12,
              hostname: 'example.org',
              timezone: 'Europe/Zurich',
              groups: ['traffic'],
            },
    ],
    projects: [{ id: 'project', label: 'Example', resources: [{ resource: 'site' }] }],
  });
}

test('Plausible file checks native daily query and local day completion, retains zeros, gaps and visitor semantics through restore', async (t) => {
  const config = website('plausible'),
    path = directory(t);
  const from = '2026-03-28',
    to = '2026-03-30';
  const input = {
    ...historyTemplate(config, 'site'),
    from,
    to,
    data: {
      query: {
        site_id: 'example.org',
        metrics: ['pageviews', 'visitors'],
        dimensions: ['time:day'],
        include: { imports: false },
        date_range: ['2026-03-27T23:00:00Z', '2026-03-30T21:59:59Z'],
      },
      results: [
        { dimensions: [from], metrics: [0, 0] },
        { dimensions: [to], metrics: [12, 5] },
      ],
      meta: { imports_included: false, total_rows: 2 },
    },
  };
  const finished = new Date('2026-03-30T22:01:00Z');
  const load = (value: unknown, apply = true) =>
    importHistory(config, 'site', value, path, apply, finished);
  await assert.rejects(
    importHistory(config, 'site', input, path, true, new Date('2026-03-30T21:59:00Z')),
    /completed days/,
  );
  const { query, results } = input.data;
  for (const change of [
    { site_id: 'other.org' },
    { metrics: ['visitors', 'pageviews'] },
    { include: { imports: true } },
    { filters: [['is', 'visit:country', ['CH']]] },
    { pagination: { limit: 3, offset: 1 } },
    { date_range: [from, from] },
  ])
    await assert.rejects(
      load({ ...input, data: { ...input.data, query: { ...query, ...change } } }),
    );
  for (const change of [
    { source: 'different' },
    { timezone: 'UTC' },
    { unit: 'month' },
    { extra: 'forbidden' },
    { data: { ...input.data, results: [results[0], results[0]] } },
    { data: { ...input.data, meta: { total_rows: 3 } } },
  ])
    await assert.rejects(load({ ...input, ...change }));
  const preview = await load(input, false);
  assert.equal(preview.missingDays, 1);
  assert.equal(preview.timezone, 'Europe/Zurich');
  assert.equal(existsSync(path), false);
  assert.equal((await load(input)).newDays, 2);
  assert.equal((await load(input)).matchingDays, 2);
  const db = new Store(new SqliteDriver(path, { readOnly: true }));
  const restored = new Store(new SqliteDriver(':memory:'));
  t.after(() => {
    db.driver.close?.();
    restored.driver.close?.();
  });
  assert.equal((await db.regularRunHeads()).latest.length, 0);
  assert.deepEqual(await db.earliestPublished([{ resourceId: 'site', group: 'traffic' }]), []);
  await restored.migrate();
  await restored.import(await db.export());
  const report = await projectReport(config, restored, 'project', { from, to }, finished);
  assert.deepEqual(report, await projectReport(config, db, 'project', { from, to }, finished));
  const card = report.cards.find((c) => c.metric === 'plausible.pageviews')!;
  assert.equal(card.value, 12);
  assert.equal(card.methodology, 'archive-plausible-daily-v1');
  assert.equal(card.timezone, 'Europe/Zurich');
  assert.deepEqual(card.coverage.missingDays, ['2026-03-29']);
  assert.equal(report.cards.find((c) => c.metric === 'plausible.visitors_daily')?.value, null);
});

test('Umami archive requires complete UTC pairs, rejects private fields, and flags conflicts without replacing a day', async (t) => {
  const config = website('umami'),
    path = directory(t);
  const input = {
    ...historyTemplate(config, 'site'),
    ...window,
    data: {
      pageviews: [{ x: window.from + ' 00:00:00', y: 23 }],
      sessions: [{ x: window.from + 'T00:00:00.000Z', y: 9 }],
    },
  };
  const load = (data: unknown) =>
    importHistory(config, 'site', { ...input, data }, path, true, now);
  for (const sessions of [
    [],
    [{ x: window.to, y: 0 }],
    [{ x: window.from, y: -2 }],
    [{ x: window.from + 'T13:00:00Z', y: 1 }],
    [{ x: window.from, y: 3, visitorId: 'unexpected' }],
    [...input.data.sessions, ...input.data.sessions],
  ])
    await assert.rejects(load({ ...input.data, sessions }));
  assert.equal(existsSync(path), false);
  assert.equal((await load(input.data)).newDays, 1);
  const changed = await load({
    pageviews: [
      { x: window.from, y: 50 },
      { x: window.to, y: 0 },
    ],
    sessions: [
      { x: window.to, y: 0 },
      { x: window.from, y: 9 },
    ],
  });
  assert.deepEqual(changed.firstDifferences, [window.from]);
  assert.equal(changed.newDays, 1);
  const db = new Store(new SqliteDriver(path, { readOnly: true }));
  t.after(() => db.driver.close?.());
  const report = await projectReport(config, db, 'project', window, now);
  assert.equal(report.cards.find((x) => x.metric === 'umami.pageviews')?.value, 23);
  assert.equal(report.cards.find((x) => x.metric === 'umami.sessions_daily')?.value, null);
  assert.equal(report.cards.find((x) => x.metric === 'umami.sessions_daily')?.latestValue, 0);
});

test('Matomo imports bind the configured instance and retain absent daily visitors as unknown', async (t) => {
  const config = website('matomo'),
    path = directory(t);
  const base = historyTemplate(config, 'site');
  assert.doesNotMatch(JSON.stringify(base), /STATS_TOKEN|STATS_ADDRESS/);
  const input = {
    ...base,
    ...window,
    data: [
      { date: window.from, nb_pageviews: 8, nb_visits: 3 },
      { date: window.to, nb_pageviews: 12, nb_visits: 8, nb_uniq_visitors: 4 },
    ],
  };
  const load = (value: unknown) => importHistory(config, 'site', value, path, true, now);
  await assert.rejects(
    load({
      ...input,
      source: 'matomo:selfhosted:local@other.example.org:443:12:example.org:/:Europe/Zurich',
    }),
  );
  await assert.rejects(
    load({ ...input, data: [{ ...input.data[0], url: 'https://example.org' }] }),
  );
  assert.equal(existsSync(path), false);
  await load(input);
  const db = new Store(new SqliteDriver(path, { readOnly: true }));
  t.after(() => db.driver.close?.());
  const report = await projectReport(config, db, 'project', window, now);
  assert.equal(report.cards.find((x) => x.metric === 'matomo.pageviews')?.value, 20);
  assert.equal(report.cards.find((x) => x.metric === 'matomo.visits')?.value, 11);
  const visitors = report.cards.find((x) => x.metric === 'matomo.visitors_daily')!;
  assert.equal(visitors.value, null);
  assert.deepEqual(visitors.coverage.missingDays, [window.from]);
  assert.equal((await db.runs())[0]?.requests, 0);
});

test('spreadsheet templates publish source-specific daily metrics and preserve unknown days', async (t) => {
  const matomo = website('matomo');
  const scoped = parseConfig({
    ...matomo,
    resources: [{ ...matomo.resources[0], pathPrefix: '/news,"daily"' }],
  });
  const py = parseConfig({
    ...fixture('npm'),
    resources: [{ id: 'source', provider: 'pypi', package: 'test-lib' }],
  });
  const cases = [
    [py, undefined, 'downloads_without_mirrors', '7', [['pypi.downloads', 7]]],
    [
      fixture('github', { groups: ['clones'], repositoryId: 12 }),
      'clones',
      'clones,unique_cloners',
      '8,4',
      [
        ['github.clones', 8],
        ['github.unique_cloners', 4],
      ],
    ],
    [
      fixture('github', { groups: ['views'] }),
      'views',
      'views,unique_viewers',
      '9,2',
      [
        ['github.unique_viewers', 2],
        ['github.views', 9],
      ],
    ],
    [
      website('plausible'),
      undefined,
      'native_pageviews,native_visitors',
      '13,7',
      [
        ['plausible.pageviews', 13],
        ['plausible.visitors_daily', 7],
      ],
    ],
    [
      website('umami'),
      undefined,
      'pageviews,sessions',
      '9,0',
      [
        ['umami.pageviews', 9],
        ['umami.sessions_daily', 0],
      ],
    ],
    [
      scoped,
      undefined,
      'pageviews,visits,unique_visitors',
      '10,3,',
      [
        ['matomo.pageviews', 10],
        ['matomo.visits', 3],
      ],
    ],
  ] as const;
  for (const [config, group, metrics, counts, expected] of cases) {
    const id = config.resources[0]!.id,
      path = directory(t);
    const template = archiveTemplate(config, id, group, now, {
      format: 'csv',
      from: '2026-10-10',
      to: '2026-10-13',
    });
    assert.ok(template.split('\r\n')[0]!.endsWith('date,' + metrics));
    assert.doesNotMatch(template, /STATS_TOKEN|STATS_ADDRESS|TEST_TOKEN/);
    const csv = template.replace(/2026-10-12,+/, '2026-10-12,' + counts);
    const load = (input: string) =>
      importHistory(config, id, input, path, true, now, { format: 'csv' });
    await assert.rejects(load(template), /at least one/);
    const result = await load(csv);
    assert.deepEqual(result.firstMissingRanges, [
      { from: '2026-10-10', to: '2026-10-11' },
      { from: '2026-10-13', to: '2026-10-13' },
    ]);
    assert.equal(result.publishedDays, 1);
    assert.equal((await load(csv)).matchingDays, 1);
    const store = new Store(new SqliteDriver(path, { readOnly: true }));
    try {
      assert.deepEqual(
        (await store.observations(id, window)).map((o) => [o.metric, o.value]),
        expected,
      );
      const runs = await store.runs();
      assert.equal(runs.length, 1);
      assert.equal(runs[0]?.requests, 0);
      assert.match(runs[0]!.notes.join(' '), /CSV/);
    } finally {
      store.driver.close?.();
    }
  }
});

test('bad spreadsheet rows fail before opening storage and identify a line without echoing cells', async (t) => {
  const config = fixture('github', { repositoryId: 12, groups: ['views'] });
  const path = directory(t);
  const generate = (from: string, to?: string) =>
    archiveTemplate(config, 'source', 'views', now, { format: 'csv', from, to });
  assert.throws(() => generate(window.from));
  assert.throws(() => generate(window.from, '2026-10-14'));
  assert.throws(() => generate('2025-01-01', window.to));
  const header = 'source,calendar,repository_id,date,views,unique_viewers';
  const base = 'github:example/project,day:UTC,12,';
  const prefix = header + '\n' + base + window.from + ',10,4\n';
  const row = base + window.to + ',11,5';
  const load = (input: string) =>
    importHistory(config, 'source', input, path, true, now, { format: 'csv' });
  for (const bad of [
    row.replace('12,', '15,'),
    row.replace('project', 'private-value'),
    row.replace('UTC', 'Europe/Zurich'),
    row.replace(window.to, window.from),
    row.replace(window.to, '2026-02-29'),
    row.replace(window.to, '2026-10-14'),
    row + ',private-value',
    '"' + row,
    ...[
      '1,2',
      '12,',
      ',3',
      '1',
      '-3,1',
      '2.1,1',
      '1e2,0',
      '9007199254740992,1',
      '=private-value,1',
      '"1,000",1',
    ].map((counts) => base + window.to + ',' + counts),
  ])
    await assert.rejects(load(prefix + bad), (error: Error) => {
      assert.match(error.message, /CSV line 3/);
      assert.doesNotMatch(error.message, /private-value/);
      return true;
    });
  await assert.rejects(
    load(prefix.replace('views,unique_viewers', 'clones,unique_cloners')),
    /Enable/,
  );
  await assert.rejects(
    load(prefix.replace('views,unique_viewers', 'unique_viewers,views')),
    /columns/,
  );
  await assert.rejects(load(prefix.replace('12,', '34,')), /pinned/);
  await assert.rejects(load(prefix + '\n'.repeat(5000)), { code: 'ROW_LIMIT' });
  assert.equal(existsSync(path), false);
});
