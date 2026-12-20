import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startServer } from '../src/server.js';
import { fixture, database, publish, sample, window } from './helpers.js';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage/store.js';
import { SqliteDriver } from '../src/storage/sqlite.js';
import { prepareInstallation, rotateDashboardKey, dashboardKey } from '../src/installation.js';
import { checkPilot, startPilotServer } from '../src/pilot-server.js';

const token = 'portable-server-test-strong-token-0123456789';

function call(
  port: number,
  host: string,
  path = '/health',
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: options.method ?? 'GET',
        headers: { Host: host, ...(options.headers ?? {}) },
      },
      (res) => {
        const buffers: Buffer[] = [];
        res.on('data', (x: Buffer) => buffers.push(x));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(buffers).toString('utf8'),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

test('pilot host routing, session separation, credential rotation and hot removal use real HTTP', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'riscontro-http-'));
  const manifest = join(root, 'pilot.routes.json');
  const routes = ['a', 'b'].map((id) => ({ id, origin: 'https://' + id + '.example.invalid' }));
  const keyFile = (id: string) => join(root, id, 'dashboard.env');
  const keys: string[] = [];
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [index, { id }] of routes.entries()) {
    const config = fixture('github', { groups: ['views'] });
    config.demo = true;
    config.projects[0]!.label = 'Studio ' + id;
    await prepareInstallation(root, id, config, true);
    const driver = new SqliteDriver(join(root, id, 'data', 'riscontro.db'));
    try {
      await publish(new Store(driver), config, [
        sample(window.from, 17 + index),
        sample(window.to, 0),
      ]);
    } finally {
      driver.close();
    }
    keys.push((await readFile(keyFile(id), 'utf8')).trim().split('=')[1]!);
  }
  await writeFile(manifest, JSON.stringify(routes));
  assert.deepEqual(await checkPilot(root, manifest), { installations: 2, checked: true });
  const { server, reload } = await startPilotServer(root, manifest, 0);
  const { port, address } = server.address() as AddressInfo;
  const a = 'a.example.invalid',
    b = 'b.example.invalid';
  const report = '/api/v1/projects/project/report?from=' + window.from + '&to=' + window.to;
  const bearer = (credential: string) => ({ headers: { Authorization: 'Bearer ' + credential } });
  try {
    assert.equal(address, '127.0.0.1');
    assert.equal(
      (await call(port, 'unknown.example.invalid', report, bearer(keys[0]!))).status,
      403,
    );
    assert.equal(
      (
        await call(port, a, report, {
          headers: { 'X-Forwarded-Host': b, Authorization: 'Bearer ' + keys[1]! },
        })
      ).status,
      401,
    );
    assert.equal((await call(port, b, report, bearer(keys[0]!))).status, 401);
    const health = await call(port, a, '/api/v1/health', bearer(keys[0]!));
    const job = JSON.parse(health.body).resources[0];
    assert.equal(job.credentials.method, 'external');
    assert.equal(job.credentials.available, null);
    assert.notEqual(job.status, 'credentials_missing');
    assert.doesNotMatch(health.body, /TEST_TOKEN/);
    const pair = await Promise.all([
      call(port, a, report, bearer(keys[0]!)),
      call(port, b, report, bearer(keys[1]!)),
    ]);
    for (const [index, res] of pair.entries()) {
      assert.equal(res.status, 200);
      const data = JSON.parse(res.body);
      assert.equal(data.project.label, 'Studio ' + routes[index]!.id);
      assert.equal(
        data.cards.find((c: { metric: string }) => c.metric === 'github.views').value,
        17 + index,
      );
      assert.equal(res.headers['cache-control'], 'no-store');
    }
    const login = (origin: string) =>
      call(port, a, '/login', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: keys[0]! }).toString(),
      });
    assert.equal((await login(routes[1]!.origin)).status, 403);
    const session = await login(routes[0]!.origin);
    assert.equal(session.status, 303);
    const setCookie = String(session.headers['set-cookie']);
    assert.ok(
      setCookie.includes('Secure') &&
        setCookie.includes('HttpOnly') &&
        !setCookie.includes('Domain='),
    );
    const cookie = { headers: { Cookie: setCookie.split(';')[0]! } };
    assert.equal((await call(port, a, report, cookie)).status, 200);
    assert.equal((await call(port, b, report, cookie)).status, 401);
    assert.equal((await call(port, a, '/mcp', { ...cookie, method: 'POST' })).status, 401);
    await writeFile(
      manifest,
      JSON.stringify([routes[0], { ...routes[1], origin: routes[0]!.origin }]),
    );
    await assert.rejects(reload(), { code: 'CONFLICT' });
    assert.equal((await call(port, b, report, bearer(keys[1]!))).status, 200);
    await writeFile(
      manifest,
      JSON.stringify([{ ...routes[0], origin: 'https://moved.example.invalid' }, routes[1]]),
    );
    await assert.rejects(reload(), { code: 'CONFLICT' });
    await writeFile(manifest, JSON.stringify(routes));
    await writeFile(keyFile('a'), 'PULSE_API_TOKEN=' + keys[1] + '\n');
    await assert.rejects(reload(), { code: 'CONFLICT' });
    assert.equal((await call(port, a, report, cookie)).status, 503);
    await rotateDashboardKey(root, 'a', true);
    const replacement = await dashboardKey(join(root, 'a'));
    assert.equal((await call(port, a, report, cookie)).status, 503);
    await reload();
    assert.equal((await call(port, a, report, cookie)).status, 401);
    assert.equal((await call(port, a, report, bearer(replacement))).status, 200);
    await writeFile(manifest, JSON.stringify([routes[1]]));
    assert.equal(await reload(), 1);
    assert.equal((await call(port, a, report, bearer(replacement))).status, 403);
    const configPath = join(root, 'b', 'riscontro.config.json');
    await writeFile(configPath, '{}');
    await assert.rejects(checkPilot(root, manifest), { code: 'CONFIG' });
    assert.equal((await call(port, b, report)).status, 401);
    assert.equal((await call(port, b, report, bearer(keys[1]!))).status, 503);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('pilot reserves at most four database reads per owner and releases slots on completion', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'riscontro-slots-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'routes.json');
  await writeFile(file, JSON.stringify([{ id: 'demo', origin: 'https://demo.example.invalid' }]));
  await prepareInstallation(root, 'demo', fixture('npm'), true);
  const key = (await readFile(join(root, 'demo', 'dashboard.env'), 'utf8')).trim().split('=')[1]!;
  const { server } = await startPilotServer(root, file, 0);
  const request = () =>
    call((server.address() as AddressInfo).port, 'demo.example.invalid', '/api/v1/projects', {
      headers: { authorization: 'Bearer ' + key },
    });
  let release!: () => void, signal!: () => void;
  const blocked = new Promise<void>((r) => {
    release = r;
  });
  const ready = new Promise<void>((r) => {
    signal = r;
  });
  const timeout = setTimeout(() => {
    release();
    signal();
  }, 5000);
  const original = Store.prototype.getConfig;
  let started = 0;
  t.mock.method(Store.prototype, 'getConfig', async function (this: Store) {
    if (++started === 4) signal();
    await blocked;
    return original.call(this);
  });
  const running = Promise.all(Array.from({ length: 4 }, request));
  try {
    await ready;
    const busy = await request();
    assert.equal(busy.status, 503);
    assert.equal(busy.headers['retry-after'], '2');
    release();
    assert.ok((await running).every((x) => x.status === 200));
    assert.equal((await request()).status, 200);
  } finally {
    clearTimeout(timeout);
    release();
    await running;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
test('wildcard listener is opt-in and rejects invalid origins and tokens before binding', async () => {
  const config = fixture('npm');
  const store = await database(config);
  try {
    await assert.rejects(
      startServer(config, store, {}, { host: '0.0.0.0', token }),
      /HTTPS public origin/,
    );
    await assert.rejects(
      startServer(
        config,
        store,
        {},
        { host: '0.0.0.0', publicOrigin: 'http://pulse.example.test', token },
      ),
      /external HTTPS origin/,
    );
    await assert.rejects(
      startServer(
        config,
        store,
        {},
        { host: '0.0.0.0', publicOrigin: 'https://pulse.example.test/', token: 'short' },
      ),
      /RISCONTRO_API_TOKEN/,
    );
    await assert.rejects(
      startServer(
        config,
        store,
        {},
        { host: '192.0.2.3', publicOrigin: 'https://pulse.example.test/', token },
      ),
      /Server bind host/,
    );
  } finally {
    store.driver.close?.();
  }
});

test('reverse-proxy mode pins HTTPS authority, signed sessions and same-origin writes', async () => {
  const config = fixture('npm');
  const store = await database(config);
  const server = await startServer(
    config,
    store,
    {},
    {
      host: '0.0.0.0',
      port: 0,
      publicOrigin: 'https://pulse.example.test',
      token,
    },
  );
  try {
    const addr = server.address() as AddressInfo;
    const port = addr.port;
    assert.equal((await call(port, 'pulse.example.test')).status, 200);
    assert.equal((await call(port, 'wrong.example.test')).status, 403);
    assert.equal(
      (
        await call(port, 'wrong.example.test', '/', {
          headers: { 'x-forwarded-host': 'pulse.example.test' },
        })
      ).status,
      403,
    );
    assert.equal((await call(port, 'pulse.example.test', '//evil.invalid/')).status, 403);
    assert.equal((await call(port, 'pulse.example.test', '/api/v1/projects')).status, 401);
    const body = new URLSearchParams({ token }).toString();
    const login = await call(port, 'pulse.example.test', '/login', {
      method: 'POST',
      headers: {
        Origin: 'https://pulse.example.test',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': String(Buffer.byteLength(body)),
      },
      body,
    });
    assert.equal(login.status, 303);
    assert.match(String(login.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
    assert.match(String(login.headers['set-cookie']), /; Secure/);
    assert.equal(
      (
        await call(port, 'pulse.example.test', '/login', {
          method: 'POST',
          headers: {
            Origin: 'https://evil.example.test',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body,
        })
      ).status,
      403,
    );
    const session = String(login.headers['set-cookie']).split(';', 1)[0]!;
    const protectedData = await call(port, 'pulse.example.test', '/api/v1/projects', {
      headers: { Cookie: session },
    });
    assert.equal(protectedData.status, 200);
    assert.match(protectedData.body, /Example project/);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    store.driver.close?.();
  }
});
