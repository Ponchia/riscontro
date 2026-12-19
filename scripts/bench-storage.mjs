// Historical replay in two disposable SQLite installations. Both receive
// identical responses. Only one reuses space from old, superseded rows.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { parseConfig } from '../dist/config.js';
import { prepareInstallation, openInstallation } from '../dist/installation.js';
import { compactBatch } from '../dist/compact-batch.js';
import { sync } from '../dist/sync.js';
import { days, defaultRange } from '../dist/time.js';
import { projectReport } from '../dist/report.js';
import { Store } from '../dist/storage/store.js';
import { SqliteDriver } from '../dist/storage/sqlite.js';

const root = await mkdtemp(join(tmpdir(), 'riscontro-growth-'));
const owners = ['retained', 'maintained'];
const resources = [
  { id: 'pkg', provider: 'npm', package: 'example-lib' },
  { id: 'py', provider: 'pypi', package: 'example-lib' },
  { id: 'repo', provider: 'github', repository: 'example/lib', groups: ['repository'] },
  { id: 'image', provider: 'dockerhub', repository: 'example/lib' },
];
const config = parseConfig({
  version: 1,
  resources,
  projects: [
    { id: 'sample', label: 'Example', resources: resources.map(({ id }) => ({ resource: id })) },
  ],
});
let calls = 0;
async function fetcher(input) {
  const url = new URL(input);
  const dayNumber = Number(new Date().toISOString().slice(8, 10));
  calls++;
  switch (url.origin) {
    case 'https://api.npmjs.org': {
      const [start, end] = url.pathname.split('/')[3].split(':');
      const downloads = days({ from: start, to: end }).map((day) => ({
        day,
        downloads: dayNumber,
      }));
      return Response.json({ package: 'example-lib', start, end, downloads });
    }
    case 'https://pypistats.org':
      return Response.json({
        package: 'example-lib',
        type: 'overall_downloads',
        data: days(defaultRange(new Date())).map((date) => ({
          date,
          downloads: dayNumber + 1,
          category: 'without_mirrors',
        })),
      });
    case 'https://api.github.com':
      return Response.json({
        id: 42,
        stargazers_count: dayNumber,
        forks_count: 3,
        open_issues_count: 1,
      });
    case 'https://hub.docker.com':
      return Response.json({
        namespace: 'example',
        name: 'lib',
        pull_count: dayNumber + 50,
        star_count: 4,
      });
    default:
      throw Error('Unexpected origin');
  }
}
async function replay(from, to) {
  for (const id of owners) {
    const { store } = await openInstallation(join(root, id), 'collect');
    try {
      for (let i = from; i < to; i++) {
        mock.timers.setTime(Date.UTC(2023, 0, i + 1, 12));
        const jobs = await sync(
          config,
          store,
          {},
          { dueOnly: true, readyOnly: true, incrementalNpm: true, fetcher },
        );
        assert.equal(jobs.length, 4);
        assert.ok(jobs.every((job) => job.status === 'success' && job.requests === 1));
      }
    } finally {
      store.driver.close();
    }
  }
}
const samples = [];
async function measure(day, phase) {
  const result = await compactBatch(root, owners, { apply: false });
  assert.equal(result.failed, 0);
  assert.equal(result.outcomes[0].active, result.outcomes[1].active);
  assert.equal(result.outcomes[0].active, 7 * day + 26);
  for (const row of result.outcomes) {
    samples.push({
      day,
      phase,
      owner: owners[row.index],
      databaseBytes: row.databaseBytes,
      reusableBytes: row.reusableBytes,
      active: row.active,
      eligible: row.eligible,
    });
  }
}
async function snapshot(id) {
  const { store } = await openInstallation(join(root, id));
  try {
    return await store.export();
  } finally {
    store.driver.close();
  }
}
const window = () => defaultRange(new Date(), 90);
async function report(id) {
  const { store } = await openInstallation(join(root, id));
  try {
    return await projectReport(config, store, 'sample', window(), new Date());
  } finally {
    store.driver.close();
  }
}
mock.timers.enable({ apis: ['Date'], now: Date.UTC(2023, 0, 1, 12) });
try {
  for (const id of owners) await prepareInstallation(root, id, config, true);
  let start = 0;
  for (const day of [30, 90, 365]) {
    await replay(start, day);
    await measure(day, 'before');
    start = day;
  }
  const before = await snapshot('maintained');
  let removed = 0;
  for (let n = 0; n < 10; n++) {
    const pass = await compactBatch(root, ['maintained'], { apply: true });
    assert.equal(pass.failed, 0);
    removed += pass.totals.removed;
    if (!pass.deferred) break;
  }
  assert.equal(removed, 364 * 15);
  assert.deepEqual(await snapshot('maintained'), before);
  await measure(365, 'after');
  await replay(365, 455);
  await measure(455, 'growth');
  assert.equal(calls, 455 * 4 * 2);
  const archive = await snapshot('maintained');
  const restored = new Store(new SqliteDriver(':memory:'));
  try {
    await restored.migrate();
    await restored.import(archive);
    const expected = await report('maintained');
    assert.deepEqual(
      await projectReport(config, restored, 'sample', window(), new Date()),
      expected,
    );
    assert.deepEqual((await report('retained')).cards, expected.cards);
  } finally {
    restored.driver.close();
  }
  console.log(
    JSON.stringify(
      {
        calls,
        removed,
        samples,
        restored: true,
        peakRssMiB: Math.ceil(process.resourceUsage().maxRSS / 1024),
      },
      null,
      2,
    ),
  );
} finally {
  mock.timers.reset();
  await rm(root, { recursive: true, force: true });
}
