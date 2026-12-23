import { dailyBackup } from './backup.js';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { idleDue, type Accounts, type Owner } from './accounts.js';
import { lastWeek } from './history.js';
import { addDays } from '../time.js';
import { summary } from './week.js';
import { checkGrant } from './setup.js';
import { sync } from '../sync.js';
import { openInstallation } from '../installation.js';
import { collectBatch } from '../collect-batch.js';
import type { Fetcher } from '../http.js';
import { budgetDatabase } from '../collection-budget.js';
import { collectDiscovery } from './discovery.js';
import { searchGrant } from './oauth.js';
import { supplement } from './sources.js';
import { contentRound } from './content.js';
import { weekLink } from './note.js';

const minute = 60000;
type State = 'current' | 'collecting' | 'waiting' | 'retry' | 'manual' | 'mail';
export class HostedJobs {
  constructor(
    readonly root: string,
    readonly users: Accounts,
    readonly origin: string,
    readonly fetcher?: Fetcher,
  ) {}
  private retryBackup = 0;
  // Each round holds a separate writer lock. Exiting releases the lock, not the spent budgets.
  async tick(now?: Date) {
    const lock = (await budgetDatabase(join(this.root, '.hosted-lock.db'), true))!;
    try {
      lock.exec('BEGIN IMMEDIATE');
      const count = await this.round(now ?? new Date());
      await supplement(
        this.users,
        now ?? new Date(),
        this.fetcher,
        this.origin,
        this.root,
        now ? () => +now : Date.now,
      );
      await contentRound(this.users, now ?? new Date(), this.fetcher);
      await this.backup(now ?? new Date());
      return count;
    } finally {
      lock.close();
    }
  }
  /** Runs under the job lock, so collectors and account removal cannot overlap it. */
  private async backup(now: Date) {
    if (+now < this.retryBackup) return;
    try {
      await dailyBackup(this.root, now);
    } catch {
      // A full disk would otherwise restart the whole copy every minute.
      this.retryBackup = +now + 60 * minute;
      console.warn(
        'Daily backup failed. Check free space and private storage. Retrying in an hour.',
      );
    }
  }
  private async round(now: Date) {
    const at = now.getTime();
    const due = this.users.db
      .prepare(
        'SELECT * FROM owners WHERE paused=0 AND kind IS NOT NULL AND due<=? ORDER BY due,id LIMIT 16',
      )
      .all(at) as unknown as Owner[];
    const owners = due.filter((o) => this.users.active(o.id));
    for (const owner of due) if (!this.users.active(owner.id)) this.finish(owner, 'waiting', at);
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
    const due =
      state === 'manual'
        ? this.nextManual(owner, at)
        : at + { current: 60, collecting: 1, retry: 30, waiting: 60, mail: 15 }[state] * minute;
    this.users.db
      .prepare('UPDATE owners SET state=?,checked=?,due=? WHERE id=? AND paused=0')
      .run(state, at, due, owner.id);
  }
  private nextManual(owner: Owner, at: number) {
    // Re-read after network and mail handoffs so an opt-in during a job isn't lost.
    const row = this.users.db
      .prepare(
        "SELECT o.weekly,n.fingerprint,s.due FROM owners o LEFT JOIN notices n ON n.owner=o.id AND n.kind='weekly' LEFT JOIN search_sync s ON s.owner=o.id AND s.enabled=1 WHERE o.id=?",
      )
      .get(owner.id)!;
    let due = idleDue;
    if (row.weekly) {
      const week = lastWeek(new Date(at));
      due = row.fingerprint === week.to ? Date.parse(addDays(week.from, 14) + 'T00:00:00Z') : at;
    }
    // A withdrawn grant leaves its old deadline in place. Check again tomorrow.
    if (typeof row.due === 'number') {
      const grant = searchGrant(this.users, owner);
      due = Math.min(due, grant?.host === owner.host ? row.due : at + 1440 * minute);
    }
    return due;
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
    if (
      owner.weekly &&
      !owner.alerts &&
      this.users.db
        .prepare("SELECT 1 FROM notices WHERE owner=? AND kind='weekly' AND fingerprint=?")
        .get(owner.id, lastWeek(now).to)
    )
      return true;
    const report = await summary(
      join(this.root, owner.id),
      owner,
      this.users.invites.get(owner.email)?.cloudflare,
      now,
      this.users,
    );
    const send = async (
      kind: 'weekly' | 'alerts',
      key: string,
      subject: string,
      // Called only when the message is really sent. A new week link retires the last one.
      lines: () => string[],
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
        this.users.address(owner.id),
        subject,
        [
          ...lines(),
          '',
          (kind === 'weekly' && report.digest
            ? report.digest.account
            : 'Open your workspace or turn off these emails at') +
            ' ' +
            this.origin +
            '/account',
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
        await send(
          'weekly',
          report.window.to,
          report.digest?.subject ?? 'Your Riscontro week',
          () => [
            report.window.from + ' – ' + report.window.to,
            '',
            ...report.lines,
            ...(report.digest?.invite
              ? [
                  '',
                  report.digest.invite,
                  this.origin + weekLink(this.users, owner.id, report.window.from, now),
                ]
              : []),
          ],
        );
      if (owner.alerts && report.alerts.length) {
        const signals = report.alerts.slice(0, 3);
        await send(
          'alerts',
          createHash('sha256').update(JSON.stringify(signals)).digest('hex'),
          'Changes worth checking in Riscontro',
          () => signals.flatMap((a) => [a.date + ' · ' + a.summary, a.action, '']),
        );
      }
      return true;
    } catch {
      return false;
    }
  }
}
