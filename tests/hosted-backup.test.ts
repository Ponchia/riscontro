import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { brotliDecompressSync } from 'node:zlib';
import { accounts, Accounts } from '../src/hosted/accounts.js';
import { dailyBackup } from '../src/hosted/backup.js';
import { HostedService } from '../src/hosted/service.js';
import { readInvitations } from '../src/hosted/setup.js';

const id = '11111111-2222-4333-8444-555555555555';
const at = (day: number) => new Date(Date.UTC(2026, 11, day, 1));

test('daily backups include uncheckpointed writes, restore elsewhere and expire', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hosted-backup-'));
  const db = await accounts(root);
  t.after(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  await mkdir(join(root, id, 'data'), { recursive: true, mode: 0o700 });
  await writeFile(join(root, id, 'dashboard.env'), 'synthetic', { mode: 0o600 });
  await writeFile(join(root, 'services.json'), '{}', { mode: 0o600 });
  const live = new DatabaseSync(join(root, id, 'data', 'riscontro.db'));
  t.after(() => live.close());
  // Still open, with the row only in the write-ahead log.
  live.exec('PRAGMA journal_mode=WAL; CREATE TABLE facts(value); INSERT INTO facts VALUES(42)');

  assert.deepEqual(await dailyBackup(root, at(1), 2), { created: true, files: 2 });
  assert.deepEqual(await dailyBackup(root, at(1), 2), { created: false, files: 0 });
  const saved = join(root, '.backups', '2026-12-01');
  assert.deepEqual((await readdir(saved, { recursive: true })).sort(), [
    '.accounts.db',
    id,
    join(id, 'data'),
    join(id, 'data', 'riscontro.db'),
  ]);
  assert.equal((await stat(join(saved, '.accounts.db'))).mode & 0o777, 0o600);
  assert.equal((await stat(saved)).mode & 0o777, 0o700);

  const other = await mkdtemp(join(tmpdir(), 'hosted-restore-'));
  t.after(() => rm(other, { recursive: true, force: true }));
  await cp(saved, other, { recursive: true });
  const restored = new DatabaseSync(join(other, id, 'data', 'riscontro.db'));
  assert.equal(restored.prepare('SELECT value FROM facts').get()!.value, 42);
  restored.close();
  (await accounts(other)).close();

  await dailyBackup(root, at(2), 2);
  // A damaged source must not cost an earlier good copy.
  const broken = join(root, id, 'data', 'broken.db');
  await writeFile(broken, 'not a database', { mode: 0o600 });
  await assert.rejects(dailyBackup(root, at(3), 2));
  assert.ok((await readdir(join(root, '.backups'))).includes('2026-12-01'));
  await rm(broken);
  await dailyBackup(root, at(3), 2);
  assert.deepEqual((await readdir(join(root, '.backups'))).sort(), ['2026-12-02', '2026-12-03']);
});

test('public files are compressed and confirmed, private answers are neither', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hosted-assets-'));
  const db = await accounts(root);
  t.after(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  const origin = 'https://workspace.example';
  const users = new Accounts(db, readInvitations([]), async () => {}, {});
  const app = new HostedService(root, users, origin);
  const get = (path: string, headers: Record<string, string> = {}) =>
    app.respond(new Request(origin + path, { headers }));
  const plain = await get('/content.js'),
    source = Buffer.from(await plain.arrayBuffer());
  assert.equal(plain.headers.get('content-encoding'), null);
  assert.equal(plain.headers.get('cache-control'), 'no-cache');
  const small = await get('/content.js', { 'accept-encoding': 'gzip, br' });
  assert.equal(small.headers.get('content-encoding'), 'br');
  assert.deepEqual(brotliDecompressSync(Buffer.from(await small.arrayBuffer())), source);
  const gzip = await get('/content.js', { 'accept-encoding': 'br;q=0, gzip' });
  assert.equal(gzip.headers.get('content-encoding'), 'gzip');
  const again = await get('/content.js', { 'if-none-match': small.headers.get('etag')! });
  assert.equal(again.status, 304);
  assert.equal(again.headers.get('content-encoding'), null);
  const me = await get('/account/me', { 'accept-encoding': 'br' });
  assert.equal(me.headers.get('cache-control'), 'no-store');
  assert.equal(me.headers.get('content-encoding'), null);
  assert.equal((await get('/login')).headers.get('cache-control'), 'no-store');
});
