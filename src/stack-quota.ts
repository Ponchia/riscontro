import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { budgetDatabase } from './collection-budget.js';
import { RiscontroError } from './errors.js';
import { checkPath } from './installation.js';
import { retryNotBefore } from './retry-after.js';
import { number, object } from './validation.js';

export async function quotaDirectory(root: string | undefined) {
  if (!root)
    throw new RiscontroError(
      'CONFIG',
      'Live Stack Overflow searches require --quota-root DIR shared by installations using the same public IP.',
    );
  await checkPath(root, true);
  return realpath(root);
}

/** A method-wide wait must survive a new invocation, including previews.
 * Serialize the method across processes, commit the duplicate-query floor
 * before dispatch, and never hold a project database open across the call. */
export async function stackRead(
  root: string | undefined,
  url: string,
  request: () => Promise<unknown>,
  clock: () => number = Date.now,
) {
  const dir = await quotaDirectory(root);
  const lock = await budgetDatabase(join(dir, '.riscontro-stack-lock.db'), true);
  try {
    try {
      lock!.exec('BEGIN IMMEDIATE');
    } catch {
      throw new RiscontroError('CONFLICT', 'A Stack Overflow check is already active. Try later.');
    }
    const db = await budgetDatabase(join(dir, '.riscontro-stack.db'), true);
    try {
      if (
        db!
          .prepare(
            "SELECT 1 FROM sqlite_schema WHERE type='table' AND name NOT IN ('waits') LIMIT 1",
          )
          .get()
      )
        throw new RiscontroError('CONFIG', 'Choose a dedicated quota directory.');
      db!.exec(
        'PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS waits (key TEXT PRIMARY KEY, until_ms INTEGER NOT NULL CHECK(until_ms>=0)) STRICT',
      );
      const key = createHash('sha256').update(url).digest('hex');
      const start = clock();
      db!.prepare('DELETE FROM waits WHERE until_ms<=?').run(start);
      const active = db!
        .prepare("SELECT MAX(until_ms) AS deadline FROM waits WHERE key IN ('method',?)")
        .get(key);
      const deadline = Number(active?.deadline);
      if (deadline > start)
        throw new RiscontroError(
          'RATE_LIMIT',
          'Stack Overflow is paused until ' + new Date(deadline).toISOString() + '.',
          true,
          Math.ceil((deadline - start) / 1000),
        );
      const upsert = db!.prepare(
        'INSERT INTO waits(key,until_ms) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET until_ms=MAX(until_ms,excluded.until_ms)',
      );
      upsert.run(key, start + 60000);
      try {
        const data = object(await request());
        // Honor provider waits even when the remaining page is invalid.
        if (data.backoff !== undefined) {
          const seconds = number(data.backoff, 'provider backoff', true);
          upsert.run('method', retryNotBefore(clock(), seconds).getTime());
        }
        if (
          data.quota_remaining !== undefined &&
          number(data.quota_remaining, 'remaining quota', true) === 0
        )
          upsert.run('method', clock() + 86400000);
        if (data.error_id !== undefined)
          throw new RiscontroError('UNAVAILABLE', 'The Stack Overflow query was declined.');
        return data;
      } catch (error) {
        const seconds = error instanceof RiscontroError ? error.retryAfterSeconds : undefined;
        upsert.run('method', retryNotBefore(clock(), Math.max(60, seconds ?? 0)).getTime());
        throw error;
      }
    } finally {
      db?.close();
    }
  } finally {
    lock?.close();
  }
}
