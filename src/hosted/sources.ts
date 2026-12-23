import { isOutcomeSource, outcomes, outcomeSources, type OutcomeSource } from './outcomes.js';
import * as z from 'zod/mini';
import { join } from 'node:path';
import { parseConfig } from '../config.js';
import { invariant, RiscontroError } from '../errors.js';
import { addDays, dateInZone } from '../time.js';
import { openInstallation } from '../installation.js';
import { retryNotBefore } from '../retry-after.js';
import type { Fetcher } from '../http.js';
import { linkTags, saveLinkResults, saveLinkTests } from '../content/links.js';
import type { Accounts, Owner } from './accounts.js';
import { dailyStart, firstReviewDay, lastWeek, fillDiscovery, type Checkin } from './history.js';
import { searchGrant } from './oauth.js';
import { batch, prefs, readSnapshot, snapshot, mappings, sourceWeeks, signals } from './signals.js';
import {
  analytics,
  channels,
  gaReport,
  searchPages,
  responseQueue,
  packageStats,
  type Snapshot,
  type Result,
  type PageHistory,
} from './providers.js';
import { checkGrant } from './setup.js';
import { toolsFor } from './vault.js';
import { post, remote } from './remote.js';

import {
  cached,
  linkTarget,
  attachCached,
  nextPublic,
  publicTransport,
  publishPublic,
  target,
} from './public-reports.js';

const oneDay = 86400000;
export function projectInfo(users: Accounts, owner: Owner) {
  return readSnapshot<{ name: string; github?: string; npm?: string; pypi?: string }>(
    users,
    owner.id,
    'project',
  );
}
export async function registerProject(dir: string, users: Accounts, owner: Owner) {
  if (owner.source !== 'public' || projectInfo(users, owner)) return;
  const { config, store } = await openInstallation(dir);
  try {
    checkGrant(config, owner);
    const info: { name: string; github?: string; npm?: string; pypi?: string } = {
      name: config.projects[0]!.label,
    };
    for (const r of config.resources) {
      if (r.provider === 'github') info.github = r.repository;
      if (r.provider === 'npm' || r.provider === 'pypi') info[r.provider] = r.package;
    }
    snapshot(users, owner.id, 'project', info);
  } finally {
    store.driver.close?.();
  }
}
export function offerings(users: Accounts, owner: Owner) {
  const tools = toolsFor(users, owner);
  const names: string[] = [];
  if (owner.kind === 'website') {
    if (
      searchGrant(users, owner) &&
      users.db.prepare('SELECT enabled FROM search_sync WHERE owner=?').get(owner.id)?.enabled
    )
      names.push('pages');
    if (tools.ga4) names.push('ga4');
    names.push('health');
    for (const grant of tools.analytics ?? []) {
      const source = parseConfig(grant.config).resources[0]?.provider;
      if (
        source &&
        ['bing', 'plausible', 'umami', 'matomo'].includes(source) &&
        !names.includes(source)
      )
        names.push(source);
    }
  }
  const project = projectInfo(users, owner);
  if (project?.github) names.push('github');
  if (project?.npm || project?.pypi) names.push('dependents');
  for (const key of ['linkedin', 'youtube', 'mailchimp', 'stripe'] as const)
    if (tools[key]) names.push(key);
  for (const key of Object.keys(outcomeSources) as OutcomeSource[]) if (tools[key]) names.push(key);
  return names;
}
export function availableSources(users: Accounts, owner: Owner, now: Date) {
  const available = offerings(users, owner);
  const rows = users.db
    .prepare("SELECT * FROM jobs WHERE workspace=? AND source NOT IN ('fill','digest')")
    .all(owner.id);
  const kept = users.db
    .prepare('SELECT source,url FROM favorites WHERE workspace=? AND until>?')
    .all(owner.id, +now);
  const hidden = new Set(
    users.db
      .prepare('SELECT url FROM dismissed WHERE workspace=? AND until>?')
      .all(owner.id, +now)
      .map((v) => v.url),
  );
  return [...new Set([...available, ...rows.map((r) => String(r.source))])].map((source) => {
    const row = rows.find((r) => r.source === source);
    const report = readSnapshot<Snapshot>(users, owner.id, 'report:' + source);
    const temporary = source === 'linkedin' || source === 'youtube';
    if (report)
      report.items = report.items.filter(
        (i) => (!i.expires || i.expires > +now) && (!i.url || !hidden.has(i.url)),
      );
    if (temporary && report) {
      for (const stored of kept.filter((k) => k.source === source)) {
        const item = report.items.find((i) => i.url === stored.url);
        if (item) item.kept = true;
        else
          report.items.push({
            name: 'Reviewed link',
            url: String(stored.url),
            detail: 'Saved for this week',
            kept: true,
          });
      }
      report.items.sort((a, b) => Number(!!b.kept) - Number(!!a.kept));
    }
    const key = target(users, owner, source);
    const hold =
      row?.enabled && key && !cached(users, key, +now) ? nextPublic(users, source, +now) : 0;
    const due = Number(row?.due ?? 0);
    return {
      source,
      nextCheck: row?.enabled && due < Number.MAX_SAFE_INTEGER ? Math.max(due, hold) : undefined,
      waiting: !!hold && hold > due,
      available: available.includes(source),
      push: source === 'linkedin' && 'clientSecret' in (toolsFor(users, owner).linkedin ?? {}),
      enabled: !!row?.enabled,
      checked: row?.last,
      issue: row?.issue,
      report:
        temporary &&
        (!row?.enabled || !available.includes(source) || Number(row?.last) < +now - oneDay * 7)
          ? undefined
          : report,
    };
  });
}
export function chooseSource(users: Accounts, owner: Owner, data: unknown, now: Date) {
  const parsed = z
    .strictObject({
      source: z.string(),
      enabled: z.boolean(),
      version: z.optional(z.string().check(z.regex(/^[\w][\w.+-]{0,60}$/))),
    })
    .safeParse(data);
  invariant(parsed.success, 'Choose a source.');
  const { source, enabled, version } = parsed.data;
  const db = users.db;
  if (!enabled) {
    db.prepare('UPDATE jobs SET enabled=0 WHERE workspace=? AND source=?').run(owner.id, source);
    db.prepare('DELETE FROM public_targets WHERE workspace=? AND source=?').run(owner.id, source);
    if (['youtube', 'linkedin'].includes(source))
      for (const table of ['favorites', 'dismissed'])
        db.prepare('DELETE FROM ' + table + ' WHERE workspace=? AND source=?').run(
          owner.id,
          source,
        );
    if (['youtube', 'linkedin'].includes(source))
      db.prepare('DELETE FROM snapshots WHERE workspace=? AND source=?').run(
        owner.id,
        'report:' + source,
      );
    return;
  }
  invariant(
    source !== 'health' && offerings(users, owner).includes(source) && !prefs(users, owner.id).stop,
    'Source unavailable.',
  );
  if (source === 'linkedin') {
    const grant = toolsFor(users, owner).linkedin;
    invariant(grant && users.spend(owner.id, 'linkedinSetup', +now, 4), 'LinkedIn setup limit.');
    db.prepare(
      "INSERT INTO jobs(workspace,source,enabled,due) VALUES(?,'linkedin',1,?) ON CONFLICT(workspace,source) DO UPDATE SET enabled=1,due=excluded.due,issue=NULL",
    ).run(owner.id, 'clientSecret' in grant ? Number.MAX_SAFE_INTEGER : +now);
    return;
  }
  if (source === 'dependents') {
    invariant(version, 'Choose a version.');
    if (readSnapshot<string>(users, owner.id, 'version') !== version) {
      db.prepare("DELETE FROM snapshots WHERE workspace=? AND source='report:dependents'").run(
        owner.id,
      );
      db.prepare(
        "UPDATE jobs SET last=NULL,issue=NULL,due=? WHERE workspace=? AND source='dependents'",
      ).run(+now, owner.id);
      snapshot(users, owner.id, 'version', version);
    }
  }
  const key = target(users, owner, source);
  if (key) linkTarget(users, owner.id, source, key);
  db.prepare(
    'INSERT INTO jobs(workspace,source,enabled,due) VALUES(?,?,1,?) ON CONFLICT(workspace,source) DO UPDATE SET enabled=1',
  ).run(owner.id, source, +now);
}
export function hideItem(users: Accounts, owner: Owner, data: unknown, now: Date) {
  const parsed = z
    .strictObject({
      source: z.enum(['youtube', 'linkedin']),
      url: z.string(),
      keep: z.optional(z.boolean()),
    })
    .safeParse(data);
  invariant(parsed.success, 'Choose an item.');
  const { source, url } = parsed.data;
  invariant(
    availableSources(users, owner, now)
      .find((s) => s.source === source)
      ?.report?.items.some((i) => i.url === url),
    'Missing candidate.',
  );
  users.db
    .prepare('DELETE FROM favorites WHERE workspace=? AND source=? AND url=?')
    .run(owner.id, source, url);
  if (parsed.data.keep !== undefined) {
    if (parsed.data.keep) {
      invariant(
        Number(
          users.db
            .prepare('SELECT COUNT(*) n FROM favorites WHERE workspace=? AND until>?')
            .get(owner.id, +now)?.n,
        ) < 30,
        'Review limit.',
      );
      users.db
        .prepare('INSERT OR REPLACE INTO favorites VALUES(?,?,?,?)')
        .run(owner.id, source, url, +now + 7 * oneDay);
    }
    return;
  }
  users.db
    .prepare('INSERT OR REPLACE INTO dismissed VALUES(?,?,?,?)')
    .run(owner.id, source, url, +now + 7 * oneDay);
}
const slug = z.string().check(z.regex(/^[a-z0-9][a-z0-9_-]{0,39}$/));
export function campaign(users: Accounts, owner: Owner, input: unknown) {
  const result = z
    .strictObject({
      source: slug,
      medium: slug,
      tag: slug,
      path: z.string().check(z.maxLength(160), z.regex(/^\/(?!\/)[\w/-]*$/)),
    })
    .safeParse(input);
  invariant(owner.host && result.success, 'Use a short campaign name and site path.');
  const { source, medium, tag, path } = result.data;
  invariant(
    Number(
      users.db.prepare('SELECT COUNT(*) n FROM campaigns WHERE workspace=?').get(owner.id)?.n,
    ) < 24,
    'Too many campaigns.',
  );
  invariant(
    users.db
      .prepare('INSERT OR IGNORE INTO campaigns VALUES(?,?,?,?,?)')
      .run(owner.id, tag, source, medium, path).changes,
    'Campaign already exists.',
  );
}
export function campaigns(users: Accounts, owner: Owner) {
  return users.db
    .prepare('SELECT * FROM campaigns WHERE workspace=? ORDER BY rowid DESC')
    .all(owner.id)
    .map((r) => ({
      tag: r.tag,
      url:
        'https://' +
        owner.host +
        r.path +
        '?' +
        new URLSearchParams({
          utm_campaign: String(r.tag),
          utm_source: String(r.source),
          utm_medium: String(r.medium),
        }),
    }));
}

async function obtain(
  users: Accounts,
  owner: Owner,
  source: string,
  now: Date,
  fetcher?: Fetcher,
): Promise<
  Result & {
    pages?: PageHistory;
    from?: string;
    links?: Parameters<typeof saveLinkResults>[3];
    tests?: Parameters<typeof saveLinkTests>[3];
  }
> {
  const tools = toolsFor(users, owner);
  const date = dateInZone(now),
    to = addDays(date, -1),
    window = { from: addDays(to, -20), to };
  const project = projectInfo(users, owner);
  if (source === 'github' && project?.github)
    return { snapshot: await responseQueue(project.github, now, fetcher, tools.githubRoles) };
  if (source === 'dependents' && project) {
    const version = readSnapshot<string>(users, owner.id, 'version')!;
    return {
      snapshot: await packageStats(
        project.npm ?? project.pypi!,
        project.npm ? 'NPM' : 'PYPI',
        version,
        now,
        fetcher,
      ),
    };
  }
  if (source === 'pages') {
    const week = lastWeek(new Date(dateInZone(now, 'America/Los_Angeles') + 'T12:00Z'));
    const pages = await searchPages(
      searchGrant(users, owner)!,
      { from: addDays(week.from, -7), to: week.to },
      fetcher,
    );
    return {
      pages,
      from: week.from,
      snapshot: {
        date,
        note:
          'Final Pacific dates only. Limited to reported pages with complete readings. Week of ' +
          week.from +
          '.',
        items: pages
          .filter((p) => p.loss >= 5)
          .slice(0, 3)
          .map((p) => ({
            name: p.path,
            detail:
              p.before!.clicks +
              ' → ' +
              p.after.clicks +
              ' clicks. Check the title and description.',
            url: 'https://' + owner.host + p.path,
          })),
      },
    };
  }
  if (source === 'ga4' && tools.ga4) {
    const { rows, timeZone } = await gaReport(tools.ga4, window, fetcher);
    const tags = campaigns(users, owner);
    if (tags.length) {
      const tag = tags[Math.floor(+now / oneDay) % tags.length]!;
      const segment = await gaReport(
        tools.ga4,
        { ...window, from: addDays(to, -27) },
        fetcher,
        String(tag.tag),
      );
      invariant(timeZone === segment.timeZone, 'Inconsistent calendar.');
      rows.push(...segment.rows);
    }
    return {
      rows,
      snapshot: {
        date,
        note:
          'GA4 sessions and key events. A single tagged campaign rotates each day. Property calendar · ' +
          (timeZone ?? 'unspecified'),
        items: [],
      },
    };
  }
  if (['plausible', 'bing', 'matomo', 'umami'].includes(source)) {
    const grant = tools.analytics!.find(
      (g) => parseConfig(g.config).resources[0]?.provider === source,
    )!;
    const rows = await analytics(
      grant,
      owner.host!,
      source === 'matomo' ? { from: to, to } : window,
      now,
      fetcher,
    );
    return {
      rows,
      snapshot: {
        date,
        note:
          'Provider calendar. Missing days stay unknown.' +
          (source === 'bing' ? ' Bing totals are provider-limited.' : ''),
        items: [],
      },
    };
  }
  if (isOutcomeSource(source))
    return outcomes(source, tools, now, fetcher, linkTags(users.db, owner.id));
  return channels(source, tools, now, fetcher);
}
export function acceptAudit(users: Accounts, owner: Owner, input: unknown, now: Date) {
  const result = z
    .strictObject({
      origin: z.string(),
      checkedAt: z.string(),
      findings: z
        .array(
          z.strictObject({
            code: z.string().check(z.regex(/^[a-z_]{1,60}$/)),
            severity: z.enum(['error', 'warning', 'unknown']),
            url: z.string(),
          }),
        )
        .check(z.maxLength(50)),
    })
    .safeParse(input);
  invariant(
    result.success && owner.host && result.data.origin === 'https://' + owner.host,
    'Review the exact hostname.',
  );
  const { origin, findings, checkedAt } = result.data;
  const stamp = Date.parse(checkedAt);
  invariant(
    Number.isFinite(stamp) && stamp <= +now + 300000 && stamp > +now - 30 * oneDay,
    'Use a recent audit.',
  );
  const items = findings.map((f) => {
    const u = new URL(f.url);
    invariant(u.origin === origin && u.pathname.length <= 200, 'Review the hostname.');
    return { name: f.code, detail: f.severity, url: origin + u.pathname };
  });
  const old = readSnapshot<Snapshot>(users, owner.id, 'report:health');
  invariant(!old || dateInZone(new Date(stamp)) >= old.date, 'Newer audit exists.');
  const unknown = items.some((i) => i.detail === 'unknown');
  const resolved = unknown
    ? []
    : (old?.items.filter(
        (i) => i.detail === 'error' && !items.some((n) => n.url === i.url && n.name === i.name),
      ) ?? []);
  snapshot(users, owner.id, 'report:health', {
    items,
    date: dateInZone(new Date(stamp)),
    note:
      'Reviewed site audit · ' +
      (unknown
        ? 'Incomplete sample.'
        : items.length +
          ' findings. ' +
          resolved.length +
          ' previous errors absent from this sample.'),
  });
  users.db
    .prepare(
      "INSERT OR REPLACE INTO jobs(workspace,source,enabled,due,last) VALUES(?,'health',1,?,?)",
    )
    .run(owner.id, Number.MAX_SAFE_INTEGER, +now);
}
async function fillMapped(root: string, users: Accounts, owner: Owner, now: Date) {
  const settings = mappings(users, owner.id);
  if (!settings.length) {
    users.db.prepare("DELETE FROM jobs WHERE workspace=? AND source='fill'").run(owner.id);
    return;
  }
  const first = firstReviewDay(now),
    { to } = lastWeek(now);
  for (const mapping of settings) {
    const from = mapping.starts > first ? mapping.starts : first;
    const weeks: Checkin[] = sourceWeeks(
      users,
      owner.id,
      from,
      to,
      mapping.source,
      mapping.metric,
      mapping.tag,
    )
      .filter((row) => row.total <= 1e9)
      .map((row) => ({ from: row.from, visits: null, outcomes: null, [mapping.field]: row.total }));
    if (weeks.length)
      await fillDiscovery(
        join(root, owner.id),
        owner,
        now,
        weeks,
        () =>
          users.active(owner.id) &&
          !!users.db.prepare('SELECT 1 FROM owners WHERE id=? AND paused=0').get(owner.id) &&
          JSON.stringify(mappings(users, owner.id)) === JSON.stringify(settings),
      );
  }
}
export async function supplement(
  users: Accounts,
  now: Date,
  fetcher: Fetcher | undefined,
  origin: string,
  root: string,
  clock: () => number = () => +now,
) {
  const db = users.db,
    at = +now;
  db.prepare('DELETE FROM consent WHERE issued<?').run(at - 600000);
  db.prepare('DELETE FROM confirmations WHERE issued<?').run(at - 600000);
  if (users.spend('server', 'cleanup', at, 1)) {
    const cutoff = dailyStart(now);
    db.prepare('DELETE FROM daily WHERE day<?').run(cutoff);
    db.prepare('DELETE FROM edits WHERE day<?').run(cutoff);
    db.prepare('DELETE FROM content_results WHERE day<?').run(cutoff);
    db.prepare('DELETE FROM deliveries WHERE received<?').run(at - 366 * oneDay);
    db.prepare('DELETE FROM quotas WHERE day<?').run(addDays(dateInZone(now), -365));
  }
  db.prepare('DELETE FROM dismissed WHERE until<=?').run(at);
  db.prepare('DELETE FROM favorites WHERE until<=?').run(at);
  db.prepare(
    "DELETE FROM snapshots WHERE source IN ('report:youtube','report:linkedin') AND json_extract(data,'$.date')<?",
  ).run(addDays(dateInZone(now), -7));
  db.prepare('DELETE FROM github_attempts WHERE sent<=?').run(at - 3600000);
  db.prepare('DELETE FROM public_reports WHERE expires<=?').run(at);
  // Preserve the original deadline while a provider is blocked. New work
  // cannot overtake the oldest waiting workspace when the window opens.
  const due = db
    .prepare(
      `
   SELECT j.source task,o.* FROM jobs j JOIN owners o ON o.id=j.workspace
   LEFT JOIN public_targets t ON t.workspace=j.workspace AND t.source=j.source
   LEFT JOIN public_reports r ON r.key=t.key AND r.expires>? AND r.observed<=?
   WHERE j.enabled=1 AND o.paused=0 AND j.due<=?
   AND (r.key IS NOT NULL OR ((j.source<>'github' OR ?=0) AND (j.source<>'dependents' OR ?=0)))
   ORDER BY j.due,j.workspace,j.source LIMIT 36`,
    )
    .all(
      at,
      at,
      at,
      nextPublic(users, 'github', at),
      nextPublic(users, 'dependents', at),
    ) as unknown as (Owner & { task: string })[];
  let work = 0,
    hits = 0;
  for (const owner of due) {
    const source = owner.task;
    const key = [owner.id, source] as const;
    if (
      !db
        .prepare(
          'SELECT 1 FROM jobs j JOIN owners o ON o.id=j.workspace WHERE j.workspace=? AND j.source=? AND j.enabled=1 AND j.due<=? AND o.paused=0',
        )
        .get(...key, at)
    )
      continue;
    if (!users.active(owner.id)) {
      db.prepare("UPDATE jobs SET due=?,issue='retry' WHERE workspace=? AND source=?").run(
        at + oneDay,
        ...key,
      );
      continue;
    }
    const shared = target(users, owner, source);
    if (shared) {
      linkTarget(users, owner.id, source, shared);
      const entry = cached(users, shared, at);
      if (entry) {
        if (hits < 32) {
          attachCached(users, owner.id, source, entry);
          hits++;
        }
        continue;
      }
      if (nextPublic(users, source, at)) continue;
    }
    if (work >= 4) continue;
    work++;
    db.prepare("UPDATE jobs SET due=?,issue='retry' WHERE workspace=? AND source=?").run(
      source === 'linkedin'
        ? Number.MAX_SAFE_INTEGER
        : at + (source === 'dependents' ? 7 : 1) * oneDay,
      ...key,
    );
    try {
      if (source === 'fill') {
        await fillMapped(root, users, owner, now);
        db.prepare('UPDATE jobs SET last=?,issue=NULL WHERE workspace=? AND source=?').run(
          at,
          ...key,
        );
        continue;
      }
      if (source === 'digest') {
        await sendAlert(users, owner, origin, now, fetcher);
        const next = new Date(at);
        next.setUTCHours(prefs(users, owner.id).quiet, 0, 0, 0);
        if (+next <= at) next.setUTCDate(next.getUTCDate() + 1);
        db.prepare('UPDATE jobs SET last=?,due=?,issue=NULL WHERE workspace=? AND source=?').run(
          at,
          +next,
          ...key,
        );
        continue;
      }
      if (!offerings(users, owner).includes(source)) continue;
      const result = await obtain(
        users,
        owner,
        source,
        now,
        shared ? publicTransport(users, source, clock, fetcher) : fetcher,
      );
      if (
        !users.active(owner.id) ||
        !db
          .prepare(
            'SELECT 1 FROM jobs j JOIN owners o ON o.id=j.workspace WHERE j.workspace=? AND j.source=? AND j.enabled=1 AND o.paused=0',
          )
          .get(...key)
      )
        continue;
      if (shared) {
        if (target(users, owner, source) !== shared) continue;
        publishPublic(users, shared, source, result.snapshot, at);
      }
      if (result.rows?.length) {
        batch(users, owner, { rows: result.rows }, now, 'sync');
        // Fill blank weeks right after new readings arrive, not a day later.
        if (mappings(users, owner.id).some((mapping) => mapping.source === source))
          db.prepare("UPDATE jobs SET due=? WHERE workspace=? AND source='fill'").run(at, owner.id);
      }
      if (result.links) saveLinkResults(db, owner.id, source, result.links);
      if (result.tests) saveLinkTests(db, owner.id, source, result.tests);
      if (result.pages && result.from) {
        const keep = result.pages.filter((p) => p.loss >= 5).slice(0, 3);
        const tracked = readSnapshot<string>(users, owner.id, 'tracked-path');
        const chosen = result.pages.find((p) => p.path === tracked);
        if (chosen && !keep.includes(chosen)) keep.push(chosen);
        if (result.pages.length) snapshot(users, owner.id, 'search:' + result.from, keep);
        db.prepare(
          "DELETE FROM snapshots WHERE workspace=? AND source LIKE 'search:%' AND source<?",
        ).run(owner.id, 'search:' + addDays(result.from, -357));
      }
      snapshot(users, owner.id, 'report:' + source, result.snapshot);
      db.prepare('UPDATE jobs SET last=?,issue=NULL WHERE workspace=? AND source=?').run(
        at,
        ...key,
      );
    } catch (e) {
      if (e instanceof RiscontroError && e.retryAfterSeconds)
        db.prepare('UPDATE jobs SET due=MAX(due,?) WHERE workspace=? AND source=?').run(
          +retryNotBefore(at, e.retryAfterSeconds),
          ...key,
        );
    }
  }
}

export async function sendAlert(
  users: Accounts,
  owner: Owner,
  origin: string,
  now: Date,
  fetcher?: Fetcher,
) {
  const settings = prefs(users, owner.id);
  if (
    !settings.notify ||
    settings.stop ||
    !users.active(owner.id) ||
    now.getUTCHours() < settings.quiet
  )
    return;
  const reports = availableSources(users, owner, now).filter(
    (s) => s.enabled && s.source !== 'digest',
  );
  const pending =
    reports
      .find((s) => s.source === 'github')
      ?.report?.items.filter((i) => (i.days ?? 0) >= settings.threshold).length ?? 0;
  const failures = reports.filter(
    (s) =>
      s.issue || !s.available || (s.checked && sourceExpired(s.source, Number(s.checked), +now)),
  ).length;
  const health = reports.find((s) => s.source === 'health')?.report;
  const uncertain = health?.items.some((i) => i.detail === 'unknown');
  const problems =
    reports.find((s) => s.source === 'health')?.report?.items.filter((i) => i.detail === 'error')
      .length ?? 0;
  const declines = signals(users, owner, now).filter(
    (r) =>
      ['enquiries', 'bookings', 'goals', 'orders', 'signups'].includes(r.metric) &&
      r.change !== null &&
      r.change <= -3 &&
      Number(r.recent) <= Number(r.prior) * 0.7,
  ).length;
  const key = [pending, failures, problems, declines].join('-');
  const last = users.db
    .prepare("SELECT fingerprint,sent FROM notices WHERE owner=? AND kind='digest'")
    .get(owner.id);
  if (
    last?.fingerprint === key ||
    (!last && !pending && !failures && !problems && !declines) ||
    Number(last?.sent) > +now - oneDay
  )
    return;
  if (uncertain && !pending && !failures && !problems && !declines) return;
  const msg =
    pending + failures + problems + declines === 0
      ? 'All monitored checks recovered.'
      : pending +
        ' waiting threads · ' +
        failures +
        ' source warnings · ' +
        problems +
        ' site errors · ' +
        declines +
        ' outcome declines.';
  const slack = toolsFor(users, owner).slack;
  if (slack) await remote(fetcher, slack, post({ text: msg + ' ' + origin + '/account' }), true);
  else
    await users.send(
      users.address(owner.id),
      'Riscontro daily checks',
      msg + '\n' + origin + '/account',
    );
  users.db
    .prepare("INSERT OR REPLACE INTO notices VALUES(?,'digest',?,?)")
    .run(owner.id, key, +now);
}
function sourceExpired(source: string, checked: number, now: number) {
  return (
    source !== 'linkedin' &&
    now - checked > oneDay * (source === 'health' ? 30 : source === 'dependents' ? 9 : 3)
  );
}
