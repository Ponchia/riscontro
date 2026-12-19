import { lstat, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { parseConfig } from './config.js';
import { archiveDigest } from './digest-archive.js';
import { PulseError, safeError } from './errors.js';
import { readOwnerReview, reviewPeriods } from './review.js';
import { Store } from './storage/store.js';
import { SqliteDriver } from './storage/sqlite.js';
import { privateJson } from './visibility-cli.js';

type Cadence = 'weekly' | 'monthly';
type Outcome =
  | { index: number; status: 'Ready' | 'Created' | 'Unchanged' }
  | { index: number; status: 'Failed'; code: string };

async function checkPath(path: string, directory = false) {
  const info = await lstat(path);
  if (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)
    throw new PulseError('CONFIG', 'Expected a private installation path.');
}

/** Trusted operator-owned filesystem only. No path, HTTP or credential input
 * from tenants. A batch never retains an open store between installations. */
export async function batchDigests(
  root: string,
  input: unknown,
  options: { cadence: Cadence; compact: boolean; apply: boolean; now: Date },
) {
  if (
    !Array.isArray(input) ||
    !input.length ||
    input.length > 100 ||
    new Set(input).size !== input.length ||
    input.some(
      (id) => typeof id !== 'string' || id.length > 63 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id),
    )
  )
    throw new PulseError(
      'CONFIG',
      'Use a JSON array of 1–100 different lowercase installation slugs.',
    );
  const parent = await realpath(root);
  const outcomes: Outcome[] = [];
  for (const [index, id] of input.entries()) {
    try {
      const dir = join(parent, id);
      const data = join(dir, 'data');
      const path = join(data, 'pulse.db');
      const file = join(dir, 'pulse.config.json');
      const archive = join(dir, 'digests');
      for (const folder of [dir, data, archive]) await checkPath(folder, true);
      for (const name of [file, path]) await checkPath(name);
      for (const suffix of ['-wal', '-shm', '-journal']) {
        try {
          await checkPath(path + suffix);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      }
      const config = parseConfig(await privateJson(file, 1024 * 1024));
      const store = new Store(new SqliteDriver(path, { readOnly: true }));
      try {
        if (
          (await store.getSetting('schema_version')) !== '1' ||
          JSON.stringify(await store.getConfig()) !== JSON.stringify(config)
        )
          throw new PulseError('CONFLICT', 'Installation configuration mismatch.');
        const period = reviewPeriods(config, options.now)[options.cadence];
        const review = await readOwnerReview(config, store, period, options.now);
        const status = options.apply
          ? (await archiveDigest(archive, options.cadence, review, options.compact)).status
          : 'Ready';
        outcomes.push({ index, status });
      } finally {
        store.driver.close?.();
      }
    } catch (error) {
      // Use manifest positions instead of private names, paths or findings.
      outcomes.push({ index, status: 'Failed', code: safeError(error).code });
    }
  }
  return {
    mode: options.apply ? 'apply' : 'preview',
    cadence: options.cadence,
    failed: outcomes.filter((x) => x.status === 'Failed').length,
    outcomes,
  };
}
