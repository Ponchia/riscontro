import { randomBytes } from 'node:crypto';
import {
  lstat,
  realpath,
  mkdir,
  writeFile,
  readFile,
  rename,
  open,
  unlink,
} from 'node:fs/promises';
import { join } from 'node:path';
import { parseConfig, type Config } from './config.js';
import { RiscontroError } from './errors.js';
import { Store } from './storage/store.js';
import { SqliteDriver } from './storage/sqlite.js';
import { privateJson } from './private-input.js';

export function installationId(id: unknown): id is string {
  return typeof id === 'string' && id.length <= 63 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);
}

export function installationDatabasePath(dir: string, layout: 'riscontro' | 'pulse' = 'riscontro') {
  return join(dir, 'data', layout + '.db');
}

export async function checkPath(path: string, directory = false) {
  const info = await lstat(path);
  if (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)
    throw new RiscontroError('CONFIG', 'Expected a private installation path.');
  return info;
}

export async function dashboardKey(dir: string) {
  await checkPath(dir, true);
  const path = join(dir, 'dashboard.env');
  const info = await checkPath(path);
  if (info.size > 512 || (process.platform !== 'win32' && (info.mode & 0o077) !== 0))
    throw new RiscontroError(
      'CONFIG',
      'Check dashboard credential size and owner-only permissions.',
    );
  // One assignment, no dotenv expansion or collector environment.
  const key = /^(?:RISCONTRO|PULSE)_API_TOKEN=([A-Za-z0-9._~-]{32,256})\r?\n?$/.exec(
    await readFile(path, 'utf8'),
  )?.[1];
  if (!key) throw new RiscontroError('CONFIG', 'Invalid dashboard credential file.');
  return key;
}

const freshKeyFile = () => 'RISCONTRO_API_TOKEN=' + randomBytes(32).toString('hex') + '\n';

/** Replace one private dashboard credential only. Exclusive staging prevents
 * overlapping rotations from publishing a half-written key. */
export async function rotateDashboardKey(root: string, id: string, apply: boolean) {
  if (!installationId(id)) throw new RiscontroError('CONFIG', 'Invalid installation slug.');
  const dir = join(await realpath(root), id);
  const old = await dashboardKey(dir);
  if (!apply) return { mode: 'preview' };
  const staging = join(dir, 'dashboard.env.next');
  const file = await open(staging, 'wx', 0o600);
  try {
    try {
      await file.writeFile(freshKeyFile());
      await file.sync();
    } finally {
      await file.close();
    }
    if ((await dashboardKey(dir)) !== old)
      throw new RiscontroError('CONFLICT', 'Dashboard credential changed during rotation.');
    await rename(staging, join(dir, 'dashboard.env'));
  } catch (error) {
    await unlink(staging);
    throw error;
  }
  return { mode: 'rotated', reloadRequired: true };
}

/** All callers pass a trusted operator root and a previously validated slug.
 * Never follow an installation link or read provider credential files. */
export async function openInstallation(
  dir: string,
  mode: 'read' | 'collect' | 'maintenance' = 'read',
) {
  const data = join(dir, 'data');
  for (const folder of [dir, data]) await checkPath(folder, true);
  const present = async (target: string) => {
    try {
      await lstat(target);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return false;
    }
  };
  const layout = async (name: 'riscontro' | 'pulse') => {
    const path = installationDatabasePath(dir, name);
    const file = join(dir, name + '.config.json');
    return { path, file, found: (await present(file)) || (await present(path)) };
  };
  const current = await layout('riscontro'),
    legacy = await layout('pulse');
  if (current.found && legacy.found)
    throw new RiscontroError(
      'CONFIG',
      'Mixed installation files. Keep one matching configuration and database.',
    );
  const { path, file } = legacy.found ? legacy : current;
  await checkPath(file);
  // Sample sizes before SQLite opens the database and creates any sidecars.
  const databaseBytes = (await checkPath(path)).size;
  let sidecarBytes = 0;
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try {
      sidecarBytes += (await checkPath(path + suffix)).size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  const config = parseConfig(await privateJson(file, 1024 * 1024));
  const store = new Store(new SqliteDriver(path, { readOnly: mode === 'read' }));
  try {
    if (
      (await store.getSetting('schema_version')) !== '1' ||
      JSON.stringify(await store.getConfig()) !== JSON.stringify(config)
    )
      throw new RiscontroError('CONFLICT', 'Installation configuration mismatch.');
    return { config, store, databaseBytes, sidecarBytes, databasePath: path };
  } catch (error) {
    store.driver.close?.();
    throw error;
  }
}

export async function prepareInstallation(
  root: string,
  id: string,
  config: Config,
  apply: boolean,
) {
  if (!installationId(id))
    throw new RiscontroError(
      'CONFIG',
      'Choose a lowercase installation slug of up to 63 characters.',
    );
  const parent = await realpath(root);
  await checkPath(parent, true);
  const dir = join(parent, id);
  const encoded = JSON.stringify(config) + '\n';
  if (Buffer.byteLength(encoded) > 1024 * 1024)
    throw new RiscontroError('ROW_LIMIT', 'Installation configuration exceeds 1 MiB.');
  const exists = await lstat(dir).then(
    () => true,
    (e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
      return false;
    },
  );
  if (exists)
    throw new RiscontroError('CONFLICT', 'Installation already exists. Choose a new directory.');
  if (apply) {
    // Exclusive mkdir wins races. Publish the credential last so a partial
    // installation cannot serve requests. Never remove an operator directory.
    await mkdir(dir, { mode: 0o700 });
    try {
      await writeFile(join(dir, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 });
      await mkdir(join(dir, 'digests'), { mode: 0o700 });
      await writeFile(join(dir, 'riscontro.config.json'), encoded, { flag: 'wx', mode: 0o600 });
      const driver = new SqliteDriver(installationDatabasePath(dir));
      try {
        const store = new Store(driver);
        await store.migrate();
        await store.register(config);
      } finally {
        driver.close();
      }
      const checked = await openInstallation(dir);
      checked.store.driver.close?.();
      await writeFile(join(dir, 'dashboard.env'), freshKeyFile(), { flag: 'wx', mode: 0o600 });
    } catch {
      throw new RiscontroError(
        'UNAVAILABLE',
        'Setup stopped. Inspect the new private directory before retrying. No existing directory was replaced.',
      );
    }
  }
  return {
    mode: apply ? 'created' : 'preview',
    projects: config.projects.length,
    resources: config.resources.length,
    demo: config.demo,
  };
}
