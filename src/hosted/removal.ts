import { realpath, rm, writeFile, readFile, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { budgetDatabase } from '../collection-budget.js';
import { checkPath } from '../installation.js';
import { invariant } from '../errors.js';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
// Keep this directory independently when restoring an older database.
export async function replayRemovals(root: string, db: DatabaseSync) {
  const dir = join(root, '.removed');
  try {
    await checkPath(dir, true);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  for (const id of await readdir(dir)) {
    invariant(uuid.test(id), 'Check deletion ledger.');
    if (!db.prepare('SELECT 1 FROM owners WHERE id=?').get(id)) continue;
    db.prepare('INSERT OR IGNORE INTO removal VALUES(?,?)').run(id, Date.now());
    db.prepare(
      'UPDATE owners SET paused=1,session=NULL,expires=NULL WHERE id=? OR id IN (SELECT child FROM members WHERE parent=?)',
    ).run(id, id);
  }
}

// Offline operator command. Delete only a confirmed request and its exact children.
export async function removeAccount(directory: string, id?: string, apply = false) {
  const root = await realpath(directory);
  invariant(!((await checkPath(root, true)).mode & 0o077), 'Keep the installation private.');
  const db = await budgetDatabase(join(root, '.accounts.db'), false);
  invariant(db, 'Account registry missing.');
  let ids: string[] = [];
  try {
    if (!id) return db.prepare('SELECT owner,requested FROM removal ORDER BY requested').all();
    invariant(
      uuid.test(id) && db.prepare('SELECT requested FROM removal WHERE owner=?').get(id),
      'Expected a confirmed deletion request.',
    );
    ids = [
      id,
      ...db
        .prepare('SELECT child FROM members WHERE parent=?')
        .all(id)
        .map((r) => String(r.child)),
    ];
    for (const item of ids) {
      invariant(
        uuid.test(item) &&
          db.prepare('SELECT 1 FROM owners WHERE id=? AND paused=1 AND session IS NULL').get(item),
        'Check account status.',
      );
      try {
        await checkPath(join(root, item), true);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    if (!apply) return { workspaces: ids, applied: false };
  } finally {
    db.close();
  }
  const lock = await budgetDatabase(join(root, '.hosted-lock.db'), true);
  invariant(lock, 'Job lock missing.');
  try {
    lock.exec('BEGIN IMMEDIATE');
    const writer = await budgetDatabase(join(root, '.accounts.db'), true);
    invariant(writer, 'Account registry missing.');
    try {
      writer.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE');
      const row = writer
        .prepare(
          'SELECT o.email,a.address FROM owners o JOIN removal r ON r.owner=o.id LEFT JOIN addresses a ON a.original=o.email WHERE o.id=? AND o.paused=1 AND o.session IS NULL',
        )
        .get(id);
      invariant(
        row &&
          typeof row.email === 'string' &&
          !row.email.startsWith('!') &&
          !writer.prepare('SELECT 1 FROM plans WHERE owner=? AND active=1').get(id),
        'Check request or active subscription.',
      );
      const dir = join(root, '.removed');
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await checkPath(dir, true);
      const marker = join(dir, id);
      try {
        await writeFile(marker, id, { flag: 'wx', mode: 0o600 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        await checkPath(marker);
        invariant((await readFile(marker, 'utf8')) === id, 'Check previous removal.');
      }
      for (const item of ids) {
        await rm(join(root, item), { recursive: true, force: true });
        for (const name of [
          'shares',
          'links',
          'daily',
          'edits',
          'snapshots',
          'jobs',
          'public_targets',
          'authorizations',
          'credentials',
          'content_readings',
          'content_items',
          'content_accounts',
          'content_audience',
          'content_links',
          'content_results',
          'content_link_days',
          'content_link_past',
          'content_link_tests',
          'content_link_follow',
          'content_link_kept',
          'content_link_posts',
          'content_advice',
          'pages',
          'week_links',
          'consent',
          'deliveries',
          'campaigns',
          'mappings',
          'dismissed',
          'favorites',
        ])
          writer.prepare('DELETE FROM ' + name + ' WHERE workspace=?').run(item);
        for (const name of ['notices', 'search_sync', 'confirmations', 'plans', 'visits'])
          writer.prepare('DELETE FROM ' + name + ' WHERE owner=?').run(item);
        writer.prepare('DELETE FROM quotas WHERE id=?').run(item);
      }
      writer.prepare('DELETE FROM shares WHERE viewer=?').run(id);
      writer.prepare('DELETE FROM selected WHERE parent=?').run(id);
      writer.prepare('DELETE FROM members WHERE parent=?').run(id);
      writer
        .prepare('DELETE FROM codes WHERE email=? OR email=?')
        .run(row.email, row.address ?? null);
      writer.prepare('DELETE FROM registrations WHERE email=?').run(row.email);
      writer.prepare('DELETE FROM addresses WHERE original=?').run(row.email);
      for (const item of ids) writer.prepare('DELETE FROM owners WHERE id=?').run(item);
      writer.prepare('DELETE FROM removal WHERE owner=?').run(id);
      writer.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE)');
      return { workspaces: ids, applied: true };
    } finally {
      writer.close();
    }
  } finally {
    lock.close();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , root, id, flag] = process.argv;
  if (!root || (flag !== undefined && flag !== '--apply') || process.argv.length > 5)
    throw Error('Use ROOT [REQUEST_ID [--apply]]');
  removeAccount(root, id, flag === '--apply').then(
    (result) => console.log(JSON.stringify(result)),
    () => {
      console.error('Removal refused. Check the private installation and request.');
      process.exitCode = 1;
    },
  );
}
