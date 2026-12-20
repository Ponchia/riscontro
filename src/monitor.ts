import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { Config } from './config.js';
import { publishReport } from './digest-archive.js';
import { campaignPrefix, campaignRecord } from './growth-records.js';
import { RiscontroError } from './errors.js';
import type { Fetcher } from './http.js';
import { checkPath } from './installation.js';
import { discussionConfig } from './mentions.js';
import { watchMentions } from './mentions-watch.js';
import { privateJson } from './private-input.js';
import { markdownReview, readOwnerReview, reviewPeriods, type OwnerReview } from './review.js';
import { quotaDirectory } from './stack-quota.js';
import { SqliteDriver } from './storage/sqlite.js';
import { Store } from './storage/store.js';
import { sync, type SyncOptions } from './sync.js';
import { dateInZone, reportRange } from './time.js';

interface Options {
  archive?: string;
  input?: string;
  fetch?: boolean;
  apply?: boolean;
  sync?: boolean;
  'quota-root'?: string;
  'interval-hours'?: string;
}
async function weeklyIntelligence(store: Store, review: OwnerReview) {
  const { from, to } = review.window;
  const questions: string[] = [],
    changes: string[] = [],
    launches: string[] = [],
    gaps: string[] = [];
  const projects = new Set(review.projects.map((p) => p.project.id));
  for (const { project, alerts = [], focus } of review.projects) {
    for (const alert of alerts) {
      const lane = alert.kind === 'unanswered' ? questions : changes;
      lane.push(project.id + ' — ' + alert.summary + '. ' + alert.action);
    }
    if (focus.some((f) => f.lane === 'qualify'))
      gaps.push(project.id + ' — Check coverage and source quality before comparing this week.');
  }
  // Up to 200 projects with 24 campaigns each. Avoid loading entire project histories.
  const rows = await store.driver.all({
    sql: 'SELECT key,value FROM metadata WHERE key GLOB ? ORDER BY key LIMIT 4801',
    params: [campaignPrefix + '*'],
  });
  if (rows.length > 4800) throw new RiscontroError('ROW_LIMIT', 'Too many campaigns to review.');
  for (const row of rows) {
    const project = String(row.key).slice(campaignPrefix.length).split(':')[0]!;
    if (!projects.has(project)) continue;
    const c = campaignRecord(JSON.parse(String(row.value)));
    if (c.to < from || c.from > to) continue;
    launches.push(
      project +
        ' — Review campaign ' +
        c.id +
        ' (' +
        c.from +
        ' to ' +
        c.to +
        ') against the preceding period and check nearby releases.',
    );
  }
  const items = [...questions, ...launches, ...changes, ...gaps];
  return [
    '# Riscontro weekly priorities' + (review.demo ? ' · Synthetic demo' : ''),
    '',
    from + ' to ' + to,
    '',
    ...(items.length
      ? items.slice(0, 12).map((item) => '- ' + item)
      : ['No follow-ups flagged for this week.']),
    ...(items.length > 12 ? ['', 'Showing 12 of ' + items.length + ' suggested checks.'] : []),
    '',
    '---',
    '',
    markdownReview(review),
  ].join('\n');
}

const fingerprint = (s: string) => createHash('sha256').update(s).digest('hex');
export async function monitorCycle(
  path: string,
  config: Config,
  options: Options,
  policy: unknown,
  now: Date,
  fetcher?: Fetcher,
  bindings?: SyncOptions['bindings'],
) {
  const publish = Boolean(options.apply);
  if (
    !options.archive ||
    !!options.input !== (policy !== undefined) ||
    Boolean(options.fetch) !== (publish && policy !== undefined) ||
    (!policy && options['quota-root'])
  )
    throw new RiscontroError(
      'CONFIG',
      'Choose an archive and pair --input with --fetch when applying. Only watchlists can use a quota directory.',
    );
  if (config.demo && (options.fetch || options.sync))
    throw new RiscontroError('CONFIG', 'Demo monitoring is offline only.');
  await discussionConfig(path, config);
  const plan =
    policy !== undefined
      ? await watchMentions(path, policy, { 'quota-root': options['quota-root'] }, now, config)
      : undefined;
  if (
    options.fetch &&
    (policy as { searches: { source: string }[] }).searches.some(
      (q) => q.source === 'stack-overflow',
    )
  )
    await quotaDirectory(options['quota-root']);
  const week = reviewPeriods(config, now).weekly;
  if (!publish)
    return {
      mode: 'plan',
      week,
      plannedSearches: plan?.plannedRequests ?? 0,
      sync: !!options.sync,
      requests: 0,
    };
  const archive = resolve(options.archive);
  await mkdir(archive, { recursive: true, mode: 0o700 });
  await checkPath(archive, true);
  const owner = randomUUID(),
    key = 'riscontro-monitor';
  const driver = new SqliteDriver(path);
  const store = new Store(driver);
  let locked = false;
  try {
    locked = await store.acquire(key, owner, 3600000);
    if (!locked) throw new RiscontroError('CONFLICT', 'Another monitor is running.');
    const jobs = options.sync
      ? await sync(config, store, process.env, {
          now,
          fetcher,
          bindings,
          dueOnly: true,
          readyOnly: true,
          incrementalNpm: true,
          maxJobs: 12,
          retryRateLimits: false,
        })
      : [];
    const watch = options.fetch
      ? await watchMentions(
          path,
          policy,
          { fetch: true, apply: true, 'quota-root': options['quota-root'] },
          now,
          config,
          fetcher,
        )
      : undefined;
    const failed =
      jobs.filter((j) => j.status === 'failed').length +
      (watch?.outcomes.filter((o) => o.status === 'failed').length ?? 0);
    const today = dateInZone(now);
    const latest = await readOwnerReview(config, store, reportRange({ days: 14 }, now), now);
    const alerts = latest.projects.flatMap((p) =>
      (p.alerts ?? []).map((a) => ({ project: p.project.id, ...a })),
    );
    const destination = fingerprint(archive).slice(0, 24);
    const ledger = 'monitor:' + destination + ':alerts';
    const last = new Set<string>(JSON.parse((await store.getSetting(ledger)) ?? '[]'));
    const ids = alerts.map((a) =>
      fingerprint(JSON.stringify({ ...a, date: a.kind === 'unanswered' ? '' : a.date })),
    );
    // Watch outcomes are transaction deltas. Keep IDs, URLs, tags and
    // individual engagement readings out of the scheduled alert files.
    const discussions = (watch?.outcomes ?? []).flatMap((outcome) => {
      if (outcome.status !== 'applied') return [];
      const added = outcome.adds ?? 0,
        active = outcome.activity?.moreResponses ?? 0;
      if (!added && !active) return [];
      const entry = (policy as { searches: { project: string }[] }).searches[outcome.index]!;
      return [
        {
          project: entry.project,
          date: today,
          kind: 'discussion activity',
          summary:
            added +
            (added === 1 ? ' new match' : ' new matches') +
            ' · ' +
            active +
            (active === 1 ? ' returning thread' : ' returning threads') +
            ' with more responses',
          action: 'Open Discussions to check the original threads before replying.',
        },
      ];
    });
    const fresh = [...discussions, ...alerts.filter((_, i) => !last.has(ids[i]!))];
    let alertFile;
    if (fresh.length) {
      const token = fingerprint(
        JSON.stringify([discussions.length ? now.toISOString() : null, fresh]),
      ).slice(0, 20);
      const filename =
        'riscontro-' + (config.demo ? 'demo-' : '') + 'alerts-' + today + '-' + token + '.md';
      const text = [
        '# Riscontro alerts' + (config.demo ? ' · Synthetic demo' : ''),
        '',
        ...fresh.flatMap((a) => [
          '## ' + a.project + ' · ' + a.date + ' · ' + a.kind,
          '',
          a.summary,
          '',
          a.action,
          '',
        ]),
      ].join('\n');
      alertFile = await publishReport(archive, filename, text);
    }
    if (fresh.length || ids.length !== last.size)
      await store.setSetting(ledger, JSON.stringify(ids));
    const marker = 'monitor:' + destination + ':week';
    let weekly;
    if (!failed && (await store.getSetting(marker)) !== week.to) {
      weekly = await publishReport(
        archive,
        'riscontro-' +
          (config.demo ? 'demo-' : '') +
          'weekly-' +
          week.from +
          '-' +
          week.to +
          '-intelligence.md',
        await weeklyIntelligence(store, await readOwnerReview(config, store, week, now)),
      );
      await store.setSetting(marker, week.to);
    }
    return {
      mode: 'applied',
      week,
      weekly,
      failed,
      metricsJobs: jobs.length,
      requests: jobs.reduce((sum, j) => sum + j.requests, 0) + (watch?.requests ?? 0),
      searches: watch?.outcomes,
      alerts: fresh.length,
      alertFile,
    };
  } finally {
    try {
      if (locked) await store.release(key, owner);
    } finally {
      driver.close();
    }
  }
}

// Pin the reviewed policy and installation while the foreground process
// runs. No scheduler, service or background task is installed.
export async function monitor(
  path: string,
  options: Options,
  now: Date,
  expected?: Config,
  bindings?: SyncOptions['bindings'],
) {
  const hours = Number(options['interval-hours'] ?? 0);
  if (
    options['interval-hours'] &&
    (!options.apply ||
      !/^\d+$/.test(options['interval-hours']) ||
      !Number.isInteger(hours) ||
      hours < 1 ||
      hours > 168)
  )
    throw new RiscontroError('CONFIG', 'Use 1–168 hours with --apply for recurring checks.');
  const config = await discussionConfig(path, expected);
  const policy = options.input ? await privateJson(options.input, 65536) : undefined;
  const stop = new AbortController();
  const cancel = () => stop.abort();
  if (hours) {
    process.on('SIGINT', cancel);
    process.on('SIGTERM', cancel);
  }
  try {
    for (;;) {
      const result = await monitorCycle(path, config, options, policy, now, undefined, bindings);
      console.log(JSON.stringify(result));
      if (!hours || stop.signal.aborted) return result.failed ? 2 : 0;
      try {
        await delay(hours * 3600000, undefined, { signal: stop.signal });
      } catch (error) {
        if (stop.signal.aborted) return 0;
        throw error;
      }
      now = new Date();
    }
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}
