import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { collectionPolicy } from './collection-budget.js';
import { RiscontroError, safeError } from './errors.js';
import { installationId, openInstallation } from './installation.js';

const perOwner = 1000;
const perPass = 10000;
const busy = 'EXISTS (SELECT 1 FROM leases WHERE expires_at>unixepoch()*1000)';
// Preserve every referenced partition, even if a run spans a mix of old
// and current dates. An unfinished run is never a cleanup candidate.
const matches = `FROM observations o
 JOIN runs r ON r.id=o.run_id
 LEFT JOIN partitions p ON p.resource_id=o.resource_id AND p.group_id=o.group_id
   AND p.day=o.partition_day AND p.run_id=o.run_id`;
const eligible = `p.run_id IS NULL AND r.status IN ('success','failed','skipped')
 AND julianday(r.finished_at)<julianday('now','-7 days')`;

async function inspect(dir: string) {
  const { store, databaseBytes, sidecarBytes } = await openInstallation(dir);
  try {
    const [stats, pages] = await store.driver.readBatch([
      {
        sql: `SELECT COUNT(*) AS observations,COUNT(p.run_id) AS active,
       COUNT(*) FILTER (WHERE ${eligible}) AS eligible, ${busy} AS busy ${matches}`,
      },
      {
        sql: 'SELECT page_size*freelist_count AS reusable FROM pragma_page_size(),pragma_freelist_count()',
      },
    ]);
    const row = stats![0]!;
    return {
      databaseBytes,
      sidecarBytes,
      reusableBytes: Number(pages![0]!.reusable),
      observations: Number(row.observations),
      active: Number(row.active),
      eligible: Number(row.eligible),
      busy: !!row.busy,
    };
  } finally {
    store.driver.close?.();
  }
}

async function removeOldRows(dir: string, limit: number) {
  const { store } = await openInstallation(dir, 'maintenance');
  try {
    // Recheck age, current pointers and leases in the delete statement.
    // The preview is never used as a list of mutable row IDs.
    const removed = await store.driver.all({
      sql: `DELETE FROM observations WHERE rowid IN
        (SELECT o.rowid ${matches} WHERE ${eligible} AND NOT ${busy} LIMIT ?)
        RETURNING 1`,
      params: [limit],
    });
    return removed.length;
  } finally {
    store.driver.close?.();
  }
}

type MaintenanceStatus = 'busy' | 'ready' | 'clean' | 'limited' | 'compacted' | 'changed';
type Outcome =
  | { index: number; status: 'failed'; code: string }
  | ({
      index: number;
      status: MaintenanceStatus;
      planned: number;
      removed: number;
    } & Awaited<ReturnType<typeof inspect>>);

/** Trusted, operator-controlled installations only. Results never include
 * slugs, paths, source identifiers, credentials or observation values. */
export async function compactBatch(
  root: string,
  input: unknown,
  options: { apply: boolean; maxMiB?: number },
) {
  const owners = Array.isArray(input) ? input : collectionPolicy(input).owners;
  if (
    !owners.length ||
    owners.length > 1000 ||
    !owners.every(installationId) ||
    new Set(owners).size !== owners.length
  )
    throw new RiscontroError(
      'CONFIG',
      'Use 1–1,000 different installation slugs or a collection policy.',
    );
  if (
    options.maxMiB !== undefined &&
    (!Number.isSafeInteger(options.maxMiB) || options.maxMiB < 1 || options.maxMiB > 1_000_000_000)
  )
    throw new RiscontroError('CONFIG', 'Choose a whole number of MiB between 1 and 1,000,000,000.');
  const parent = await realpath(root);
  const outcomes: Outcome[] = [];
  const totals = {
    databaseBytes: 0,
    sidecarBytes: 0,
    reusableBytes: 0,
    observations: 0,
    active: 0,
    eligible: 0,
    planned: 0,
    removed: 0,
  };
  for (const [index, id] of owners.entries()) {
    const dir = join(parent, id);
    try {
      const stats = await inspect(dir);
      const planned = stats.busy ? 0 : Math.min(stats.eligible, perOwner, perPass - totals.planned);
      const removed = options.apply && planned ? await removeOldRows(dir, planned) : 0;
      let status: MaintenanceStatus;
      if (stats.busy) status = 'busy';
      else if (!stats.eligible) status = 'clean';
      else if (options.apply && removed !== planned) status = 'changed';
      else if (planned < stats.eligible) status = 'limited';
      else status = options.apply ? 'compacted' : 'ready';
      const outcome = { index, ...stats, planned, removed, status };
      for (const key of Object.keys(totals) as (keyof typeof totals)[]) totals[key] += outcome[key];
      outcomes.push(outcome);
    } catch (error) {
      outcomes.push({ index, status: 'failed', code: safeError(error).code });
    }
  }
  const bytes = totals.databaseBytes + totals.sidecarBytes;
  const failed = outcomes.filter((x) => x.status === 'failed').length;
  const reached = options.maxMiB !== undefined && bytes >= options.maxMiB * 1024 * 1024;
  return {
    mode: options.apply ? 'apply' : 'preview',
    totals,
    bytes,
    maxMiB: options.maxMiB,
    overBudget: options.maxMiB === undefined ? undefined : failed && !reached ? null : reached,
    failed,
    deferred: outcomes.filter(
      (x) => x.status === 'busy' || x.status === 'changed' || x.status === 'limited',
    ).length,
    outcomes,
  };
}
