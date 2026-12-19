import { stat } from 'node:fs/promises';
import { collected, entry } from './collectors/context.js';
import type { Config, Resource } from './config.js';
import { invariant, PulseError } from './errors.js';
import type { Observation } from './model.js';
import { Store } from './storage/store.js';
import { SqliteDriver } from './storage/sqlite.js';
import { addDays, dateInZone, day, range } from './time.js';
import { array, number, object, text, validateCollected } from './validation.js';

function fields(row: Record<string, unknown>, allowed: string[]) {
  invariant(
    Object.keys(row).every((key) => allowed.includes(key)),
    'Unexpected archive field. Supply only the documented daily aggregates.',
  );
}

/** Offline provider responses. A GitHub traffic response needs the repository
 * and per=day metadata because the REST body itself contains neither. */
function normalize(resource: Resource, input: unknown, now: Date, maxRows: number) {
  const data = object(input, 'archive');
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
      throw new PulseError(
        'ROW_LIMIT',
        'Use a nonempty archive within the configured row limit and 3,660 days.',
      );
    return list.map((row) => object(row));
  };
  let group = 'downloads';
  let identity: string | undefined;
  if (resource.provider === 'npm') {
    fields(data, ['package', 'start', 'end', 'downloads']);
    invariant(
      data.package === resource.package,
      'Archive package differs from the configured npm package.',
    );
    const { from, to } = range(day(text(data.start)), day(text(data.end)), 3660);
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
  } else
    throw new PulseError(
      'CONFIG',
      'History files support npm, PyPI Stats and GitHub daily traffic.',
    );
  const ordered = [...dates].sort();
  const window = range(ordered[0]!, ordered.at(-1)!, 3660);
  validateCollected(collected(window, observations), resource.provider, maxRows);
  return { group, window, ordered, observations, identity };
}

export async function importHistory(
  config: Config,
  resourceId: string,
  input: unknown,
  path: string,
  apply: boolean,
  now: Date,
) {
  const resource = config.resources.find((r) => r.id === resourceId);
  if (!resource) throw new PulseError('CONFIG', 'Select a configured resource for this archive.');
  const { group, window, ordered, observations, identity } = normalize(
    resource,
    input,
    now,
    config.settings.maxRows,
  );
  const summarize = (existing: Set<string>) => {
    const incoming = ordered.filter((date) => !existing.has(date));
    return {
      mode: apply ? 'apply' : 'preview',
      resourceId,
      provider: resource.provider,
      group,
      window,
      suppliedDays: ordered.length,
      skippedPublishedDays: ordered.length - incoming.length,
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
    const store = new Store({
      all: (s) => driver.all(s),
      async batch(statements) {
        if (!apply) throw new PulseError('CONFIG', 'Preview is read-only.');
        for (const s of statements) db.prepare(s.sql).run(...(s.params ?? []));
      },
      async readBatch(statements) {
        return Promise.all(statements.map((s) => driver.all(s)));
      },
    });
    if (apply) await store.migrate();
    if ((await store.getSetting('schema_version')) !== '1')
      throw new PulseError('SCHEMA', 'Unsupported SQLite database.');
    const registered = await store.getConfig();
    if (registered && JSON.stringify(registered) !== JSON.stringify(config))
      throw new PulseError(
        'CONFLICT',
        'Reconcile the registered configuration before importing history.',
      );
    if (!registered && apply) await store.register(config, now);
    if (resource.provider === 'github') {
      const pinned = db
        .prepare('SELECT provider_identity FROM resources WHERE id=?')
        .get(resourceId)?.provider_identity;
      if (pinned && pinned !== identity)
        throw new PulseError('CONFLICT', 'Archive needs the matching stored GitHub repository ID.');
    }
    const existing = new Set(
      (await store.coverage(resourceId, window)).filter((r) => r.group === group).map((r) => r.day),
    );
    const summary = summarize(existing);
    if (apply && summary.newDays) {
      const owner = crypto.randomUUID(),
        key = resourceId + ':' + group;
      if (!(await store.acquire(key, owner)))
        throw new PulseError('CONFLICT', 'Another collector holds this dataset lease.');
      const selected = observations.filter((o) => !existing.has(o.to));
      const data = collected(
        { from: summary.firstNewDay!, to: summary.lastNewDay! },
        selected,
        [
          'Imported from an operator-supplied daily archive. No live provider request. Only supplied days were published.',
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
