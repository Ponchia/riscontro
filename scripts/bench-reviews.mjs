// No installation, provider calls or on-disk database. Build before running.
import assert from 'node:assert/strict';
import { parseConfig } from '../dist/config.js';
import { Store } from '../dist/storage/store.js';
import { SqliteDriver } from '../dist/storage/sqlite.js';
import { portfolio } from '../dist/report.js';
import * as reviews from '../dist/review.js';
import { createHash } from 'node:crypto';

const projects = 100;
const now = new Date('2026-01-01T10:00:00Z');
const ids = Array.from({ length: projects }, (_, i) => 'package-' + i);
const config = parseConfig({
  version: 1,
  demo: true,
  connections: [],
  resources: ids.map((id) => ({ id, provider: 'npm', package: id })),
  projects: ids.map((id) => ({ id, label: id, resources: [{ resource: id }] })),
});
const driver = new SqliteDriver(':memory:');
const store = new Store(driver);
await store.migrate();
await store.register(config, now);
// Each daily refresh has one published day. Setup is outside the timing.
driver.database.exec(`
 CREATE TEMP TABLE dates AS WITH RECURSIVE d(day) AS (
   SELECT '2025-01-01' UNION ALL SELECT date(day,'+1 day') FROM d WHERE day<'2025-12-31'
 ) SELECT day FROM d;
 INSERT INTO runs(id,resource_id,group_id,from_day,to_day,status,started_at,finished_at,rows_count,requests_count,completeness)
 SELECT id||day,id,'downloads',day,day,'success',day||'T12:00:00.000Z',day||'T12:00:01.000Z',1,1,'complete' FROM resources CROSS JOIN dates;
 INSERT INTO partitions SELECT resource_id,group_id,to_day,id FROM runs;
 INSERT INTO observations SELECT id,'daily',resource_id,group_id,to_day,'npm.downloads',from_day,to_day,'UTC','daily','{}',CAST(substr(to_day,9) AS INTEGER),NULL,NULL,'observed','npm-download-counts-v1' FROM runs;
`);
let trips = 0,
  statements = 0;
const counted = new Store({
  async all(s) {
    trips++;
    statements++;
    return driver.all(s);
  },
  async readBatch(s) {
    trips++;
    statements += s.length;
    return driver.readBatch(s);
  },
  async batch() {
    throw Error('Unexpected write');
  },
});
const window = { from: '2025-12-02', to: '2025-12-31' };
const run = async () =>
  reviews.readOwnerReview
    ? reviews.readOwnerReview(config, counted, window, now)
    : reviews.ownerReview(await portfolio(config, counted, window, now));
const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const reference = await run();
assert.equal(reference.projects.length, projects);
assert.equal(reference.totals.withSupportedChange, projects);
const fingerprint = hash(reference);
const elapsed = [],
  cpu = [];
for (let i = 0; i < 7; i++) {
  trips = 0;
  statements = 0;
  const start = performance.now(),
    before = process.cpuUsage();
  const result = await run();
  const used = process.cpuUsage(before);
  elapsed.push(performance.now() - start);
  cpu.push((used.user + used.system) / 1000);
  assert.equal(hash(result), fingerprint);
}
const median = (values) => Math.round(values.sort((a, b) => a - b)[3] * 10) / 10;
const selected = config.resources.map((resource) => ({ resource, group: 'downloads' }));
const allHeads = await store.regularRunHeads();
assert.equal(allHeads.successful.length, projects);
const scan = [],
  indexed = [];
for (let i = 0; i < 7; i++) {
  for (const times of i % 2 ? [scan, indexed] : [indexed, scan]) {
    const start = performance.now();
    const result = await (times === scan
      ? store.regularRunHeads()
      : store.schedulingHeads(selected));
    times.push(performance.now() - start);
    assert.deepEqual(result, allHeads);
  }
}
console.log(
  JSON.stringify({
    projects,
    runs: 365 * projects,
    statements,
    trips,
    medianMs: median(elapsed),
    medianCpuMs: median(cpu),
    schedulerScanMs: median(scan),
    schedulerIndexedMs: median(indexed),
    peakProcessMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    fingerprint,
  }),
);
driver.close();
