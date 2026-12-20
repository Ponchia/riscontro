import { stat } from 'node:fs/promises';
import { collected, entry } from './collectors/context.js';
import type { Config, Resource } from './config.js';
import { archiveFields as fields, websiteTemplate, websiteHistory } from './website-history.js';
import { invariant, RiscontroError } from './errors.js';
import { csvArchive, csvTemplate } from './history-csv.js';
import { canonicalDimensions, type Observation } from './model.js';
import { Store } from './storage/store.js';
import { SqliteDriver } from './storage/sqlite.js';
import {
  addDays,
  dateInZone,
  day,
  days,
  range,
  daysBetween,
  sourceTimezone,
  type DateRange,
} from './time.js';
import { array, number, object, text, validateCollected } from './validation.js';

const supported =
  'History files support npm, PyPI Stats, GitHub daily traffic, Plausible, Umami and Matomo.';

export function historyTemplate(config: Config, resourceId: string, group?: string) {
  const resource = config.resources.find((r) => r.id === resourceId);
  if (!resource)
    throw new RiscontroError('CONFIG', 'Select a configured resource for this archive.');
  if (group !== undefined && resource.provider !== 'github')
    throw new RiscontroError('CONFIG', 'Only GitHub traffic templates accept --group.');
  switch (resource.provider) {
    case 'npm':
      return { package: resource.package, start: 'YYYY-MM-DD', end: 'YYYY-MM-DD', downloads: [] };
    case 'pypi':
      return { package: resource.package, type: 'overall_downloads', data: [] };
    case 'github': {
      if ((group !== 'views' && group !== 'clones') || !resource.groups.includes(group))
        throw new RiscontroError(
          'CONFIG',
          'Choose an enabled GitHub traffic group with --group views or --group clones.',
        );
      return {
        repository: resource.repository,
        repositoryId: resource.repositoryId,
        per: 'day',
        [group]: [],
      };
    }
    case 'umami':
    case 'plausible':
    case 'matomo':
      return websiteTemplate(config, resource);
    default:
      throw new RiscontroError('CONFIG', supported);
  }
}

export function archiveTemplate(
  config: Config,
  resourceId: string,
  group: string | undefined,
  now: Date,
  options: { format?: string; from?: string; to?: string },
) {
  const template = historyTemplate(config, resourceId, group);
  if (options.format === 'csv') {
    if ((options.from === undefined) !== (options.to === undefined))
      throw new RiscontroError('CONFIG', 'CSV date ranges require both --from and --to.');
    return csvTemplate(
      config,
      config.resources.find((r) => r.id === resourceId)!,
      group,
      now,
      options.from,
      options.to,
    );
  }
  if (options.format && options.format !== 'json')
    throw new RiscontroError('CONFIG', 'History templates support json or csv.');
  if (options.from || options.to)
    throw new RiscontroError(
      'CONFIG',
      'Use --format csv for dated templates. JSON templates omit date ranges.',
    );
  return JSON.stringify(template, null, 2);
}

function missingRanges(window: DateRange, ordered: string[]) {
  const gaps: DateRange[] = [];
  if (daysBetween(window.from, window.to) === ordered.length) return gaps;
  const supplied = new Set(ordered);
  let gap: DateRange | undefined;
  for (const date of days(window)) {
    if (supplied.has(date)) gap = undefined;
    else if (gap) gap.to = date;
    else {
      if (gaps.length === 10) break;
      gap = { from: date, to: date };
      gaps.push(gap);
    }
  }
  return gaps;
}

/** Offline provider responses. A GitHub traffic response needs the repository
 * and per=day metadata because the REST body itself contains neither. */
function normalize(config: Config, resource: Resource, input: unknown, now: Date) {
  const data = object(input, 'archive');
  if (
    resource.provider === 'plausible' ||
    resource.provider === 'umami' ||
    resource.provider === 'matomo'
  )
    return websiteHistory(config, resource, data, now);
  const maxRows = config.settings.maxRows;
  const today = dateInZone(now);
  const yesterday = addDays(today, -1);
  const dates = new Set<string>();
  const observations: Observation[] = [];
  const take = (raw: unknown) => {
    const date = day(text(raw, 'date', 10));
    invariant(date < today && date >= '1970-01-01', 'Only completed UTC dates are importable.');
    invariant(!dates.has(date), 'Archive contains duplicate dates.');
    dates.add(date);
    return date;
  };
  const rows = (raw: unknown) => {
    const list = array(raw);
    if (!list.length || list.length > Math.min(3660, maxRows))
      throw new RiscontroError(
        'ROW_LIMIT',
        'Use a nonempty archive within the configured row limit and 3,660 days.',
      );
    return list.map((row) => object(row));
  };
  let group = 'downloads';
  let declared: DateRange | undefined;
  let identity: string | undefined;
  if (resource.provider === 'npm') {
    fields(data, ['package', 'start', 'end', 'downloads']);
    invariant(
      data.package === resource.package,
      'Archive package differs from the configured npm package.',
    );
    const { from, to } = range(day(text(data.start)), day(text(data.end)), 3660);
    declared = { from, to };
    invariant(to < today, 'Use a completed npm range.');
    for (const row of rows(data.downloads)) {
      fields(row, ['day', 'downloads']);
      const date = take(row.day);
      invariant(date >= from && date <= to, 'Download date lies outside the declared npm range.');
      observations.push(
        entry(
          'npm.downloads',
          date,
          number(row.downloads, 'downloads', true),
          {},
          date === yesterday ? 'provisional' : 'observed',
          'archive-npm-v1',
        ),
      );
    }
  } else if (resource.provider === 'pypi') {
    fields(data, ['package', 'type', 'data']);
    invariant(
      text(data.package)
        .toLowerCase()
        .replace(/[-_.]+/g, '-') === resource.package && data.type === 'overall_downloads',
      'Archive does not match the PyPI Stats package and dataset.',
    );
    for (const row of rows(data.data)) {
      fields(row, ['category', 'date', 'downloads']);
      invariant(
        row.category === 'without_mirrors',
        'Use PyPI Stats overall downloads without mirrors.',
      );
      observations.push(
        entry(
          'pypi.downloads',
          take(row.date),
          number(row.downloads, 'downloads', true),
          {},
          'observed',
          'archive-pypistats-without-mirrors-v1',
        ),
      );
    }
  } else if (resource.provider === 'github') {
    fields(data, ['repository', 'repositoryId', 'per', 'views', 'clones', 'count', 'uniques']);
    invariant(
      data.repository === resource.repository && data.per === 'day',
      'Supply the matching GitHub repository and daily granularity.',
    );
    if (data.repositoryId !== undefined) {
      const id = number(data.repositoryId, 'repository ID', true);
      invariant(id > 0, 'Expected a positive repository ID.');
      identity = 'github:' + id;
    }
    invariant(
      !resource.repositoryId || data.repositoryId === resource.repositoryId,
      'Supply the pinned GitHub repository ID.',
    );
    invariant(
      Array.isArray(data.views) !== Array.isArray(data.clones) &&
        !('views' in data && 'clones' in data),
      'Choose one GitHub traffic dataset.',
    );
    group = 'views' in data ? 'views' : 'clones';
    if ('count' in data || 'uniques' in data)
      invariant(
        number(data.uniques, 'unique total', true) <= number(data.count, 'total traffic', true),
        'GitHub total uniques exceed total traffic.',
      );
    invariant(
      resource.groups.some((g) => g === group),
      `Enable "${group}" in the GitHub resource groups before importing. A future live sync needs traffic access.`,
    );
    for (const row of rows(data[group])) {
      fields(row, ['timestamp', 'count', 'uniques']);
      const stamp = text(row.timestamp);
      invariant(
        /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.000)?Z$/.test(stamp),
        'Expected daily GitHub UTC midnight timestamps.',
      );
      const date = take(stamp.slice(0, 10));
      const count = number(row.count, 'traffic', true),
        unique = number(row.uniques, 'daily uniques', true);
      invariant(unique <= count, 'Daily unique count exceeds total traffic.');
      observations.push(
        entry('github.' + group, date, count, {}, 'observed', 'archive-github-v1'),
        entry(
          group === 'views' ? 'github.unique_viewers' : 'github.unique_cloners',
          date,
          unique,
          {},
          'observed',
          'archive-github-v1',
        ),
      );
    }
  } else throw new RiscontroError('CONFIG', supported);
  const ordered = [...dates].sort();
  const window = declared ?? range(ordered[0]!, ordered.at(-1)!, 3660);
  return { group, window, ordered, observations, identity };
}

export async function importHistory(
  config: Config,
  resourceId: string,
  input: unknown,
  path: string,
  apply: boolean,
  now: Date,
  options: {
    format?: 'json' | 'csv';
    failOnConflict?: boolean;
    review?: (
      window: DateRange,
      ordered: readonly string[],
      existing: ReadonlySet<string>,
      differing: readonly string[],
    ) => void;
  } = {},
) {
  const format = options.format ?? 'json';
  const resource = config.resources.find((r) => r.id === resourceId);
  if (!resource)
    throw new RiscontroError('CONFIG', 'Select a configured resource for this archive.');
  const csv = format === 'csv' ? csvArchive(config, resource, input, now) : undefined;
  const normalized = normalize(config, resource, csv?.input ?? input, now);
  const { group, ordered, observations, identity } = normalized;
  const window = csv?.window ?? normalized.window;
  validateCollected(collected(window, observations), resource.provider, config.settings.maxRows);
  const summarize = (existing: Set<string>, differing: string[] = []) => {
    // Bind a hosted confirmation to the exact gaps while this connection holds
    // the transaction. A concurrent sync can change the preview before apply.
    options.review?.(window, ordered, existing, differing);
    const incoming = ordered.filter((date) => !existing.has(date));
    const blocked = !!options.failOnConflict && differing.length > 0;
    return {
      mode: apply ? 'apply' : 'preview',
      format,
      blocked,
      publishedDays: apply && !blocked ? incoming.length : 0,
      resourceId,
      provider: resource.provider,
      group,
      window,
      timezone: sourceTimezone(resource),
      missingDays: daysBetween(window.from, window.to) - ordered.length,
      firstMissingRanges: missingRanges(window, ordered),
      suppliedDays: ordered.length,
      skippedPublishedDays: ordered.length - incoming.length,
      matchingDays: existing.size - differing.length,
      differingDays: differing.length,
      firstDifferences: differing.slice(0, 10),
      newDays: incoming.length,
      firstNewDay: incoming[0] ?? null,
      lastNewDay: incoming.at(-1) ?? null,
    };
  };
  const exists = await stat(path).then(
    (s) => {
      invariant(s.isFile(), 'Expected a regular SQLite database.');
      return true;
    },
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return false;
      throw error;
    },
  );
  if (!apply && !exists) return summarize(new Set());
  const driver = new SqliteDriver(path, { readOnly: !apply });
  const db = driver.database;
  try {
    // One private connection owns the whole import. Recheck coverage under the
    // write lock. Even a failed final partition insert rolls back every stage.
    db.exec(apply ? 'BEGIN IMMEDIATE' : 'BEGIN');
    // Consecutive staging chunks share the same insert. Keep one compiled
    // statement for this transaction instead of preparing it for every chunk.
    let last: { sql: string; statement: ReturnType<typeof db.prepare> } | undefined;
    const store = new Store({
      all: (s) => driver.all(s),
      async batch(statements) {
        if (!apply) throw new RiscontroError('CONFIG', 'Preview is read-only.');
        for (const s of statements) {
          if (last?.sql !== s.sql) last = { sql: s.sql, statement: db.prepare(s.sql) };
          last.statement.run(...(s.params ?? []));
        }
      },
      async readBatch(statements) {
        return Promise.all(statements.map((s) => driver.all(s)));
      },
    });
    if (apply) await store.migrate();
    if ((await store.getSetting('schema_version')) !== '1')
      throw new RiscontroError('SCHEMA', 'Unsupported SQLite database.');
    const registered = await store.getConfig();
    if (registered && JSON.stringify(registered) !== JSON.stringify(config))
      throw new RiscontroError(
        'CONFLICT',
        'Reconcile the registered configuration before importing history.',
      );
    if (!registered && apply) await store.register(config, now);
    if (resource.provider === 'github') {
      const pinned = db
        .prepare('SELECT provider_identity FROM resources WHERE id=?')
        .get(resourceId)?.provider_identity;
      if (pinned && pinned !== identity)
        throw new RiscontroError(
          'CONFLICT',
          'Archive needs the matching stored GitHub repository ID.',
        );
    }
    // Compare daily counts only. Matching a live count never changes the
    // provenance of either series. A published empty day is a difference.
    // Index incoming observations only on overlap. Each archive has at most
    // three metrics per day. Consume each match once to detect extra rows too.
    const expected = new Map<string, Observation[]>();
    const existing = new Set<string>(),
      changed = new Set<string>();
    const query = db.prepare(`SELECT p.day,o.metric,o.timezone,o.dimensions_json,o.value
      FROM partitions p LEFT JOIN observations o ON o.run_id=p.run_id
      AND o.resource_id=p.resource_id AND o.group_id=p.group_id AND o.partition_day=p.day
      WHERE p.resource_id=? AND p.group_id=? AND p.day IN (SELECT value FROM json_each(?))`);
    for (const row of query.iterate(resourceId, group, JSON.stringify(ordered))) {
      if (!expected.size) {
        for (const o of observations) {
          const bucket = expected.get(o.to);
          if (bucket) bucket.push(o);
          else expected.set(o.to, [o]);
        }
      }
      const date = String(row.day);
      existing.add(date);
      const bucket = expected.get(date)!;
      const index = bucket.findIndex(
        (o) =>
          o.metric === row.metric &&
          o.timezone === row.timezone &&
          o.value === row.value &&
          canonicalDimensions(o.dimensions) === row.dimensions_json,
      );
      if (index < 0) changed.add(date);
      else bucket.splice(index, 1);
    }
    const summary = summarize(
      existing,
      ordered.filter(
        (date) => existing.has(date) && (changed.has(date) || expected.get(date)!.length > 0),
      ),
    );
    if (summary.blocked) return summary; // The finally block rolls back even registration.
    if (apply && summary.newDays) {
      const owner = crypto.randomUUID(),
        key = resourceId + ':' + group;
      if (!(await store.acquire(key, owner)))
        throw new RiscontroError('CONFLICT', 'Another collector holds this dataset lease.');
      const selected = observations.filter((o) => !existing.has(o.to));
      const data = collected(
        { from: summary.firstNewDay!, to: summary.lastNewDay! },
        selected,
        [
          'Imported from an operator-supplied daily ' +
            format.toUpperCase() +
            ' archive. No live provider request. Only supplied days were published.',
        ],
        'provider_limited',
      );
      const id = await store.begin(resource, group, data.range, now, 'history');
      await store.publish(id, resource, group, data, key, owner, 0, now, config.settings.maxRows);
      await store.release(key, owner);
    }
    db.exec('COMMIT');
    return summary;
  } finally {
    if (db.isTransaction) db.exec('ROLLBACK');
    driver.close();
  }
}
