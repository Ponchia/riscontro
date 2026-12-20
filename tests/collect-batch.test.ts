import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdtemp, readdir, rm, symlink, unlink, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { collectBatch } from '../src/collect-batch.js';
import { parseConfig } from '../src/config.js';
import { PublicReadPool } from '../src/public-reads.js';
import { openInstallation, prepareInstallation } from '../src/installation.js';
import { dateInZone, days, defaultRange } from '../src/time.js';
import type { Fetcher } from '../src/http.js';
import { fixture } from './helpers.js';

async function setup(t: TestContext, owners = ['alpha', 'beta']) {
  const root = await mkdtemp(join(tmpdir(), 'riscontro-round-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const id of owners)
    await prepareInstallation(root, id, fixture('npm', { package: id }), true);
  const input = {
    owners,
    maxJobs: 10,
    requestsPerOwner: 4,
    requestsPerDay: 12,
    providers: { npm: 10 },
  };
  return { root, input };
}

function response(url: string, count = 5, partial = false) {
  const [, start, end, name] = url.match(
    /^https:\/\/api\.npmjs\.org\/downloads\/range\/([\d-]+):([\d-]+)\/([a-z]+)$/,
  )!;
  const dates = days({ from: start!, to: end! });
  return Response.json({
    package: name,
    start,
    end,
    downloads: dates.slice(partial ? 1 : 0).map((day) => ({ day, downloads: count })),
  });
}
const fetcher: Fetcher = async (url) => response(String(url));

test('preview, restart, round robin and UTC limits share no owner credentials or private output', async (t) => {
  const { root, input } = await setup(t, ['alpha', 'beta', 'gamma']);
  const policy = { ...input, requestsPerDay: 2, maxJobs: 1 };
  const now = new Date();
  const clock = () => now;
  let calls = 0;
  const options = {
    apply: true,
    clock,
    fetcher: async (url: RequestInfo | URL) => {
      calls++;
      return response(String(url));
    },
  };
  await unlink(join(root, 'alpha', 'dashboard.env'));
  const preview = await collectBatch(root, policy, { ...options, apply: false });
  assert.equal(preview.outcomes[0]?.days, 14);
  assert.equal(calls, 0);
  assert.deepEqual((await readdir(root)).sort(), input.owners);
  for (const index of [0, 1]) {
    const pass = await collectBatch(root, policy, options);
    assert.equal(pass.failed, 0);
    assert.equal(pass.outcomes[0]?.index, index);
    assert.doesNotMatch(JSON.stringify(pass), /alpha|beta|gamma|https:/);
  }
  assert.equal((await collectBatch(root, policy, options)).unvisited, 3);
  assert.equal(calls, 2);
  now.setUTCDate(now.getUTCDate() + 1);
  assert.equal((await collectBatch(root, policy, options)).outcomes[0]?.index, 2);
  assert.equal(calls, 3);
  await assert.rejects(
    collectBatch(root, policy, { ...options, clock: () => new Date(0) }),
    /clock moved back/,
  );
});

test('one running pass, retries charged before fetch and a provider pause that survives restart', async (t) => {
  const { root, input } = await setup(t);
  let requests = 0,
    overlap = false;
  const now = new Date();
  const options = {
    apply: true,
    clock: () => now,
    fetcher: async () => {
      requests++;
      if (requests === 1) {
        await assert.rejects(
          collectBatch(root, input, { apply: true, fetcher }),
          /pass is already active/,
        );
        overlap = true;
        return new Response(null, { status: 502 });
      }
      return new Response(null, { status: 429, headers: { 'retry-after': '10800' } });
    },
  };
  const result = await collectBatch(root, input, options);
  assert.ok(overlap);
  assert.equal(result.requests, 2);
  assert.equal(result.providers[0]?.remaining, 8);
  assert.equal(result.outcomes[0]?.code, 'RATE_LIMIT');
  assert.equal(result.outcomes[1]?.status, 'deferred');
  now.setTime(now.getTime() + 2 * 3600000);
  assert.equal((await collectBatch(root, input, options)).attempted, 0);
  assert.equal(requests, 2);
  now.setTime(now.getTime() + 2 * 3600000);
  assert.equal((await collectBatch(root, input, { ...options, fetcher })).outcomes[0]?.index, 1);
});

test('owner and provider limits stop retries and leave other providers eligible without grants', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-05T12:00:00Z') });
  const { root, input } = await setup(t);
  await prepareInstallation(
    root,
    'repo',
    fixture('github', { groups: ['repository', 'views'] }),
    true,
  );
  const policy = {
    ...input,
    owners: [...input.owners, 'repo'],
    requestsPerOwner: 1,
    providers: { npm: 1, github: 5 },
  };
  const calls: string[] = [];
  const pass = await collectBatch(root, policy, {
    apply: true,
    fetcher: async (url, init) => {
      assert.equal(new Headers(init?.headers).get('authorization'), null);
      calls.push(String(url));
      return new URL(String(url)).origin === 'https://api.github.com'
        ? Response.json({ id: 1, stargazers_count: 3, forks_count: 2, open_issues_count: 1 })
        : new Response(null, { status: 503 });
    },
  });
  assert.deepEqual(
    pass.outcomes.map((x) => x.status),
    ['failed', 'deferred', 'success'],
  );
  assert.equal(calls.length, 2);
  assert.equal(pass.requests, 2);
  const preview = await collectBatch(
    root,
    { ...policy, providers: { npm: 10, github: 5 } },
    { apply: false },
  );
  assert.equal(preview.outcomes.find((x) => x.index === 2)?.status, 'current');
  assert.equal(preview.outcomes.find((x) => x.index === 1)?.status, 'ready');
  assert.equal(preview.outcomes.find((x) => x.index === 0)?.status, 'waiting');
  const later = await collectBatch(
    root,
    { ...policy, providers: { npm: 10, github: 5 } },
    { apply: false, clock: () => new Date(Date.now() + 7 * 3600000) },
  );
  assert.equal(later.outcomes.find((x) => x.index === 0)?.status, 'deferred');
  const tomorrow = await collectBatch(root, policy, {
    apply: false,
    clock: () => new Date(Date.now() + 90000000),
  });
  assert.equal(tomorrow.outcomes[0]?.index, 1);
  assert.equal(tomorrow.outcomes[0]?.status, 'ready');
});

test('incremental npm refresh revises overlap, preserves older data and rejects missing published days', async (t) => {
  const { root, input } = await setup(t, ['alpha']);
  const now = new Date(dateInZone(new Date()) + 'T12:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
  const options = { apply: true, fetcher };
  const first = await collectBatch(root, input, options);
  assert.equal(first.outcomes[0]?.rows, 14);
  assert.equal((await collectBatch(root, input, options)).requests, 0);
  t.mock.timers.tick(86400000);
  const second = await collectBatch(root, input, {
    ...options,
    fetcher: async (url) => response(String(url), 8),
  });
  assert.equal(second.outcomes[0]?.rows, 3);
  t.mock.timers.tick(86400000);
  const partial = await collectBatch(root, input, {
    ...options,
    fetcher: async (url) => response(String(url), 10, true),
  });
  assert.equal(partial.failed, 1);
  const { store } = await openInstallation(join(root, 'alpha'));
  try {
    const rows = await store.observations('source', defaultRange(new Date(), 16));
    assert.deepEqual(
      rows.map((row) => row.value),
      [...Array(12).fill(5), 8, 8, 8],
    );
  } finally {
    store.driver.close?.();
  }
  t.mock.timers.tick(3600000);
  assert.equal((await collectBatch(root, input, options)).outcomes[0]?.days, 3);
});

test('strict policy and private paths fail closed and one broken owner does not block the rest', async (t) => {
  const { root, input } = await setup(t);
  for (const bad of [
    { owners: ['alpha', 'alpha'] },
    { owners: ['../alpha'] },
    { providers: {} },
    { providers: { cloudflare: 1 } },
    { requestsPerDay: 0 },
    { maxJobs: 1.5 },
    { token: 'invalid' },
  ])
    await assert.rejects(
      collectBatch(root, { ...input, ...bad }, { apply: true, fetcher }),
      /Expected distinct/,
    );
  await symlink(join(root, 'alpha'), join(root, 'linked'), 'dir');
  const result = await collectBatch(
    root,
    { ...input, owners: ['linked', 'absent', 'beta'] },
    { apply: true, fetcher },
  );
  assert.deepEqual(
    result.outcomes.map((x) => x.status),
    ['failed', 'failed', 'success'],
  );
  assert.doesNotMatch(JSON.stringify(result), /linked|absent|beta/);
  await symlink(join(root, 'alpha', 'riscontro.config.json'), join(root, '.collection.db-wal'));
  await assert.rejects(
    collectBatch(root, input, { apply: true, fetcher }),
    /private installation path/,
  );
});

test('one paid anonymous read can serve identical public jobs after quota exhaustion, with independent publications', async (t) => {
  const { root, input } = await setup(t, ['alpha']);
  const config = fixture('npm', { package: 'alpha' });
  await prepareInstallation(root, 'second', config, true);
  await prepareInstallation(
    root,
    'short',
    parseConfig({ ...config, settings: { ...config.settings, lookbackDays: 3 } }),
    true,
  );
  await prepareInstallation(root, 'other', fixture('npm', { package: 'other' }), true);
  const policy = {
    ...input,
    owners: ['alpha', 'short', 'second', 'other'],
    requestsPerDay: 1,
    providers: { npm: 1 },
    sharePublicReads: true,
  };
  let calls = 0;
  const options = {
    apply: true,
    fetcher: async (url: RequestInfo | URL) => {
      calls++;
      return response(String(url));
    },
  };
  const preview = await collectBatch(root, policy, { ...options, apply: false });
  assert.equal(preview.requests, 0);
  assert.equal(preview.reusedRequests, 0);
  const pass = await collectBatch(root, policy, options);
  assert.equal(calls, 1);
  assert.equal(pass.reusedRequests, 1);
  assert.equal(pass.remaining, 0);
  assert.deepEqual(
    pass.outcomes.map((x) => x.status),
    ['success', 'deferred', 'success', 'deferred'],
  );
  assert.doesNotMatch(JSON.stringify(pass), /alpha|second|https:/);
  const ids = new Set();
  for (const [owner, requests] of [
    ['alpha', 1],
    ['second', 0],
  ] as const) {
    const { store } = await openInstallation(join(root, owner));
    try {
      const run = (await store.runs())[0]!;
      ids.add(run.id);
      assert.equal(run.requests, requests);
      assert.equal(run.rows, 14);
    } finally {
      store.driver.close?.();
    }
  }
  assert.equal(ids.size, 2);
  assert.equal((await collectBatch(root, policy, options)).unvisited, 4);
});

test('public sharing is opt-in, expires, and never records failed, restricted or oversized results', async (t) => {
  const { root, input } = await setup(t, []);
  for (const kind of [
    'off',
    'expired',
    'private',
    'cookie',
    'no-store',
    'max-age=0',
    's-maxage=0',
    'large',
    'invalid',
  ]) {
    const owners = ['left-' + kind.replace('=', '-'), 'right-' + kind.replace('=', '-')];
    for (const id of owners)
      await prepareInstallation(root, id, fixture('npm', { package: 'same' }), true);
    let calls = 0;
    const time = new Date('2026-10-12T12:00:00Z');
    const pass = await collectBatch(
      root,
      {
        ...input,
        owners,
        providers: { npm: 50 },
        requestsPerDay: 50,
        sharePublicReads: kind !== 'off',
      },
      {
        apply: true,
        clock: () => time,
        fetcher: async (url) => {
          calls++;
          const res = response(String(url));
          if (calls > 1) return res;
          if (kind === 'expired') time.setTime(time.getTime() + 61000);
          if (kind === 'private' || kind === 'no-store' || kind.endsWith('=0'))
            res.headers.set('cache-control', kind);
          if (kind === 'cookie') res.headers.set('set-cookie', 'fixture=ignore');
          if (kind === 'invalid') return Response.json({ package: 'different' });
          if (kind === 'large') return new Response((await res.text()) + ' '.repeat(524288));
          return res;
        },
      },
    );
    assert.equal(calls, 2, kind);
    assert.equal(pass.failed, kind === 'invalid' ? 1 : 0, kind);
    assert.equal(pass.reusedRequests, 0, kind);
  }
});

test('matching GitHub release pages are validated for each owner and annotations use local IDs', async (t) => {
  const { root, input } = await setup(t, []);
  const owners = ['first', 'second', 'small'];
  for (const id of owners) {
    const config = fixture('github', { groups: ['releases'], repositoryId: 42 });
    await prepareInstallation(
      root,
      id,
      parseConfig({
        ...config,
        settings: { ...config.settings, maxRows: id === 'small' ? 10 : 100 },
        resources: [{ ...config.resources[0], id }],
        projects: [{ id: 'project', label: 'Example', resources: [{ resource: id }] }],
      }),
      true,
    );
  }
  const pass = await collectBatch(
    root,
    { ...input, owners, providers: { github: 2 }, sharePublicReads: true },
    {
      apply: true,
      fetcher: async (value, init) => {
        const url = new URL(String(value));
        assert.equal(url.origin, 'https://api.github.com');
        assert.equal(new Headers(init?.headers).get('authorization'), null);
        return Response.json(
          url.pathname.endsWith('/releases')
            ? Array.from({ length: 11 }, (_, n) => ({
                id: n,
                published_at: '2025-01-02T00:00:00Z',
                tag_name: 'v' + n,
                assets: [],
                html_url: 'https://github.com/example/project/releases/tag/v' + n,
              }))
            : { id: 42 },
        );
      },
    },
  );
  assert.equal(pass.requests, 2);
  assert.equal(pass.reusedRequests, 4);
  assert.deepEqual(
    pass.outcomes.map((x) => x.status),
    ['success', 'success', 'failed'],
  );
  assert.equal(pass.outcomes[2]?.code, 'ROW_LIMIT');
  for (const id of owners) {
    const { store } = await openInstallation(join(root, id));
    try {
      const rows = await store.annotations([id], { from: '2025-01-01', to: '2025-01-03' });
      assert.equal(rows.length, id === 'small' ? 0 : 11);
      assert.ok(
        rows.every((row) => row.resourceId === id && row.id.startsWith('gh-release:' + id + ':')),
      );
    } finally {
      store.driver.close?.();
    }
  }
});

test('public read pool rejects credential headers, never substitutes a different request and evicts old pages', () => {
  const pool = new PublicReadPool(() => new Date(0));
  const url = 'https://api.github.com/repos/example/project';
  const record = (key: string, init: RequestInit = {}) => {
    const job = pool.start(key);
    job.record(url, init, Response.json({}), new Uint8Array([123, 125]));
    pool.publish(key, job);
  };
  record('blocked', { headers: { authorization: 'synthetic' } });
  assert.equal(pool.size, 0);
  record('first');
  assert.throws(() => pool.start('first').replay(url + '/releases', {}), /request changed/);
  assert.throws(
    () => pool.start('first').replay(url, { headers: { cookie: 'fixture' } }),
    /request changed/,
  );
  for (let i = 0; i < 128; i++) record('job' + i);
  assert.equal(pool.size, 128);
  assert.equal(pool.start('first').replaying, false);
});

test('managed readers accept an intact old layout and never mix two generations', async (t) => {
  const { root } = await setup(t);
  const dir = join(root, 'alpha');
  await rename(join(dir, 'riscontro.config.json'), join(dir, 'pulse.config.json'));
  await assert.rejects(openInstallation(dir), { code: 'CONFIG' });
  await rename(join(dir, 'data', 'riscontro.db'), join(dir, 'data', 'pulse.db'));
  const { store } = await openInstallation(dir);
  try {
    assert.equal((await store.getConfig())?.projects[0]?.id, 'project');
  } finally {
    store.driver.close?.();
  }
});
