// Compare identical synthetic installations on consecutive days. No network,
// environment credentials, persistent schedules or customer data.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock } from 'node:test';
import { parseConfig } from '../dist/config.js';
import { prepareInstallation, openInstallation } from '../dist/installation.js';
import { collectBatch } from '../dist/collect-batch.js';
import { days, defaultRange } from '../dist/time.js';

const count = Number(process.argv[2] ?? 100);
assert.ok(
  Number.isInteger(count) && count >= 1 && count <= 1000,
  'Choose 1–1000 synthetic installations',
);
const owners = Array.from({ length: count }, (_, i) => 'owner-' + i);
const packages = Number(process.argv[3] ?? count);
assert.ok(
  Number.isInteger(packages) && packages >= 1 && packages <= count,
  'Choose 1 to count distinct packages',
);
// Adjacent installations track the same public source. Keep all other
// identifiers, store writes and validation independent.
const packageIndex = (i) => Math.floor((i * packages) / count);
const policy = {
  sharePublicReads: process.argv[3] !== undefined,
  owners,
  maxJobs: count,
  requestsPerOwner: 2,
  requestsPerDay: count * 2,
  providers: { npm: count * 2 },
};
const root = await mkdtemp(join(tmpdir(), 'riscontro-round-'));
const metrics = [];
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-05T12:00:00Z') });
try {
  for (const [i, id] of owners.entries()) {
    await prepareInstallation(
      root,
      id,
      parseConfig({
        version: 1,
        resources: [{ id: 'pkg', provider: 'npm', package: owners[packageIndex(i)] }],
        projects: [{ id: 'project', label: id, resources: [{ resource: 'pkg' }] }],
      }),
      true,
    );
  }
  async function measure(phase, buckets) {
    let calls = 0,
      bytes = 0;
    const start = performance.now(),
      cpu = process.cpuUsage();
    const pass = await collectBatch(root, policy, {
      apply: true,
      fetcher: async (url) => {
        const [, start, end, name] = url.match(
          /^https:\/\/api\.npmjs\.org\/downloads\/range\/([\d-]+):([\d-]+)\/(owner-\d+)$/,
        );
        assert.equal(name, owners[calls++]);
        const downloads = days({ from: start, to: end }).map((day) => ({
          day,
          downloads: calls + buckets,
        }));
        assert.equal(downloads.length, buckets);
        const body = JSON.stringify({ package: name, start, end, downloads });
        bytes += Buffer.byteLength(body);
        return new Response(body);
      },
    });
    const spent = process.cpuUsage(cpu);
    const rows = pass.outcomes.reduce((n, x) => n + (x.rows ?? 0), 0);
    assert.equal(pass.failed, 0);
    assert.equal(pass.requests, buckets ? packages : 0);
    assert.equal(pass.reusedRequests, buckets ? count - packages : 0);
    assert.equal(calls, pass.requests);
    assert.equal(rows, count * buckets);
    assert.equal(pass.outcomes.length, count);
    assert.ok(pass.outcomes.every((x) => x.status === (buckets ? 'success' : 'current')));
    metrics.push({
      phase,
      calls,
      reusedRequests: pass.reusedRequests,
      rows,
      fixtureBytes: bytes,
      elapsedMs: Math.round(performance.now() - start),
      cpuMs: Math.round((spent.user + spent.system) / 1000),
    });
  }
  await measure('initial', 14);
  await measure('already current', 0);
  mock.timers.tick(86400000);
  await measure('next day', 3);
  const window = defaultRange(new Date(), 15);
  for (const [i, id] of owners.entries()) {
    const { store } = await openInstallation(join(root, id));
    try {
      const rows = await store.observations('pkg', window);
      assert.deepEqual(
        rows.map((row) => row.value),
        [...Array(12).fill(packageIndex(i) + 15), ...Array(3).fill(packageIndex(i) + 4)],
      );
    } finally {
      store.driver.close();
    }
  }
  console.log(
    JSON.stringify(
      {
        installations: count,
        packages,
        metrics,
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
