import { join } from 'node:path';
import {
  collectionPolicy,
  withBudget,
  type PublicSource,
  type Budget,
} from './collection-budget.js';
import { dueJobs } from './due-schedule.js';
import { RiscontroError, safeError } from './errors.js';
import type { Fetcher } from './http.js';
import { openInstallation } from './installation.js';
import { jobs, refreshWindow, sync } from './sync.js';
import { dateInZone, daysBetween } from './time.js';
import { PublicReadPool, publicReadKey } from './public-reads.js';

interface Outcome {
  index: number;
  status:
    'ready' | 'success' | 'failed' | 'skipped' | 'current' | 'waiting' | 'deferred' | 'excluded';
  provider?: PublicSource;
  group?: string;
  days?: number;
  requests?: number;
  reusedRequests?: number;
  rows?: number;
  code?: string;
}

async function nextJob(dir: string, id: string, budget: Budget, now: Date, pool?: PublicReadPool) {
  const { config, store } = await openInstallation(dir);
  const policy = budget.policy;
  try {
    if (config.demo) throw new RiscontroError('CONFIG', 'Use a separate non-demo installation.');
    const eligible = jobs(config).filter(
      ({ resource, group }) =>
        Object.hasOwn(policy.providers, resource.provider) &&
        (resource.provider !== 'github' || group === 'repository' || group === 'releases'),
    );
    if (!eligible.length) return 'excluded';
    const heads = await store.schedulingHeads(eligible);
    const due = dueJobs(eligible, heads, now);
    if (!due.length) {
      if (
        eligible.some(({ resource, group }) => heads.unresolved.includes(resource.id + ':' + group))
      )
        throw new RiscontroError('CONFLICT', 'Unresolved regular run history.');
      const selected = new Set(eligible.map(({ resource, group }) => resource.id + ':' + group));
      return heads.latest.some(
        (run) => selected.has(run.resourceId + ':' + run.group) && run.status !== 'success',
      )
        ? 'waiting'
        : 'current';
    }
    for (const { resource, group } of due) {
      const provider = resource.provider as PublicSource;
      if (budget.paused(provider)) continue;
      const last = heads.successful.find(
        (run) => run.resourceId === resource.id && run.group === group,
      );
      const window = refreshWindow(config, resource, group, now, last?.to);
      const key = pool && publicReadKey(resource, group, window);
      const reads = key ? pool?.start(key) : undefined;
      if (!reads?.replaying && !budget.allowance(id, provider)) continue;
      const days =
        provider === 'npm' && group === 'downloads'
          ? daysBetween(window.from, window.to)
          : undefined;
      return { config, resourceId: resource.id, provider, group, days, key, reads };
    }
    return 'deferred';
  } finally {
    store.driver.close?.();
  }
}

/** One bounded round over an explicit operator list. No environment,
 * dashboard credentials, provider grants or customer-selected origins. */
export async function collectBatch(
  root: string,
  input: unknown,
  options: {
    apply: boolean;
    clock?: () => Date;
    fetcher?: Fetcher;
  },
) {
  const policy = collectionPolicy(input);
  const clock = options.clock ?? (() => new Date());
  const pool = options.apply && policy.sharePublicReads ? new PublicReadPool(clock) : undefined;
  return withBudget(root, policy, options.apply, clock, async (parent, budget) => {
    const outcomes: Outcome[] = [];
    let attempted = 0,
      requests = 0;
    for (const { index } of budget.order()) {
      if (attempted >= policy.maxJobs || (!budget.remaining && !pool?.size)) break;
      const now = clock();
      if (dateInZone(now) !== budget.day) break;
      const id = policy.owners[index]!;
      const dir = join(parent, id);
      let budgetFailure = false;
      const spentBefore = requests;
      const jobsBefore = attempted;
      try {
        const plan = await nextJob(dir, id, budget, now, pool);
        if (typeof plan === 'string') {
          outcomes.push({ index, status: plan });
          continue;
        }
        const { config, provider, group, days, resourceId, key, reads } = plan;
        const summary = { index, provider, group, days };
        attempted++;
        if (!options.apply) {
          budget.charge(index, provider);
          outcomes.push({ ...summary, status: 'ready' });
          continue;
        }
        const writer = await openInstallation(dir, 'collect');
        try {
          if (JSON.stringify(config) !== JSON.stringify(writer.config))
            throw new RiscontroError('CONFLICT', 'Installation changed during planning.');
          const [result] = await sync(
            config,
            writer.store,
            {},
            {
              now,
              resourceId,
              group,
              dueOnly: true,
              readyOnly: true,
              incrementalNpm: true,
              maxJobs: 1,
              retryRateLimits: false,
              publicReads: reads,
              maximumRequests: reads?.replaying ? 1 : budget.allowance(id, provider),
              maximumRows: 5000,
              maximumBytes: 4 * 1024 * 1024,
              fetcher: options.fetcher,
              beforeRequest: () => {
                if (reads?.replaying)
                  throw new RiscontroError(
                    'CONFLICT',
                    'A replay cannot dispatch a provider request.',
                  );
                budgetFailure = true;
                budget.charge(index, provider);
                budgetFailure = false;
                requests++;
              },
            },
          );
          if (budgetFailure)
            throw new RiscontroError('CONFLICT', 'Unable to charge collection quota.');
          if (result?.status === 'success' && key && reads) pool?.publish(key, reads);
          if (result?.code === 'RATE_LIMIT') {
            budgetFailure = true;
            budget.defer(provider, result.retryNotBefore);
            budgetFailure = false;
          }
          outcomes.push({
            ...summary,
            status: result?.status ?? 'skipped',
            code: result?.code,
            rows: result?.rows,
            requests: requests - spentBefore,
            reusedRequests: reads?.reused,
          });
        } finally {
          writer.store.driver.close?.();
        }
      } catch (error) {
        if (budgetFailure)
          throw new RiscontroError(
            'CONFLICT',
            'Collection ledger unavailable or day changed. Check state before retrying.',
          );
        outcomes.push({ index, status: 'failed', code: safeError(error).code });
      }
      // Move past lease collisions and installation errors, too.
      if (attempted > jobsBefore && spentBefore === requests) budget.advance(index);
    }
    return {
      providers: budget.providerUsage(),
      mode: options.apply ? 'apply' : 'preview',
      day: budget.day,
      attempted,
      requests,
      reusedRequests: outcomes.reduce((sum, o) => sum + (o.reusedRequests ?? 0), 0),
      remaining: budget.remaining,
      unvisited: policy.owners.length - outcomes.length,
      failed: outcomes.filter((item) => item.status === 'failed' || item.status === 'skipped')
        .length,
      outcomes,
    };
  });
}
