import { createHash } from 'node:crypto';
import { open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as z from 'zod/mini';
import { checkPath, installationId } from './installation.js';
import { RiscontroError } from './errors.js';
import { dateInZone } from './time.js';

const limit = z.int().check(z.gte(1), z.lte(1000000));
const manifest = z.strictObject({
  owners: z
    .array(z.string().check(z.refine(installationId)))
    .check(z.minLength(1), z.maxLength(1000)),
  maxJobs: z.int().check(z.gte(1), z.lte(1000)),
  requestsPerDay: limit,
  requestsPerOwner: limit,
  sharePublicReads: z.optional(z.boolean()),
  providers: z.strictObject({
    npm: z.optional(limit),
    github: z.optional(limit),
    pypi: z.optional(limit),
    dockerhub: z.optional(limit),
    artifacthub: z.optional(limit),
  }),
});
export type CollectionPolicy = z.infer<typeof manifest>;
export type PublicSource = keyof CollectionPolicy['providers'];

export function collectionPolicy(input: unknown) {
  const result = manifest.safeParse(input);
  if (
    !result.success ||
    !Object.keys(result.data.providers).length ||
    new Set(result.data.owners).size !== result.data.owners.length
  )
    throw new RiscontroError(
      'CONFIG',
      'Expected distinct installation slugs, job and daily request limits and explicit public provider budgets.',
    );
  return result.data;
}

export async function budgetDatabase(path: string, apply: boolean) {
  for (const suffix of ['', '-journal', '-shm', '-wal']) {
    try {
      await checkPath(path + suffix);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if (!suffix) {
        if (!apply) return;
        await (await open(path, 'wx', 0o600)).close();
      }
    }
  }
  return new DatabaseSync(path, { readOnly: !apply, timeout: 0 });
}

const ownerKey = (id: string) => 'owner:' + createHash('sha256').update(id).digest('hex');

/** Hold a process-lifetime SQLite writer lock separately from the durable
 * counters so a crash releases the lock but cannot roll back spent quota. */
export async function withBudget<T>(
  root: string,
  policy: CollectionPolicy,
  apply: boolean,
  clock: () => Date,
  run: (parent: string, budget: Budget) => Promise<T>,
) {
  const parent = await realpath(root);
  const lock = apply ? await budgetDatabase(join(parent, '.collection-lock.db'), true) : undefined;
  try {
    try {
      lock?.exec('BEGIN IMMEDIATE');
    } catch {
      throw new RiscontroError(
        'CONFLICT',
        'A collection pass is already active or the lock is unavailable.',
      );
    }
    const db = await budgetDatabase(join(parent, '.collection.db'), apply);
    try {
      if (apply) {
        // Keep one log across a round instead of creating and unlinking a
        // rollback journal per request. Sync every charge before dispatch.
        db!.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
        db!.exec(
          'CREATE TABLE IF NOT EXISTS budget (key TEXT PRIMARY KEY, value INTEGER NOT NULL CHECK(value>=0)) STRICT',
        );
      }
      return await run(parent, new Budget(policy, db, apply, clock));
    } finally {
      db?.close();
    }
  } finally {
    lock?.close();
  }
}

export class Budget {
  private readonly counters = new Map<string, number>();
  readonly day: string;
  constructor(
    readonly policy: CollectionPolicy,
    private db: DatabaseSync | undefined,
    private apply: boolean,
    private clock: () => Date,
  ) {
    this.day = dateInZone(clock());
    const date = Date.parse(this.day);
    for (const { key, value } of db?.prepare('SELECT key,value FROM budget').all() ?? [])
      this.counters.set(String(key), Number(value));
    if (this.get('day') > date)
      throw new RiscontroError('CONFLICT', 'Collection clock moved back across a UTC day.');
    if (this.get('day') < date) {
      const keep = new Set(policy.owners.map((id) => 'turn:' + ownerKey(id)));
      for (const key of this.counters.keys())
        if (key !== 'sequence' && !key.startsWith('wait:') && !keep.has(key))
          this.counters.delete(key);
      if (apply) {
        db!.exec('BEGIN IMMEDIATE');
        db!
          .prepare(
            "DELETE FROM budget WHERE key <> 'sequence' AND key NOT LIKE 'wait:%' AND key NOT IN (SELECT value FROM json_each(?))",
          )
          .run(JSON.stringify([...keep]));
        this.set('day', date);
        db!.exec('COMMIT');
      }
    }
  }
  private get(key: string) {
    return this.counters.get(key) ?? 0;
  }
  private set(key: string, value: number) {
    if (this.apply)
      this.db!.prepare('INSERT OR REPLACE INTO budget(key,value) VALUES(?,?)').run(key, value);
    this.counters.set(key, value);
  }
  // Least recently served first. A later successful job on another provider
  // must not push quota-deferred owners to the back of tomorrow's queue.
  order() {
    return this.policy.owners
      .map((id, index) => ({ index, turn: this.get('turn:' + ownerKey(id)) }))
      .sort((a, b) => a.turn - b.turn);
  }
  get remaining() {
    return Math.max(0, this.policy.requestsPerDay - this.get('total'));
  }
  providerUsage() {
    return Object.entries(this.policy.providers).map(([provider, limit]) => {
      const until = this.get('wait:' + provider);
      return {
        provider,
        remaining: Math.max(0, limit - this.get(provider)),
        retryAfter: until > this.clock().getTime() ? new Date(until).toISOString() : undefined,
      };
    });
  }
  advance(index: number) {
    const sequence = this.get('sequence') + 1;
    const turn = 'turn:' + ownerKey(this.policy.owners[index]!);
    // A replay advances fairness without a charge transaction of its own.
    if (this.apply)
      this.db!.prepare("INSERT OR REPLACE INTO budget(key,value) VALUES('sequence',?),(?,?)").run(
        sequence,
        turn,
        sequence,
      );
    this.counters.set('sequence', sequence);
    this.counters.set(turn, sequence);
  }
  paused(provider: PublicSource) {
    return this.get('wait:' + provider) > this.clock().getTime();
  }
  allowance(owner: string, provider: PublicSource) {
    if (this.paused(provider)) return 0;
    return Math.max(
      0,
      Math.min(
        8,
        this.remaining,
        this.policy.requestsPerOwner - this.get(ownerKey(owner)),
        (this.policy.providers[provider] ?? 0) - this.get(provider),
      ),
    );
  }
  defer(provider: PublicSource, retry?: string) {
    this.set(
      'wait:' + provider,
      Math.max(this.clock().getTime() + 3600000, retry ? Date.parse(retry) : 0),
    );
  }
  /** Charge each actual attempt (including retries) before dispatch.
   * Preview simulates the first request of each job in memory. */
  charge(index: number, provider: PublicSource) {
    const owner = this.policy.owners[index]!;
    if (dateInZone(this.clock()) !== this.day || !this.allowance(owner, provider))
      throw new RiscontroError('CONFLICT', 'Collection budget expired.');
    if (this.apply) this.db!.exec('BEGIN IMMEDIATE');
    try {
      for (const key of ['total', ownerKey(owner), provider]) this.set(key, this.get(key) + 1);
      this.advance(index);
      if (this.apply) this.db!.exec('COMMIT');
    } catch (error) {
      if (this.apply) this.db!.exec('ROLLBACK');
      throw error;
    }
  }
}
