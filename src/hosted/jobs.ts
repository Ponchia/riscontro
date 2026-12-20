import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { Accounts, Owner } from './accounts.js';
import { summary } from './week.js';
import { checkGrant } from './setup.js';
import { sync } from '../sync.js';
import { openInstallation } from '../installation.js';
import { collectBatch } from '../collect-batch.js';
import type { Fetcher } from '../http.js';
import { budgetDatabase } from '../collection-budget.js';
import { collectDiscovery } from './discovery.js';

const minute = 60000;
type State = 'current' | 'collecting' | 'waiting' | 'retry' | 'manual' | 'mail';
export class HostedJobs {
  constructor(
    readonly root: string,
    readonly users: Accounts,
    readonly origin: string,
    readonly fetcher?: Fetcher,
  ) {}
  // Each round holds a separate writer lock. Exiting releases the lock, not the spent budgets.
  async tick(now = new Date()) {
    const lock = (await budgetDatabase(join(this.root, '.hosted-lock.db'), true))!;
    try {
      lock.exec('BEGIN IMMEDIATE');
      return await this.round(now);
    } finally {
      lock.close();
    }
  }
  private async round(now: Date) {
    const at = now.getTime();
    const due = this.users.db
      .prepare(
        'SELECT * FROM owners WHERE paused=0 AND kind IS NOT NULL AND due<=? ORDER BY due,id LIMIT 16',
      )
      .all(at) as unknown as Owner[];
    const owners = due.filter((o) => this.users.invites.has(o.email));
    for (const owner of due)
      if (!this.users.invites.has(owner.email)) this.finish(owner, 'waiting', at);
    const projects = owners.filter((o) => o.source === 'public');
    const results = new Map<string, State>();
    if (projects.length) {
      const batch = await collectBatch(
        this.root,
        {
          owners: projects.map((o) => o.id),
          maxJobs: 16,
          requestsPerOwner: 24,
          requestsPerDay: 2000,
          sharePublicReads: true,
          providers: { github: 600, npm: 1000, pypi: 400 },
        },
        { apply: true, clock: () => now, fetcher: this.fetcher },
      );
      for (const item of batch.outcomes) {
        results.set(
          projects[item.index]!.id,
          item.status === 'success'
            ? 'collecting'
            : item.status === 'current'
              ? 'current'
              : item.status === 'waiting' || item.status === 'deferred'
                ? 'waiting'
                : 'retry',
        );
      }
    }
    for (const owner of owners) {
      let state: State = 'retry';
      try {
        if (owner.kind === 'website')
          await collectDiscovery(join(this.root, owner.id), this.users, owner, now, this.fetcher);
        if (owner.source === 'public') state = results.get(owner.id) ?? 'waiting';
        else if (owner.source === 'manual') state = 'manual';
        else state = await this.site(owner, now);
        if (state === 'current' || state === 'manual') {
          state = (await this.notify(owner, now)) ? state : 'mail';
        }
      } catch {
        state = 'retry';
      }
      this.finish(owner, state, at);
    }
    return due.length;
  }
  private finish(owner: Owner, state: State, at: number) {
    const delay = { current: 60, collecting: 1, manual: 60, retry: 30, waiting: 60, mail: 15 }[
      state
    ];
    this.users.db
      .prepare('UPDATE owners SET state=?,checked=?,due=? WHERE id=? AND paused=0')
      .run(state, at, at + delay * minute, owner.id);
  }
  private async site(owner: Owner, now: Date): Promise<State> {
    const grant = this.users.invites.get(owner.email)?.cloudflare;
    const { config, store } = await openInstallation(join(this.root, owner.id), 'collect');
    try {
      checkGrant(config, owner, grant);
      const runs = await sync(
        config,
        store,
        { SITE_TOKEN: grant!.token },
        {
          now,
          dueOnly: true,
          readyOnly: true,
          maxJobs: 3,
          maximumRequests: 3,
          maximumBytes: 4 * 1024 * 1024,
          retryRateLimits: false,
          fetcher: this.fetcher,
        },
      );
      if (runs.some((r) => r.status !== 'success')) return 'retry';
      const heads = await store.schedulingHeads(
        ['totals', 'pages', 'referrers'].map((group) => ({
          resource: config.resources[0]!,
          group,
        })),
      );
      return heads.latest.length === 3 && heads.latest.every((r) => r.status === 'success')
        ? 'current'
        : 'waiting';
    } finally {
      store.driver.close?.();
    }
  }
  private async notify(owner: Owner, now: Date) {
    if (!owner.weekly && !owner.alerts) return true;
    const report = await summary(
      join(this.root, owner.id),
      owner,
      this.users.invites.get(owner.email)?.cloudflare,
      now,
    );
    const send = async (
      kind: 'weekly' | 'alerts',
      key: string,
      subject: string,
      lines: string[],
    ) => {
      const db = this.users.db;
      const prefs = db.prepare('SELECT weekly,alerts,paused FROM owners WHERE id=?').get(owner.id);
      if (!prefs?.[kind] || prefs.paused) return;
      const last = db
        .prepare('SELECT fingerprint,sent FROM notices WHERE owner=? AND kind=?')
        .get(owner.id, kind);
      if (
        last?.fingerprint === key ||
        (kind === 'alerts' && last && Number(last.sent) > now.getTime() - 6 * 60 * minute)
      )
        return;
      await this.users.send(
        owner.email,
        subject,
        [
          ...lines,
          '',
          'Open your workspace or turn off these emails at ' + this.origin + '/account',
        ].join('\n'),
      );
      db.prepare('INSERT OR REPLACE INTO notices VALUES(?,?,?,?)').run(
        owner.id,
        kind,
        key,
        now.getTime(),
      );
    };
    try {
      if (owner.weekly)
        await send('weekly', report.window.to, 'Your Riscontro week', [
          report.window.from + ' to ' + report.window.to,
          '',
          ...report.lines,
        ]);
      if (owner.alerts && report.alerts.length) {
        const signals = report.alerts.slice(0, 3);
        await send(
          'alerts',
          createHash('sha256').update(JSON.stringify(signals)).digest('hex'),
          'Changes worth checking in Riscontro',
          signals.flatMap((a) => [a.date + ' · ' + a.summary, a.action, '']),
        );
      }
      return true;
    } catch {
      return false;
    }
  }
}
