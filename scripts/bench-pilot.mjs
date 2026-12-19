// End-to-end synthetic rehearsal. No live credentials, DNS lookups, public
// listener or installed Caddy configuration. All inputs are generated here.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { request } from 'node:https';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../dist/config.js';
import { prepareInstallation } from '../dist/installation.js';
import { checkPilot, startPilotServer } from '../dist/pilot-server.js';
import { Store } from '../dist/storage/store.js';
import { SqliteDriver } from '../dist/storage/sqlite.js';
import { collected, entry } from '../dist/collectors/context.js';
import { days } from '../dist/time.js';

const count = Number(process.argv[2] ?? 100);
assert.ok(
  Number.isInteger(count) && count >= 2 && count <= 1000,
  'Choose 2–1000 synthetic installations',
);
const root = await mkdtemp(join(tmpdir(), 'riscontro-https-'));
const manifest = join(root, 'pilot.routes.json');
const routes = Array.from({ length: count }, (_, i) => ({
  id: 'owner-' + i,
  origin: 'https://owner-' + i + '.pilot.example.test',
}));
const credentials = [];
const window = { from: '2025-11-01', to: '2026-01-04' };
const dbPath = (id) => join(root, id, 'data', 'pulse.db');
let server, proxy;
try {
  for (const [index, { id }] of routes.entries()) {
    const config = parseConfig({
      version: 1,
      demo: true,
      resources: [{ id: 'pkg', provider: 'npm', package: id }],
      projects: [{ id: 'project', label: id, resources: [{ resource: 'pkg' }] }],
    });
    await prepareInstallation(root, id, config, true);
    const driver = new SqliteDriver(dbPath(id));
    try {
      const store = new Store(driver),
        resource = config.resources[0],
        now = new Date('2026-01-05T12:00:00Z');
      assert.ok(await store.acquire('pkg:downloads', 'fixture'));
      const run = await store.begin(resource, 'downloads', window, now);
      const rows = days(window).map((d) => entry('npm.downloads', d, index + 1));
      await store.publish(
        run,
        resource,
        'downloads',
        collected(window, rows),
        'pkg:downloads',
        'fixture',
        0,
        now,
        500,
      );
      await store.release('pkg:downloads', 'fixture');
    } finally {
      driver.close();
    }
    credentials.push(
      (await readFile(join(root, id, 'dashboard.env'), 'utf8')).trim().split('=')[1],
    );
  }
  await writeFile(manifest, JSON.stringify(routes), { mode: 0o600 });
  assert.equal((await checkPilot(root, manifest)).installations, count);
  ({ server } = await startPilotServer(root, manifest, 0));
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  probe.close();
  await once(probe, 'close');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=*.pilot.example.test',
      '-addext',
      'subjectAltName=DNS:*.pilot.example.test',
      '-keyout',
      'test.key',
      '-out',
      'test.crt',
    ],
    { cwd: root, stdio: 'ignore' },
  );
  const ca = await readFile(join(root, 'test.crt'));
  await writeFile(
    join(root, 'Caddyfile'),
    `{
  admin off
  auto_https off
}
https://*.pilot.example.test:${port} {
  bind 127.0.0.1
  tls test.crt test.key
  reverse_proxy 127.0.0.1:${server.address().port} {
    header_up Host {host}
  }
}
`,
  );
  proxy = spawn('caddy', ['run', '--config', 'Caddyfile', '--adapter', 'caddyfile'], {
    cwd: root,
    env: { PATH: process.env.PATH, HOME: root, XDG_CONFIG_HOME: root, XDG_DATA_HOME: root },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Local Caddy did not start')), 10000);
    const finish = (error) => {
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    proxy.once('error', finish);
    proxy.once('exit', () => finish(Error('Local Caddy exited')));
    let logs = '';
    proxy.stderr.on('data', (data) => {
      logs = (logs + data).slice(-4096);
      if (logs.includes('serving initial configuration')) finish();
    });
  });
  function get(index, path, headers, body) {
    const { origin } = routes[index],
      host = new URL(origin).hostname;
    return new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: '127.0.0.1',
          servername: host,
          ca,
          port,
          agent: false,
          path,
          method: body ? 'POST' : 'GET',
          headers: { Host: host, Origin: origin, ...headers },
          timeout: 15000,
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            text += chunk;
          });
          res.on('error', reject);
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
        },
      );
      req.on('timeout', () => req.destroy(Error('Local HTTPS timeout')));
      req.on('error', reject);
      req.end(body);
    });
  }
  const report = '/api/v1/projects/project/report?from=2025-12-06&to=2026-01-04';
  const concurrency = Math.min(8, count),
    latency = [];
  // On every tenth journey publish a correction through another connection
  // after login, export the active history and verify an in-memory restore.
  // The authenticated HTTPS response must include that exact correction.
  let next = 0,
    recovered = 0;
  async function refresh(i) {
    const driver = new SqliteDriver(dbPath(routes[i].id));
    const copy = new SqliteDriver(':memory:');
    try {
      const store = new Store(driver),
        restored = new Store(copy);
      const config = await store.getConfig(),
        resource = config.resources[0];
      const period = { from: window.to, to: window.to },
        now = new Date('2026-01-06T12:00:00Z');
      assert.ok(await store.acquire('pkg:downloads', 'correction'));
      const run = await store.begin(resource, 'downloads', period, now);
      const row = entry('npm.downloads', window.to, i + 2);
      await store.publish(
        run,
        resource,
        'downloads',
        collected(period, [row]),
        'pkg:downloads',
        'correction',
        0,
        now,
        500,
      );
      await store.release('pkg:downloads', 'correction');
      await restored.migrate();
      await restored.import(await store.export());
      const obs = await restored.observations('pkg', window);
      assert.equal(obs.length, 65);
      assert.equal(obs.at(-1).value, i + 2);
      recovered++;
    } finally {
      copy.close();
      driver.close();
    }
  }
  const start = performance.now(),
    before = process.cpuUsage();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < count) {
        const i = next++;
        const begin = performance.now();
        const res = await get(
          i,
          '/login',
          { 'Content-Type': 'application/x-www-form-urlencoded' },
          new URLSearchParams({ token: credentials[i] }).toString(),
        );
        assert.equal(res.status, 303);
        const cookie = res.headers['set-cookie'][0];
        assert.ok(cookie.includes('Secure') && cookie.includes('HttpOnly'));
        const headers = { Cookie: cookie.split(';')[0] };
        const denied = await get((i + 1) % count, report, headers);
        assert.equal(denied.status, 401);
        if (i % 10 === 0) await refresh(i);
        const ok = await get(i, report, headers);
        assert.equal(ok.status, 200);
        const result = JSON.parse(ok.text);
        assert.equal(result.project.label, routes[i].id);
        assert.equal(
          result.cards.find((c) => c.metric === 'npm.downloads').value,
          (i + 1) * 30 + (i % 10 === 0 ? 1 : 0),
        );
        latency.push(performance.now() - begin);
      }
    }),
  );
  const elapsedMs = Math.round(performance.now() - start);
  const cpu = process.cpuUsage(before);
  assert.equal(latency.length, count);
  assert.equal(recovered, Math.ceil(count / 10));
  console.log(
    JSON.stringify({
      installations: count,
      concurrency,
      httpsRequests: 3 * count,
      recovered,
      elapsedMs,
      p95JourneyMs: Math.round(latency.sort((a, b) => a - b)[Math.ceil(count * 0.95) - 1]),
      nodeCpuMs: Math.round((cpu.user + cpu.system) / 1000),
      peakNodeMiB: Math.round(process.resourceUsage().maxRSS / 1024),
    }),
  );
} finally {
  if (proxy?.pid && proxy.exitCode === null && proxy.signalCode === null) {
    const ended = once(proxy, 'exit');
    proxy.kill('SIGTERM');
    await ended;
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
}
