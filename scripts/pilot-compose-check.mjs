// Render only synthetic roots. Never read an operator environment file, start
// containers or send credentials to a daemon.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../compose.pilot.yaml', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'riscontro-compose-'));
function render(id, port, layout = 'riscontro') {
  const dir = join(root, id);
  mkdirSync(dir, { mode: 0o700 });
  for (const name of ['data', 'digests']) mkdirSync(join(dir, name), { mode: 0o700 });
  writeFileSync(join(dir, layout + '.config.json'), '{}');
  for (const name of ['dashboard', 'collector']) {
    writeFileSync(join(dir, name + '.env'), 'TEST_' + name.toUpperCase() + '=' + id + '\n', {
      mode: 0o600,
    });
  }
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    RISCONTRO_PILOTS: root,
    RISCONTRO_PILOT_ID: id,
    ...(layout === 'pulse' ? { RISCONTRO_PILOT_LAYOUT: layout } : {}),
    RISCONTRO_PORT: String(port),
    RISCONTRO_IMAGE: 'riscontro:synthetic',
    RISCONTRO_ORIGIN: 'https://' + id + '.invalid',
  };
  const result = JSON.parse(
    execFileSync(
      'docker',
      [
        'compose',
        '--env-file',
        join(root, 'empty.env'),
        '-f',
        file,
        '--profile',
        'collect',
        '--profile',
        'review',
        'config',
        '--format',
        'json',
      ],
      { cwd: root, env, encoding: 'utf8' },
    ),
  );
  assert.equal(result.name, 'riscontro-' + id);
  const { dashboard, collector, digest } = result.services;
  assert.deepEqual(dashboard.environment, { TEST_DASHBOARD: id });
  assert.deepEqual(collector.environment, { TEST_COLLECTOR: id });
  assert.deepEqual(digest.environment ?? {}, {});
  assert.equal(dashboard.ports[0].host_ip, '127.0.0.1');
  assert.equal(String(dashboard.ports[0].published), String(port));
  assert.ok(dashboard.command.includes(env.RISCONTRO_ORIGIN));
  assert.deepEqual(collector.profiles, ['collect']);
  assert.deepEqual(digest.profiles, ['review']);
  assert.equal(digest.network_mode, 'none');
  for (const service of [dashboard, collector, digest]) {
    assert.equal(service.read_only, true);
    const mounts = Object.fromEntries(service.volumes.map((v) => [v.target, v]));
    assert.equal(service.volumes.length, service === digest ? 3 : 2);
    assert.equal(mounts['/run/riscontro/config.json'].source, join(dir, layout + '.config.json'));
    assert.ok(mounts['/run/riscontro/config.json'].read_only);
    assert.equal(mounts['/app/.riscontro'].source, join(dir, 'data'));
    assert.equal(Boolean(mounts['/app/.riscontro'].read_only), service === digest);
    if (service === collector) assert.deepEqual(service.command, [layout]);
    else assert.ok(service.command.includes('/app/.riscontro/' + layout + '.db'));
    if (service === digest) assert.equal(mounts['/archive'].source, join(dir, 'digests'));
  }
}
try {
  writeFileSync(join(root, 'empty.env'), '');
  render('studio-a', 14821);
  render('studio-b', 14822, 'pulse');
  console.log(
    'Verified two separate Compose projects, roots, credentials, ports and network-free review jobs. Configuration only.',
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
