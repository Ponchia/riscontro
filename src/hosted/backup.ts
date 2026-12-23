import { mkdir, readdir, rename, rm, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { checkPath } from '../installation.js';
import { invariant } from '../errors.js';

const day = /^\d{4}-\d{2}-\d{2}$/;
const workspace = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const folder = '.backups';

async function list(dir: string) {
  try {
    await checkPath(dir, true);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw e;
  }
  return readdir(dir, { withFileTypes: true });
}

/** Copy every database once per UTC day while the service runs. A plain file
 * copy of a live database can miss recent writes or be unreadable; SQLite's own
 * backup cannot. The day's folder appears only after every copy was checked.
 * Settings and keys are never included. */
export async function dailyBackup(root: string, now: Date, keep = 7) {
  invariant(Number.isInteger(keep) && keep >= 1 && keep <= 90, 'Check backup retention.');
  const base = join(root, folder);
  await mkdir(base, { recursive: true, mode: 0o700 });
  const today = now.toISOString().slice(0, 10);
  const days = (await list(base)).map((x) => x.name).filter((x) => day.test(x));
  if (days.includes(today)) return { created: false, files: 0 };
  const partial = join(base, 'partial');
  await rm(partial, { recursive: true, force: true });
  await mkdir(partial, { mode: 0o700 });
  let files = 0;
  const copy = async (from: string, to: string) => {
    await checkPath(from);
    const source = new DatabaseSync(from, { readOnly: true, timeout: 5000 });
    try {
      await backup(source, to, { rate: 1000 });
    } finally {
      source.close();
    }
    await chmod(to, 0o600);
    const copied = new DatabaseSync(to);
    try {
      // One self-contained file: no sidecars to lose when it is moved.
      copied.exec('PRAGMA journal_mode=DELETE');
      invariant(
        copied.prepare('PRAGMA quick_check(1)').get()?.quick_check === 'ok',
        'Backup check failed.',
      );
    } finally {
      copied.close();
    }
    files++;
  };
  // Accounts first: every workspace it lists already has its folder.
  await copy(join(root, '.accounts.db'), join(partial, '.accounts.db'));
  for (const entry of await list(root)) {
    if (!entry.isDirectory() || !workspace.test(entry.name)) continue;
    await mkdir(join(partial, entry.name), { mode: 0o700 });
    for (const inner of ['.', 'data']) {
      for (const file of await list(join(root, entry.name, inner))) {
        if (!file.isFile() || !file.name.endsWith('.db')) continue;
        await mkdir(join(partial, entry.name, inner), { recursive: true, mode: 0o700 });
        await copy(
          join(root, entry.name, inner, file.name),
          join(partial, entry.name, inner, file.name),
        );
      }
    }
  }
  await rename(partial, join(base, today));
  // Remove old days only after the new one is complete.
  for (const old of [...days, today].sort().slice(0, -keep))
    await rm(join(base, old), { recursive: true });
  return { created: true, files };
}
