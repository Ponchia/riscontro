import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { checkPath, installationId, openInstallation } from './installation.js';
import { archiveDigest } from './digest-archive.js';
import { RiscontroError, safeError } from './errors.js';
import { readOwnerReview, reviewPeriods } from './review.js';

type Cadence = 'weekly' | 'monthly';
type Outcome =
  | { index: number; status: 'Ready' | 'Created' | 'Unchanged' }
  | { index: number; status: 'Failed'; code: string };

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
    !input.every(installationId)
  )
    throw new RiscontroError(
      'CONFIG',
      'Use a JSON array of 1–100 different lowercase installation slugs.',
    );
  const parent = await realpath(root);
  const outcomes: Outcome[] = [];
  for (const [index, id] of input.entries()) {
    try {
      const dir = join(parent, id);
      const archive = join(dir, 'digests');
      await checkPath(dir, true);
      await checkPath(archive, true);
      const { config, store } = await openInstallation(dir);
      try {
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
