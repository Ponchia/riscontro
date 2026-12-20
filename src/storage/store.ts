import {
  parseConfig,
  resourceIdentity,
  assertHistoricalMappings,
  type Config,
  type Resource,
} from '../config.js';
import { RiscontroError, invariant } from '../errors.js';
import { isPublicRegistry } from '../collectors/context.js';
import {
  canonicalDimensions,
  observationKey,
  type Collected,
  type StoredObservation,
  type Run,
  type Annotation,
  type Observation,
} from '../model.js';
import {
  addDays,
  days,
  daysBetween,
  range,
  type DateRange,
  day,
  dateInZone,
  previous,
} from '../time.js';
import { validateCollected } from '../validation.js';
import { RETRY_HOLD_INSTANT, type RetryGuidance } from '../retry-after.js';
import { isRegularRun, sourceZone, type Dataset } from '../due-schedule.js';
import type { SqlDriver, Statement } from './driver.js';
import { SCHEMA } from './schema.js';
import { checkGrowthArchive } from '../growth-records.js';
import { validateInspection, type Inspection } from '../inspection.js';
import {
  REVIEW_ID,
  assertSameReview,
  reviewInput,
  validateReviewRecord,
  verifyReviewEvidence,
  type ReviewRecord,
} from '../review-record.js';

type Row = Record<string, unknown>;
export interface Archive {
  format: 'bronto-pulse';
  version: 1;
  exportedAt: string;
  config: Config;
  resources: Row[];
  runs: Row[];
  partitions: Row[];
  observations: Row[];
  annotations: Row[];
  growth?: Row[];
  inspections?: Row[];
  /** Frozen review evidence and conclusions; absent in older archives. */
  reviews?: Row[];
  /** Provider waits of exported failed runs; absent when there are none. */
  retryGuidance?: RetryGuidance[];
}
const json = (v: unknown) => JSON.stringify(v);
async function digest(value: string): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');
}
function observation(row: Row): StoredObservation {
  return {
    resourceId: String(row.resource_id),
    group: String(row.group_id),
    runId: String(row.run_id),
    collectedAt: String(row.started_at),
    metric: String(row.metric),
    from: String(row.from_day),
    to: String(row.to_day),
    timezone: String(row.timezone),
    kind: row.window_kind as Observation['kind'],
    dimensions: JSON.parse(String(row.dimensions_json)),
    value: Number(row.value),
    numerator: row.numerator === null ? undefined : Number(row.numerator),
    denominator: row.denominator === null ? undefined : Number(row.denominator),
    quality: row.quality as Observation['quality'],
    methodology: String(row.methodology),
  };
}
function run(row: Row): Run {
  return {
    id: String(row.id),
    resourceId: String(row.resource_id),
    group: String(row.group_id),
    from: String(row.from_day),
    to: String(row.to_day),
    status: row.status as Run['status'],
    startedAt: String(row.started_at),
    finishedAt: row.finished_at as string | null,
    rows: Number(row.rows_count),
    requests: Number(row.requests_count),
    code: row.error_code as string | null,
    message: row.error_message as string | null,
    notes: JSON.parse(String(row.notes_json)),
    completeness: row.completeness as Run['completeness'],
  };
}
/** Exact-calendar scan of a non-UTC dataset: first page inside the read snapshot, then pages. */
const REGULAR_FIRST_PAGE = 16;
const REGULAR_PAGE = 80;
const REGULAR_SCAN_ROWS = 256;
const RETRY_GUIDANCE_PREFIX = 'scheduler_retry:';
// ';' follows ':' in ASCII, so this is the exact key prefix as a range.
const RETRY_GUIDANCE_ROWS: Statement = {
  sql: 'SELECT key,value FROM metadata WHERE key>=? AND key<?',
  params: [RETRY_GUIDANCE_PREFIX, RETRY_GUIDANCE_PREFIX.slice(0, -1) + ';'],
};
/** The run a stored wait row names, as SQL over `metadata m`; NULL for an unreadable row. */
const GUIDED_RUN_ID = "CASE WHEN json_valid(m.value) THEN json_extract(m.value,'$.run') END";
const GUIDED_RUN_IDS = `SELECT ${GUIDED_RUN_ID} FROM metadata m WHERE m.key>=? AND m.key<?`;
/** Newer runs of guided datasets read at export to decide which waits are still in force. */
const SUPERSEDING_RUNS = 2000;
/**
 * A wait is portable only with its own run: a rate-limited failure of that
 * dataset, and a representable instant after it.
 */
function guidedRun(hint: RetryGuidance, run: Row | undefined): boolean {
  if (!run || run.status !== 'failed' || run.error_code !== 'RATE_LIMIT') return false;
  if (hint.dataset !== `${String(run.resource_id)}:${String(run.group_id)}`) return false;
  const failedAt = Date.parse(String(run.finished_at ?? run.started_at)),
    until = Date.parse(hint.notBefore);
  return (
    Number.isFinite(failedAt) &&
    Number.isFinite(until) &&
    new Date(until).toISOString() === hint.notBefore &&
    until > failedAt &&
    until <= RETRY_HOLD_INSTANT
  );
}
/** Advisory scheduler state: a malformed row is dropped, leaving the default backoff. */
function storedRetryGuidance(row: Row): RetryGuidance[] {
  try {
    const value: unknown = JSON.parse(String(row.value));
    if (!value || typeof value !== 'object') return [];
    const { run, notBefore } = value as Record<string, unknown>;
    if (typeof run !== 'string' || typeof notBefore !== 'string') return [];
    if (!Number.isFinite(Date.parse(notBefore))) return [];
    return [
      { dataset: String(row.key).slice(RETRY_GUIDANCE_PREFIX.length), runId: run, notBefore },
    ];
  } catch {
    return [];
  }
}
const OBS_FIELDS = [
  'run_id',
  'item_key',
  'resource_id',
  'group_id',
  'partition_day',
  'metric',
  'from_day',
  'to_day',
  'timezone',
  'window_kind',
  'dimensions_json',
  'value',
  'numerator',
  'denominator',
  'quality',
  'methodology',
];
const REPORT_OBS_FIELDS = OBS_FIELDS.filter(
  (field) => field !== 'item_key' && field !== 'partition_day',
);
const RAW_OBS_SELECT = `SELECT o.* FROM observations o JOIN partitions p ON p.run_id=o.run_id AND p.resource_id=o.resource_id AND p.group_id=o.group_id AND p.day=o.partition_day JOIN runs r ON r.id=o.run_id AND r.status='success'`;
const reportStatements = {
  observations(resourceId: string, window: DateRange, limit: number): Statement {
    return {
      sql: `${RAW_OBS_SELECT.replace('SELECT o.*', `SELECT ${REPORT_OBS_FIELDS.map((field) => `o.${field}`).join(',')},r.started_at`)} WHERE o.resource_id=? AND o.partition_day>=? AND o.partition_day<=? ORDER BY o.partition_day,o.metric,o.dimensions_json LIMIT ?`,
      params: [resourceId, window.from, window.to, limit + 1],
    };
  },
  runs(limit: number, resourceId?: string): Statement {
    return {
      sql: `SELECT * FROM runs ${resourceId ? 'WHERE resource_id=?' : ''} ORDER BY started_at DESC,rowid DESC LIMIT ?`,
      params: resourceId ? [resourceId, limit] : [limit],
    };
  },
  latestRuns(resourceId: string): Statement {
    return {
      sql: `SELECT r.group_id,r.status,r.error_code
        FROM (SELECT DISTINCT resource_id,group_id FROM runs WHERE resource_id=?) d
        JOIN runs r ON r.rowid=(SELECT x.rowid FROM runs x
          WHERE x.resource_id=d.resource_id AND x.group_id=d.group_id AND x.id NOT GLOB 'history:*'
          ORDER BY x.started_at DESC,x.rowid DESC LIMIT 1)
        ORDER BY r.group_id`,
      params: [resourceId],
    };
  },
  annotations(resourceIds: string[], window: DateRange): Statement {
    return {
      sql: 'SELECT * FROM annotations WHERE resource_id IN (SELECT value FROM json_each(?)) AND date>=? AND date<=? ORDER BY date DESC,id',
      params: [json(resourceIds), window.from, window.to],
    };
  },
  inspections(resourceId: string, window: DateRange): Statement {
    return {
      sql: 'SELECT result_json FROM url_inspections WHERE resource_id=? AND substr(inspected_at,1,10)>=? AND substr(inspected_at,1,10)<=? ORDER BY inspected_at DESC,id LIMIT 10001',
      params: [resourceId, window.from, window.to],
    };
  },
};
const statementKey = (s: Statement) => JSON.stringify([s.sql, s.params ?? []]);
function leaseClaim(key: string, owner: string, ttlMs = 600000): Statement {
  return {
    sql: 'INSERT INTO leases(key,owner,expires_at) VALUES(?,?,unixepoch()*1000+?) ON CONFLICT(key) DO UPDATE SET owner=excluded.owner,expires_at=excluded.expires_at WHERE leases.expires_at<=unixepoch()*1000 RETURNING owner',
    params: [key, owner, ttlMs],
  };
}
function releaseLease(key: string, owner: string): Statement {
  return { sql: 'DELETE FROM leases WHERE key=? AND owner=?', params: [key, owner] };
}
function startRun(
  id: string,
  resource: Resource,
  group: string,
  window: DateRange,
  now: Date,
): Statement {
  return {
    sql: 'INSERT INTO runs(id,resource_id,group_id,from_day,to_day,status,started_at) VALUES(?,?,?,?,?,?,?)',
    params: [id, resource.id, group, window.from, window.to, 'running', now.toISOString()],
  };
}

// Captured statements return the same immutable array on every read. Only
// index a result when a second project actually reuses it. Store positions
// so ordinary annotations can be interleaved in the original SQL order.
type TimelineIndexes = WeakMap<Row[], Map<string, number[]> | null>;
function projectTimeline(rows: Row[], projectId: string, indexes?: TimelineIndexes) {
  const prefix = 'mention:' + projectId + ':';
  let groups = indexes?.get(rows);
  if (!indexes || groups === undefined) {
    indexes?.set(rows, null);
    return rows.filter(
      (x) => !String(x.id).startsWith('mention:') || String(x.id).startsWith(prefix),
    );
  }
  if (!groups) {
    groups = new Map();
    for (let i = 0; i < rows.length; i++) {
      const id = String(rows[i]!.id);
      let key = '';
      if (id.startsWith('mention:')) {
        const end = id.indexOf(':', 'mention:'.length);
        if (end < 0) continue;
        key = id.slice(0, end + 1);
      }
      const positions = groups.get(key);
      if (positions) positions.push(i);
      else groups.set(key, [i]);
    }
    indexes.set(rows, groups);
  }
  const ordinary = groups.get('') ?? [],
    own = groups.get(prefix) ?? [];
  if (ordinary.length === rows.length) return rows;
  const ordered =
    ordinary.length && own.length
      ? [...ordinary, ...own].sort((a, b) => a - b)
      : ordinary.length
        ? ordinary
        : own;
  return ordered.map((i) => rows[i]!);
}

export class Store {
  private timelineIndexes?: TimelineIndexes;
  constructor(readonly driver: SqlDriver) {}
  async migrate(): Promise<void> {
    await this.driver.batch(SCHEMA.map((sql) => ({ sql })));
    const version = await this.getSetting('schema_version');
    if (version !== '1')
      throw new RiscontroError('SCHEMA', 'Database schema version is unsupported.');
  }
  async getSetting(key: string): Promise<string | undefined> {
    const rows = await this.driver.all({
      sql: 'SELECT value FROM metadata WHERE key=?',
      params: [key],
    });
    return rows[0] ? String(rows[0].value) : undefined;
  }
  async setSetting(key: string, value: string): Promise<void> {
    await this.driver.batch([
      {
        sql: 'INSERT INTO metadata(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
        params: [key, value],
      },
    ]);
  }
  async register(input: Config, now = new Date()): Promise<void> {
    const config = parseConfig(input);
    const raw = json(config);
    // Avoid catalog rewrites on every collection; compare against persisted data,
    // not an isolate-only cache, so a different operator configuration is detected.
    const persisted = await this.getSetting('config');
    if (persisted === raw) return;
    const commands: Statement[] = [];
    const previous = persisted ? parseConfig(JSON.parse(persisted)) : undefined;
    if (previous) {
      const removed = previous.projects.filter(
        (p) => !config.projects.some((next) => next.id === p.id),
      );
      if (removed.length) {
        const linked = await this.driver.all({
          sql: "SELECT 1 FROM json_each(?) p WHERE EXISTS (SELECT 1 FROM metadata m WHERE m.key GLOB 'growth:campaign:'||p.value||':*' OR m.key GLOB 'growth:history:mention:'||p.value||':*') LIMIT 1",
          params: [json(removed.map((p) => p.id))],
        });
        if (linked.length)
          throw new RiscontroError(
            'CONFLICT',
            'Project removal would orphan campaign or engagement history. Keep its project ID.',
          );
      }
      const reviewed = await this.driver.all({
        sql: 'SELECT DISTINCT project_id FROM review_records',
      });
      if (reviewed.some((row) => !config.projects.some((project) => project.id === row.project_id)))
        throw new RiscontroError(
          'CONFLICT',
          'Project removal would orphan saved reviews. Retain the reviewed project identifier so its evidence remains readable and recoverable.',
        );
    }
    if (previous && previous.demo !== config.demo)
      throw new RiscontroError('CONFLICT', 'Synthetic and live data must use separate databases.');
    if (
      previous &&
      (
        await this.driver.all({
          sql: 'SELECT day FROM partitions UNION ALL SELECT inspected_at FROM url_inspections LIMIT 1',
        })
      ).length
    ) {
      assertHistoricalMappings(previous, config, dateInZone(now));
      for (const old of previous.resources) {
        const updated = config.resources.find((r) => r.id === old.id);
        if (
          old.provider === 'cloudflare' &&
          updated?.provider === 'cloudflare' &&
          old.hostname !== updated.hostname
        )
          throw new RiscontroError(
            'CONFLICT',
            'Changing a Cloudflare collection hostname would mix query scopes. Use a new resource ID and dated project mappings.',
          );
      }
    }

    const existing = await this.driver.all({ sql: 'SELECT * FROM resources' });
    if (existing.some((row) => !config.resources.some((r) => r.id === row.id)))
      throw new RiscontroError(
        'CONFLICT',
        'Resource removal would orphan collected history. Keep the resource with enabled:false instead.',
      );

    for (const r of config.resources) {
      const old = existing.find((x) => x.id === r.id),
        identity = resourceIdentity(r, config.connections);
      if (
        old &&
        old.identity !== identity &&
        !(
          r.provider === 'github' &&
          r.repositoryId &&
          old.provider_identity === `github:${r.repositoryId}`
        )
      )
        throw new RiscontroError(
          'CONFLICT',
          `Resource ${r.id} changed identity. Use a new resource ID or pin the verified provider ID.`,
        );
      commands.push({
        sql: 'INSERT INTO resources(id,provider,identity,config_json) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET identity=excluded.identity,config_json=excluded.config_json',
        params: [r.id, r.provider, identity, json(r)],
      });
    }
    const hash = await digest(raw);
    commands.push(
      {
        sql: 'INSERT OR IGNORE INTO config_versions(hash,created_at,config_json) VALUES(?,?,?)',
        params: [hash, now.toISOString(), raw],
      },
      {
        sql: "INSERT INTO metadata(key,value) VALUES('config',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params: [raw],
      },
    );
    await this.driver.batch(commands);
  }
  async getConfig(): Promise<Config | undefined> {
    const value = await this.getSetting('config');
    return value ? parseConfig(JSON.parse(value)) : undefined;
  }
  async acquire(key: string, owner: string, ttlMs = 600000): Promise<boolean> {
    // One atomic statement both fences a live owner and confirms ownership.
    // No separate read can race with the upsert, and D1 needs one round trip.
    const rows = await this.driver.all(leaseClaim(key, owner, ttlMs));
    return rows[0]?.owner === owner;
  }
  async release(key: string, owner: string): Promise<void> {
    await this.driver.batch([releaseLease(key, owner)]);
  }
  /** Commit the claim and running record together when the driver supports it.
   * Never hold a SQLite transaction open while awaiting provider I/O. */
  async startCollection(
    resource: Resource,
    group: string,
    window: DateRange,
    now: Date,
    owner: string,
  ) {
    const key = resource.id + ':' + group;
    if (this.driver.guardedBatch) {
      const id = crypto.randomUUID();
      const claimed = await this.driver.guardedBatch(leaseClaim(key, owner), [
        startRun(id, resource, group, window, now),
      ]);
      return claimed ? id : undefined;
    }
    if (!(await this.acquire(key, owner))) return;
    try {
      return await this.begin(resource, group, window, now);
    } catch (error) {
      await this.release(key, owner);
      throw error;
    }
  }
  async begin(
    resource: Resource,
    group: string,
    window: DateRange,
    now: Date,
    source: 'collector' | 'history' = 'collector',
  ): Promise<string> {
    // Archive runs are visible in audit history, never evidence of live provider health.
    const id = (source === 'history' ? 'history:' : '') + crypto.randomUUID();
    await this.driver.batch([startRun(id, resource, group, window, now)]);
    return id;
  }
  async fail(
    id: string,
    code: string,
    message: string,
    requests: number,
    now: Date,
    status: Run['status'] = 'failed',
    /** Due-time only: the provider's bounded wait for this dataset's failed run. */
    retry?: { dataset: string; notBefore: Date },
  ): Promise<void> {
    await this.driver.batch([
      // Evaluated before the update in the same atomic batch, so the row is
      // written only by the call that fails a still-running run. One row per
      // dataset, replaced by its next guided failure: no schema change.
      ...(retry
        ? [
            {
              sql: "INSERT INTO metadata(key,value) SELECT ?,? WHERE EXISTS (SELECT 1 FROM runs WHERE id=? AND status='running') ON CONFLICT(key) DO UPDATE SET value=excluded.value",
              params: [
                RETRY_GUIDANCE_PREFIX + retry.dataset,
                JSON.stringify({ run: id, notBefore: retry.notBefore.toISOString() }),
                id,
              ],
            },
          ]
        : []),
      {
        sql: "UPDATE runs SET status=?,finished_at=?,error_code=?,error_message=?,requests_count=? WHERE id=? AND status='running'",
        params: [status, now.toISOString(), code, message, requests, id],
      },
    ]);
  }
  async publish(
    id: string,
    resource: Resource,
    group: string,
    data: Collected,
    leaseKey: string,
    owner: string,
    requests: number,
    now: Date,
    maxRows: number,
    finishCollection = false,
  ): Promise<void> {
    validateCollected(data, resource.provider, maxRows);
    for (const a of data.annotations ?? [])
      invariant(a.resourceId === resource.id, 'Annotation belongs to a different resource.');
    if (data.identity) {
      const old = (
        await this.driver.all({
          sql: 'SELECT provider_identity FROM resources WHERE id=?',
          params: [resource.id],
        })
      )[0];
      if (old?.provider_identity && old.provider_identity !== data.identity)
        throw new RiscontroError(
          'CONFLICT',
          'The provider resource was replaced or its pinned identity changed. No history was overwritten.',
        );
    }
    // Stage immutable rows under the run ID. They are invisible until partition pointers switch.
    const stagedRow = (o: Observation) => ({
      run_id: id,
      item_key: observationKey(o),
      resource_id: resource.id,
      group_id: group,
      partition_day: o.to,
      metric: o.metric,
      from_day: o.from,
      to_day: o.to,
      timezone: o.timezone,
      window_kind: o.kind,
      dimensions_json: canonicalDimensions(o.dimensions),
      value: o.value,
      numerator: o.numerator ?? null,
      denominator: o.denominator ?? null,
      quality: o.quality,
      methodology: o.methodology,
    });
    // Keep small local writes in one commit. Bound lock duration and serialized
    // memory for larger publications. Materialize only the current chunk.
    const pending: Statement[] = [];
    const rows = data.observations;
    for (let i = 0; i < rows.length; i += 100) {
      const values = rows.slice(i, i + 100).map(stagedRow);
      const insert: Statement = {
        sql: `INSERT INTO observations(${OBS_FIELDS.join(',')}) SELECT ${OBS_FIELDS.map((f) => `json_extract(value,'$.${f}')`).join(',')} FROM json_each(?)`,
        params: [json(values)],
      };
      if (this.driver.guardedBatch && i + 100 >= rows.length) pending.push(insert);
      else await this.driver.batch([insert]);
    }
    const guard: Statement = {
      sql: `UPDATE runs SET status='success',finished_at=?,from_day=?,to_day=?,rows_count=?,requests_count=?,notes_json=?,completeness=? WHERE id=? AND status='running' AND EXISTS(SELECT 1 FROM leases WHERE key=? AND owner=? AND expires_at>unixepoch()*1000)`,
      params: [
        now.toISOString(),
        data.range.from,
        data.range.to,
        rows.length,
        requests,
        json(data.notes),
        data.completeness,
        id,
        leaseKey,
        owner,
      ],
    };
    const commands: Statement[] = [
      {
        sql: `INSERT INTO partitions(resource_id,group_id,day,run_id) SELECT ?,?,value,? FROM json_each(?) WHERE EXISTS(SELECT 1 FROM runs WHERE id=? AND status='success') ${id.startsWith('history:') ? '' : 'ON CONFLICT(resource_id,group_id,day) DO UPDATE SET run_id=excluded.run_id'}`,
        // These registries return sparse fixed feeds and cannot confirm the
        // absence of an older bucket. Replace only explicitly returned days.
        params: [
          resource.id,
          group,
          id,
          json(
            id.startsWith('history:') ||
              resource.provider === 'pypi' ||
              (resource.provider === 'artifacthub' && group === 'views')
              ? [...new Set(data.observations.map((o) => o.to))]
              : days(data.range),
          ),
          id,
        ],
      },
    ];
    if (data.identity)
      commands.push({
        sql: "UPDATE resources SET provider_identity=? WHERE id=? AND EXISTS(SELECT 1 FROM runs WHERE id=? AND status='success')",
        params: [data.identity, resource.id, id],
      });
    if (data.annotations?.length)
      commands.push({
        sql: "INSERT INTO annotations(id,resource_id,date,title,url,kind) SELECT json_extract(value,'$.id'),json_extract(value,'$.resourceId'),json_extract(value,'$.date'),json_extract(value,'$.title'),json_extract(value,'$.url'),json_extract(value,'$.kind') FROM json_each(?) WHERE EXISTS(SELECT 1 FROM runs WHERE id=? AND status='success') ON CONFLICT(id) DO UPDATE SET title=excluded.title,url=excluded.url,date=excluded.date",
        params: [json(data.annotations), id],
      });
    let published: boolean;
    if (this.driver.guardedBatch) {
      if (finishCollection) commands.push(releaseLease(leaseKey, owner));
      published = await this.driver.guardedBatch({ ...guard, sql: guard.sql + ' RETURNING id' }, [
        ...pending,
        ...commands,
      ]);
    } else {
      await this.driver.batch([guard, ...commands]);
      published =
        (await this.driver.all({ sql: 'SELECT status FROM runs WHERE id=?', params: [id] }))[0]
          ?.status === 'success';
    }
    if (!published)
      throw new RiscontroError(
        'LEASE_LOST',
        'Collection lease expired or was replaced; staged data was not published.',
      );
  }
  /** Daily points for the hosted project view. Read only current partitions.
   * Keep release assets and overlapping version windows out of totals. */
  async projectHistory(window: DateRange) {
    range(window.from, window.to, 364);
    const rows = await this.driver.all({
      sql:
        RAW_OBS_SELECT.replace(
          'SELECT o.*',
          'SELECT o.resource_id,o.partition_day AS day,o.metric,o.methodology,o.quality,o.value',
        ) +
        " WHERE o.partition_day BETWEEN ? AND ? AND o.from_day=o.partition_day AND o.to_day=o.partition_day AND o.timezone='UTC' AND o.dimensions_json='{}'" +
        " AND ((o.resource_id='repository' AND o.group_id='repository' AND o.metric IN ('github.stars','github.forks','github.open_issues') AND o.methodology='v1' AND o.window_kind='snapshot')" +
        " OR (o.group_id='downloads' AND o.window_kind='daily' AND ((o.resource_id='package' AND o.metric='npm.downloads' AND o.methodology IN ('npm-download-counts-v1','archive-npm-v1'))" +
        " OR (o.resource_id='python' AND o.metric='pypi.downloads' AND o.methodology IN ('pypistats-without-mirrors-v1','archive-pypistats-without-mirrors-v1')))))" +
        ' ORDER BY o.partition_day LIMIT 1821',
      params: [window.from, window.to],
    });
    invariant(rows.length <= 1820, 'Too many project readings.');
    const releases = await this.driver.all({
      sql: "SELECT date,title FROM annotations WHERE resource_id='repository' AND kind='release' AND date BETWEEN ? AND ? ORDER BY date DESC,id LIMIT 105",
      params: [window.from, window.to],
    });
    return { rows, releases };
  }
  /** Hosted website workspaces have a single pinned Cloudflare site.
   * Never sum page rows, sampled days or competing methodologies. */
  async websiteVisitDays(resourceId: string, from: string, to: string) {
    range(from, to, 364);
    const rows = await this.driver.all({
      sql:
        RAW_OBS_SELECT.replace('SELECT o.*', 'SELECT o.partition_day AS day, o.value AS visits') +
        " WHERE o.resource_id=? AND o.group_id='totals' AND o.metric='cloudflare.visits' AND o.methodology='cf-rum-visits-v1' AND o.quality='observed' AND o.from_day=o.partition_day AND o.to_day=o.partition_day AND o.partition_day BETWEEN ? AND ? LIMIT 365",
      params: [resourceId, from, to],
    });
    const counts = new Map<string, number>();
    for (const row of rows) {
      const date = String(row.day);
      if (counts.has(date) || !Number.isSafeInteger(row.visits) || rows.length > 364)
        throw new RiscontroError('CONFLICT', 'Ambiguous daily visits.');
      counts.set(date, Number(row.visits));
    }
    return counts;
  }
  /** One bounded read for all of a website owner's dedicated landing pages. */
  async landingPages(resourceId: string, hostname: string, window: DateRange, paths: string[]) {
    range(window.from, window.to, 14);
    invariant(
      paths.length > 0 && paths.length <= 3 && daysBetween(window.from, window.to) === 14,
      'Choose up to three paths and two weeks.',
    );
    const split = addDays(window.to, -6);
    const rows = await this.driver.all({
      sql:
        RAW_OBS_SELECT.replace(
          'SELECT o.*',
          "SELECT json_extract(o.dimensions_json,'$.path') AS path, o.partition_day AS day, MAX(o.value) AS views",
        ) +
        " WHERE o.resource_id=? AND o.group_id='pages' AND o.metric='cloudflare.pageviews' AND o.partition_day BETWEEN ? AND ? AND json_extract(o.dimensions_json,'$.hostname')=?" +
        " AND json_extract(o.dimensions_json,'$.path') IN (" +
        paths.map(() => '?').join(',') +
        ')' +
        " GROUP BY json_extract(o.dimensions_json,'$.path'),o.partition_day HAVING COUNT(*)=1 AND MIN(o.quality='observed' AND o.methodology='cf-rum-pageload-count-v1' AND o.from_day=o.partition_day AND o.to_day=o.partition_day AND r.completeness IS 'complete')=1 LIMIT 42",
      params: [resourceId, window.from, window.to, hostname, ...paths],
    });
    return paths.map((path) => {
      const earlier = { days: 0, views: 0 },
        latest = { days: 0, views: 0 };
      for (const row of rows) {
        if (row.path !== path || !Number.isSafeInteger(row.views)) continue;
        const bucket = String(row.day) < split ? earlier : latest;
        bucket.days++;
        bucket.views += Number(row.views);
      }
      return { path, earlier, latest };
    });
  }
  /** One result per path with every daily bucket present and unsampled.
   * A follow-up can read just its selected path, even after it leaves the top pages. */
  async websitePages(resourceId: string, hostname: string, window: DateRange, path?: string) {
    range(window.from, window.to, 14);
    const size = daysBetween(window.from, window.to);
    const rows = await this.driver.all({
      sql:
        'SELECT * FROM (' +
        RAW_OBS_SELECT.replace(
          'SELECT o.*',
          "SELECT json_extract(o.dimensions_json,'$.path') AS path, SUM(CASE WHEN o.partition_day<? THEN o.value ELSE 0 END) AS earlier, SUM(CASE WHEN o.partition_day>=? THEN o.value ELSE 0 END) AS latest",
        ) +
        " WHERE o.resource_id=? AND o.group_id='pages' AND o.metric='cloudflare.pageviews' AND o.partition_day BETWEEN ? AND ? AND json_extract(o.dimensions_json,'$.hostname')=?" +
        (path === undefined ? '' : " AND json_extract(o.dimensions_json,'$.path')=?") +
        " GROUP BY json_extract(o.dimensions_json,'$.path') HAVING COUNT(*)=? AND COUNT(DISTINCT o.partition_day)=? AND MIN(o.quality='observed' AND o.methodology='cf-rum-pageload-count-v1' AND o.from_day=o.partition_day AND o.to_day=o.partition_day AND r.completeness IS 'complete')=1)" +
        (size === 14 ? ' WHERE earlier-latest>=10 AND latest*4<=earlier*3' : '') +
        ' ORDER BY earlier-latest DESC,path LIMIT 1',
      params: [
        addDays(window.to, -6),
        addDays(window.to, -6),
        resourceId,
        window.from,
        window.to,
        hostname,
        ...(path === undefined ? [] : [path]),
        size,
        size,
      ],
    });
    const row = rows[0];
    if (
      !row ||
      typeof row.path !== 'string' ||
      !Number.isSafeInteger(row.earlier) ||
      !Number.isSafeInteger(row.latest)
    )
      return;
    return { path: row.path, earlier: Number(row.earlier), latest: Number(row.latest) };
  }
  async observations(
    resourceId: string,
    window: DateRange,
    limit = 100000,
  ): Promise<StoredObservation[]> {
    range(window.from, window.to, 3660);
    const rows = await this.driver.all(reportStatements.observations(resourceId, window, limit));
    if (rows.length > limit)
      throw new RiscontroError('ROW_LIMIT', 'Report row budget exceeded. Narrow the date range.');
    return rows.map(observation);
  }
  async runs(limit = 1000, resourceId?: string): Promise<Run[]> {
    return (await this.driver.all(reportStatements.runs(limit, resourceId))).map(run);
  }
  /** Minimal warning evidence, one latest outcome per group regardless of run volume. */
  async latestRuns(resourceId: string): Promise<Pick<Run, 'group' | 'status' | 'code'>[]> {
    return (await this.driver.all(reportStatements.latestRuns(resourceId))).map((row) => ({
      group: String(row.group_id),
      status: row.status as Run['status'],
      code: row.error_code as Run['code'],
    }));
  }
  /** Latest state per dataset, independent of total historical run volume. */
  async runHeads(): Promise<{ latest: Run[]; successful: Run[] }> {
    const query = (successful: boolean) => ({
      sql: `SELECT r.* FROM (SELECT DISTINCT resource_id,group_id FROM runs) d
        JOIN runs r ON r.rowid=(SELECT x.rowid FROM runs x
          WHERE x.resource_id=d.resource_id AND x.group_id=d.group_id AND x.id NOT GLOB 'history:*'
          ${successful ? "AND x.status='success'" : ''}
          ORDER BY x.started_at DESC,x.rowid DESC LIMIT 1)
        ORDER BY r.resource_id,r.group_id`,
    });
    const [latest, successful] = await this.driver.readBatch([query(false), query(true)]);
    return { latest: (latest ?? []).map(run), successful: (successful ?? []).map(run) };
  }
  /** For a bounded registry or GitHub selection, seek into runs_resource_time.
   * Other providers keep the calendar-aware scan, which may include extra
   * datasets. Callers still filter the result through dueJobs. */
  async schedulingHeads(selected: readonly Dataset[]) {
    if (
      selected.length > 1000 ||
      selected.some(({ resource }) => resource.provider !== 'github' && !isPublicRegistry(resource))
    )
      return this.regularRunHeads();
    const keys = json(selected.map(({ resource, group }) => [resource.id, group]));
    const query = (successful: boolean): Statement => ({
      sql: `SELECT r.* FROM json_each(?) d
        JOIN runs r ON r.rowid=(SELECT x.rowid FROM runs x
          WHERE x.resource_id=json_extract(d.value,'$[0]') AND x.group_id=json_extract(d.value,'$[1]')
          AND x.id NOT GLOB 'history:*' AND x.to_day>=date(substr(x.started_at,1,10),'-1 day')
          ${successful ? "AND x.status='success'" : ''}
          ORDER BY x.started_at DESC,x.rowid DESC LIMIT 1)
        ORDER BY r.resource_id,r.group_id`,
      params: [keys],
    });
    const [latest, successful, guidance] = await this.driver.readBatch([
      query(false),
      query(true),
      RETRY_GUIDANCE_ROWS,
    ]);
    return {
      latest: (latest ?? []).map(run),
      successful: (successful ?? []).map(run),
      retryGuidance: (guidance ?? []).flatMap(storedRetryGuidance),
      unresolved: [] as string[],
    };
  }
  /**
   * Due-time only: the newest *regular* run of each dataset, any status and
   * successful, where regular means the window ended on or after the last
   * complete source day when the run started. Older historical backfills are
   * thereby excluded, and refresh intervals longer than one day survive
   * midnight. Existing runHeads() and health semantics are unchanged.
   *
   * SQLite has no IANA calendar. UTC sources are matched exactly in SQL. For
   * Pacific and site-timezone sources SQL selects a two-day superset, newest
   * first, and the exact source calendar is applied here, reading further
   * pages while a newer borderline window is in the way. The scan is bounded
   * to REGULAR_SCAN_ROWS rows per dataset: beyond that the dataset is listed
   * as unresolved rather than guessed.
   */
  async regularRunHeads(): Promise<{
    latest: Run[];
    successful: Run[];
    retryGuidance: RetryGuidance[];
    unresolved: string[];
  }> {
    const band = "r.to_day>=date(substr(r.started_at,1,10),'-2 day')";
    const first = (successOnly: boolean): Statement => ({
      sql:
        "SELECT * FROM (SELECT r.*,r.rowid AS row_order,z.provider AS source_provider,json_extract(z.config_json,'$.timezone') AS source_zone,z.provider IN ('gsc','plausible','matomo','bing') AS zoned,ROW_NUMBER() OVER (PARTITION BY r.resource_id,r.group_id ORDER BY r.started_at DESC,r.rowid DESC) AS rank " +
        'FROM runs r JOIN resources z ON z.id=r.resource_id ' +
        `WHERE r.id NOT GLOB 'history:*' AND CASE WHEN z.provider IN ('gsc','plausible','matomo','bing') THEN ${band} ELSE r.to_day>=date(substr(r.started_at,1,10),'-1 day') END` +
        (successOnly ? " AND r.status='success'" : '') +
        ') WHERE rank<=CASE WHEN zoned THEN ? ELSE 1 END ORDER BY resource_id,group_id,rank',
      params: [REGULAR_FIRST_PAGE],
    });
    const [latest, successful, guidance] = await this.driver.readBatch([
      first(false),
      first(true),
      RETRY_GUIDANCE_ROWS,
    ]);
    const unresolved = new Set<string>();
    const heads = async (rows: Row[], successOnly: boolean): Promise<Run[]> => {
      const datasets = new Map<string, Row[]>();
      for (const row of rows) {
        const key = `${String(row.resource_id)}:${String(row.group_id)}`;
        datasets.set(key, [...(datasets.get(key) ?? []), row]);
      }
      const found: Run[] = [];
      for (const [key, firstPage] of datasets) {
        const { source_provider, source_zone, zoned, resource_id, group_id } = firstPage[0]!;
        const zone = sourceZone(String(source_provider), source_zone as string | null);
        let page = firstPage,
          size = REGULAR_FIRST_PAGE,
          scanned = 0;
        for (;;) {
          const head = page.map(run).find((candidate) => isRegularRun(zone, candidate));
          if (head) {
            found.push(head);
            break;
          }
          scanned += page.length;
          // A short page is the end of the band: no regular run exists.
          if (!Number(zoned) || page.length < size) break;
          if (scanned >= REGULAR_SCAN_ROWS) {
            unresolved.add(key);
            break;
          }
          const last = page.at(-1)!;
          size = Math.min(REGULAR_PAGE, REGULAR_SCAN_ROWS - scanned);
          page = await this.driver.all({
            sql:
              `SELECT r.*,r.rowid AS row_order FROM runs r WHERE r.resource_id=? AND r.group_id=? AND r.id NOT GLOB 'history:*' AND ${band}` +
              (successOnly ? " AND r.status='success'" : '') +
              ' AND (r.started_at<? OR (r.started_at=? AND r.rowid<?)) ORDER BY r.started_at DESC,r.rowid DESC LIMIT ?',
            params: [
              String(resource_id),
              String(group_id),
              String(last.started_at),
              String(last.started_at),
              Number(last.row_order),
              size,
            ],
          });
        }
      }
      return found;
    };
    return {
      latest: await heads(latest ?? [], false),
      successful: await heads(successful ?? [], true),
      retryGuidance: (guidance ?? []).flatMap(storedRetryGuidance),
      unresolved: [...unresolved].sort(),
    };
  }
  /** Stored provider waits, for operator visibility; scheduling reads them with its heads. */
  async retryGuidance(): Promise<RetryGuidance[]> {
    return (await this.driver.all(RETRY_GUIDANCE_ROWS)).flatMap(storedRetryGuidance);
  }
  async observedThrough(): Promise<{ resourceId: string; group: string; date: string }[]> {
    const rows = await this.driver.all({
      sql: `SELECT o.resource_id,o.group_id,MAX(o.partition_day) AS day FROM observations o JOIN partitions p ON p.run_id=o.run_id AND p.resource_id=o.resource_id AND p.group_id=o.group_id AND p.day=o.partition_day JOIN runs r ON r.id=o.run_id AND r.status='success' GROUP BY o.resource_id,o.group_id`,
    });
    return rows.map((r) => ({
      resourceId: String(r.resource_id),
      group: String(r.group_id),
      date: String(r.day),
    }));
  }
  /** Skip sparse local imports so the provider cursor never jumps over intervening dates. */
  async earliestPublished(
    datasets: { resourceId: string; group: string }[],
  ): Promise<{ resourceId: string; group: string; date: string }[]> {
    if (!datasets.length) return [];
    // One bound list and an indexed lookup per dataset. A large catalog no
    // longer consumes one D1 batch statement per dataset to choose ONE job.
    const results = await this.driver.all({
      sql: `SELECT (SELECT MIN(day) FROM partitions
        WHERE resource_id=json_extract(d.value,'$[0]') AND group_id=json_extract(d.value,'$[1]')
        AND run_id NOT GLOB 'history:*') AS day FROM json_each(?) d ORDER BY d.key`,
      params: [json(datasets.map((d) => [d.resourceId, d.group]))],
    });
    invariant(results.length === datasets.length, 'Incomplete history selection.');
    return datasets.flatMap((d, i) => {
      const day = results[i]?.day;
      return typeof day === 'string' ? [{ ...d, date: day }] : [];
    });
  }
  async coverage(
    resourceId: string,
    window: DateRange,
  ): Promise<
    {
      group: string;
      day: string;
      runId: string;
      status: string;
      completeness: string;
      collectedAt: string;
    }[]
  > {
    return (
      await this.driver.all({
        sql: `SELECT p.group_id,p.day,p.run_id,r.status,r.completeness,r.started_at FROM partitions p JOIN runs r ON r.id=p.run_id WHERE p.resource_id=? AND p.day>=? AND p.day<=?`,
        params: [resourceId, window.from, window.to],
      })
    ).map((x) => ({
      group: String(x.group_id),
      day: String(x.day),
      runId: String(x.run_id),
      status: String(x.status),
      completeness: String(x.completeness),
      collectedAt: String(x.started_at),
    }));
  }
  async annotations(
    resourceIds: string[],
    window: DateRange,
    projectId?: string,
  ): Promise<Annotation[]> {
    if (!resourceIds.length) return [];
    const rows = await this.driver.all(reportStatements.annotations(resourceIds, window));
    // A snapshot can reuse one resource query across many projects. Avoid
    // constructing every other project's private discussion objects.
    const selected = projectId ? projectTimeline(rows, projectId, this.timelineIndexes) : rows;
    return selected.map((x) => ({
      id: String(x.id),
      resourceId: String(x.resource_id),
      date: String(x.date),
      title: String(x.title),
      url: typeof x.url === 'string' ? x.url : undefined,
      kind: x.kind as Annotation['kind'],
    }));
  }
  async addAnnotation(a: Annotation): Promise<void> {
    day(a.date);
    invariant(
      a.title.length > 0 && a.title.length <= 160 && !/[\u0000-\u001f]/.test(a.title),
      'Invalid annotation title.',
    );
    if (a.url) {
      const u = new URL(a.url);
      invariant(
        ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password,
        'Unsafe annotation URL.',
      );
    }
    invariant(
      (
        await this.driver.all({
          sql: 'SELECT id FROM resources WHERE id=?',
          params: [a.resourceId],
        })
      ).length === 1,
      'Annotation resource is unknown.',
    );
    await this.driver.batch([
      {
        sql: 'INSERT INTO annotations(id,resource_id,date,title,url,kind) VALUES(?,?,?,?,?,?)',
        params: [a.id, a.resourceId, a.date, a.title, a.url ?? null, a.kind],
      },
    ]);
  }
  async reviewRecord(id: string): Promise<ReviewRecord | undefined> {
    invariant(REVIEW_ID.test(id), 'Invalid review identifier.');
    const rows = await this.driver.all({
      sql: 'SELECT record_json FROM review_records WHERE id=?',
      params: [id],
    });
    return rows[0] ? validateReviewRecord(JSON.parse(String(rows[0].record_json))) : undefined;
  }
  async reviewRecords(projectId: string, limit = 20): Promise<ReviewRecord[]> {
    invariant(
      Number.isSafeInteger(limit) && limit > 0 && limit <= 100,
      'Invalid review page size.',
    );
    return (
      await this.driver.all({
        sql: 'SELECT record_json FROM review_records WHERE project_id=? ORDER BY created_at DESC,id LIMIT ?',
        params: [projectId, limit],
      })
    ).map((row) => validateReviewRecord(JSON.parse(String(row.record_json))));
  }
  /** Append-only. A retry with the same input returns the first frozen snapshot. */
  async addReviewRecord(input: ReviewRecord): Promise<ReviewRecord> {
    const config = await this.getConfig();
    invariant(config, 'Register configuration before storing a review.');
    const record = validateReviewRecord(input, config);
    await verifyReviewEvidence(record);
    if (record.followUpOf) {
      const parent = await this.reviewRecord(record.followUpOf);
      invariant(
        parent?.projectId === record.projectId,
        'Follow-up review is missing or belongs to another project.',
      );
    }
    await this.driver.batch([
      {
        sql: 'INSERT INTO review_records(id,project_id,created_at,record_json) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING',
        params: [record.id, record.projectId, record.createdAt, json(record)],
      },
    ]);
    const stored = await this.reviewRecord(record.id);
    invariant(stored, 'Review publication did not produce a record.');
    assertSameReview(stored, reviewInput(record));
    return stored;
  }
  /** Append normalized attempts atomically. Failed/unknown attempts never overwrite successes. */
  async addInspections(input: Inspection[]): Promise<void> {
    invariant(input.length > 0 && input.length <= 20, 'Invalid inspection write budget.');
    const config = await this.getConfig();
    invariant(config, 'Register configuration before storing inspections.');
    const rows = input.map((row) => {
      const resource = config.resources.find((r) => r.id === row.resourceId);
      invariant(resource, 'Unknown inspection resource.');
      return validateInspection(row, resource);
    });
    await this.driver.batch(
      rows.map((row) => ({
        sql: 'INSERT INTO url_inspections(id,resource_id,url,inspected_at,result_json) VALUES(?,?,?,?,?)',
        params: [row.id, row.resourceId, row.url, row.inspectedAt, json(row)],
      })),
    );
  }
  async inspections(resourceId: string, window: DateRange): Promise<Inspection[]> {
    range(window.from, window.to, 3660);
    const rows = await this.driver.all(reportStatements.inspections(resourceId, window));
    if (rows.length > 10000)
      throw new RiscontroError(
        'ROW_LIMIT',
        'Inspection report budget exceeded. Narrow the date range.',
      );
    return rows.map((row) => JSON.parse(String(row.result_json)) as Inspection);
  }
  /** Group contiguous projects without splitting a project or losing shared-source deduplication. */
  private *reportPages(config: Config, window: DateRange) {
    range(window.from, window.to);
    const observationWindow = { from: previous(window).from, to: window.to };
    let pending = new Map<string, Statement>();
    let projects: Config['projects'] = [];
    const search = new Set(config.resources.filter((r) => r.provider === 'gsc').map((r) => r.id));
    for (const project of config.projects) {
      const next = new Map<string, Statement>();
      const add = (statement: Statement) => next.set(statementKey(statement), statement);
      const ids = [...new Set(project.resources.map((binding) => binding.resource))];
      for (const id of ids) {
        add(reportStatements.observations(id, observationWindow, 100000));
        add(reportStatements.latestRuns(id));
        if (search.has(id)) add(reportStatements.inspections(id, window));
      }
      if (ids.length) add(reportStatements.annotations(ids, window));
      const extra = [...next.keys()].filter((key) => !pending.has(key)).length;
      if (projects.length && pending.size + extra > 40) {
        yield { projects, pending };
        projects = [];
        pending = new Map();
      }
      projects.push(project);
      for (const [k, v] of next) pending.set(k, v);
    }
    if (projects.length) yield { projects, pending };
  }

  async *reportingPages(config: Config, window: DateRange) {
    for (const { projects, pending } of this.reportPages(config, window)) {
      // A single oversized project retains the existing per-source fallback.
      const store = pending.size > 40 ? this : await this.capture(pending);
      try {
        yield { projects, store };
      } finally {
        if (store !== this) store.driver.close?.();
      }
    }
  }

  /** Saved reviews require one atomic snapshot, never a sequence of pages. */
  async reportingSnapshot(
    config: Config,
    window: DateRange,
    options: { required?: boolean } = {},
  ): Promise<Store> {
    const first = this.reportPages(config, window).next().value;
    if (!first) return this.capture(new Map());
    if (first.projects.length !== config.projects.length || first.pending.size > 40) {
      if (options.required)
        throw new RiscontroError(
          'ROW_LIMIT',
          'Report exceeds the 40-statement atomic snapshot budget. A saved review cannot use live-read fallback.',
        );
      return this;
    }
    return this.capture(first.pending);
  }
  private async capture(pending: Map<string, Statement>): Promise<Store> {
    const statements = [...pending.values()];
    const results = await this.driver.readBatch(statements);
    invariant(results.length === statements.length, 'Incomplete portfolio snapshot.');
    const values = new Map(
      statements.map((statement, i) => [statementKey(statement), results[i]!]),
    );
    const read = (statement: Statement): Row[] => {
      const rows = values.get(statementKey(statement));
      if (!rows) throw new RiscontroError('CONFIG', 'Read is outside this report snapshot.');
      return rows;
    };
    const snapshot = new Store({
      async all<T extends Record<string, unknown>>(statement: Statement): Promise<T[]> {
        return read(statement) as T[];
      },
      async readBatch(input: Statement[]) {
        return input.map(read);
      },
      async batch() {
        throw new RiscontroError('CONFIG', 'Report snapshots are read-only.');
      },
      close() {
        values.clear();
      },
    });
    snapshot.timelineIndexes = new WeakMap();
    return snapshot;
  }
  async export(maxRows = 100000): Promise<Archive> {
    invariant(
      Number.isSafeInteger(maxRows) && maxRows > 0 && maxRows <= 100000,
      'Invalid export row budget.',
    );
    // Read locks, configuration and every table in ONE SQL transaction. Checking
    // leases before separate SELECT calls leaves a race with newly starting jobs.
    const [
      locks = [],
      configRows = [],
      resources = [],
      runs = [],
      partitions = [],
      observations = [],
      annotations = [],
      inspections = [],
      guidance = [],
      newer = [],
      reviewBudget = [],
      reviews = [],
      growthBudget = [],
      growth = [],
    ] = await this.driver.readBatch([
      { sql: 'SELECT key FROM leases WHERE expires_at>unixepoch()*1000' },
      { sql: "SELECT value FROM metadata WHERE key='config'" },
      { sql: 'SELECT * FROM resources' },
      {
        // The last branch keeps the failed run of every stored provider wait,
        // however many newer runs other datasets have: one per dataset at most.
        sql:
          "SELECT * FROM runs WHERE status!='running' AND (id IN (SELECT run_id FROM partitions) OR id IN (SELECT id FROM runs WHERE status!='running' ORDER BY started_at DESC LIMIT 1000) OR id IN (" +
          GUIDED_RUN_IDS +
          ')) ORDER BY rowid',
        params: RETRY_GUIDANCE_ROWS.params,
      },
      { sql: 'SELECT * FROM partitions' },
      { sql: RAW_OBS_SELECT + ' LIMIT ?', params: [maxRows + 1] },
      { sql: 'SELECT * FROM annotations' },
      { sql: 'SELECT * FROM url_inspections LIMIT ?', params: [maxRows + 1] },
      RETRY_GUIDANCE_ROWS,
      {
        // Runs of a guided dataset newer than its guided run, newest first,
        // for the exact check below of whether the wait is still in force.
        sql:
          "SELECT r.resource_id,r.group_id,r.to_day,r.started_at,z.provider AS source_provider,json_extract(z.config_json,'$.timezone') AS source_zone " +
          'FROM metadata m JOIN runs g ON g.id=' +
          GUIDED_RUN_ID +
          " JOIN runs r ON r.resource_id=g.resource_id AND r.group_id=g.group_id AND r.id NOT GLOB 'history:*' AND r.status!='running' AND (r.started_at>g.started_at OR (r.started_at=g.started_at AND r.rowid>g.rowid)) " +
          'JOIN resources z ON z.id=r.resource_id ' +
          "WHERE m.key>=? AND m.key<? AND m.key=?||g.resource_id||':'||g.group_id AND r.to_day>=date(substr(r.started_at,1,10),'-2 day') " +
          'ORDER BY r.started_at DESC LIMIT ?',
        params: [
          ...(RETRY_GUIDANCE_ROWS.params ?? []),
          RETRY_GUIDANCE_PREFIX,
          SUPERSEDING_RUNS + 1,
        ],
      },
      {
        sql: 'SELECT count(*) AS count,coalesce(sum(length(CAST(record_json AS BLOB))),0) AS bytes FROM review_records',
      },
      {
        sql: 'SELECT * FROM review_records WHERE (SELECT coalesce(sum(length(CAST(record_json AS BLOB))),0) FROM review_records)<=16777216 ORDER BY created_at,id LIMIT 1001',
      },
      {
        sql: "SELECT coalesce(sum(length(CAST(value AS BLOB))),0) AS bytes FROM metadata WHERE key GLOB 'growth:*'",
      },
      {
        sql: "SELECT key,value FROM metadata WHERE key GLOB 'growth:*' AND (SELECT coalesce(sum(length(CAST(value AS BLOB))),0) FROM metadata WHERE key GLOB 'growth:*')<=16777216 ORDER BY key",
      },
    ]);
    if (locks.length)
      throw new RiscontroError('CONFLICT', 'Wait for active collection jobs before exporting.');
    if (!configRows[0]) throw new RiscontroError('CONFIG', 'No configuration is registered.');
    const config = parseConfig(JSON.parse(String(configRows[0].value)));
    if (
      observations.length > maxRows ||
      Number(growthBudget[0]?.bytes ?? 0) > 16777216 ||
      inspections.length > maxRows ||
      Number(reviewBudget[0]?.count ?? 0) > Math.min(maxRows, 1000) ||
      Number(reviewBudget[0]?.bytes ?? 0) > 16777216
    )
      throw new RiscontroError(
        'ROW_LIMIT',
        'Export exceeds the bounded row limit. Use an encrypted database backup for a larger installation.',
      );
    // A wait leaves with its failed run, in the form the scheduler would honor,
    // so a restore cannot retry before the provider's stated time. It is left
    // behind only when this snapshot shows a newer regular run of its dataset,
    // which already made it inert. If that list was cut short, it is kept.
    const exported = new Map(runs.map((r) => [String(r.id), r]));
    const superseded = new Set(
      newer
        .filter((r) =>
          isRegularRun(sourceZone(String(r.source_provider), r.source_zone as string | null), {
            to: String(r.to_day),
            startedAt: String(r.started_at),
          }),
        )
        .map((r) => `${String(r.resource_id)}:${String(r.group_id)}`),
    );
    const retryGuidance = guidance.flatMap(storedRetryGuidance).flatMap((hint) => {
      const run = exported.get(hint.runId);
      if (
        superseded.has(hint.dataset) ||
        run?.status !== 'failed' ||
        run.error_code !== 'RATE_LIMIT' ||
        hint.dataset !== `${String(run.resource_id)}:${String(run.group_id)}`
      )
        return [];
      const until = Date.parse(hint.notBefore);
      if (!(until > Date.parse(String(run.finished_at ?? run.started_at)))) return [];
      return [{ ...hint, notBefore: new Date(Math.min(until, RETRY_HOLD_INSTANT)).toISOString() }];
    });
    // Abandoned running jobs have no published partitions; omit them rather than
    // producing a backup our own importer cannot restore.
    return {
      format: 'bronto-pulse',
      version: 1,
      exportedAt: new Date().toISOString(),
      config,
      resources,
      runs,
      partitions,
      observations,
      annotations,
      inspections,
      ...(growth.length ? { growth } : {}),
      ...(reviews.length ? { reviews } : {}),
      ...(retryGuidance.length ? { retryGuidance } : {}),
    };
  }
  async import(input: unknown): Promise<void> {
    const a = input as Archive;
    invariant(a && a.format === 'bronto-pulse' && a.version === 1, 'Unsupported archive format.');
    const config = parseConfig(a.config);
    const inspections = a.inspections === undefined ? [] : a.inspections;
    const reviews = a.reviews === undefined ? [] : a.reviews;
    invariant(
      Array.isArray(reviews) &&
        reviews.length <= 1000 &&
        new TextEncoder().encode(JSON.stringify(reviews)).byteLength <= 16777216,
      'Invalid archived review budget.',
    );
    invariant(
      Array.isArray(inspections) && inspections.length <= 100000,
      'Invalid archived inspection budget.',
    );
    for (const key of ['resources', 'runs', 'partitions', 'observations', 'annotations'] as const)
      invariant(
        Array.isArray(a[key]) && a[key].length <= 100000,
        'Archive table exceeds its import budget.',
      );
    invariant(
      a.resources.length === config.resources.length,
      'Archive catalog does not match the configuration.',
    );
    if ((await this.driver.all({ sql: 'SELECT id FROM resources LIMIT 1' })).length)
      throw new RiscontroError(
        'CONFLICT',
        'Import requires an empty database; history is never merged implicitly.',
      );
    const resourceIds = new Set(config.resources.map((x) => x.id));
    const runMap = new Map(a.runs.map((x) => [String(x.id), x]));
    invariant(
      new Set(a.resources.map((r) => r.id)).size === a.resources.length,
      'Duplicate archived resource.',
    );
    invariant(runMap.size === a.runs.length, 'Duplicate archived run.');
    for (const row of a.resources) {
      const resource = config.resources.find((r) => r.id === row.id);
      invariant(
        resource &&
          row.provider === resource.provider &&
          row.identity === resourceIdentity(resource, config.connections),
        'Invalid archived resource identity.',
      );
      invariant(typeof row.config_json === 'string', 'Invalid archived resource configuration.');
      const isolated = parseConfig({
        ...config,
        resources: config.resources.map((r) =>
          r.id === resource.id ? JSON.parse(String(row.config_json)) : r,
        ),
      });
      invariant(
        json(isolated.resources.find((r) => r.id === resource.id)) === json(resource),
        'Archived resource configuration does not match the catalog.',
      );
    }
    for (const row of a.annotations) {
      invariant(
        typeof row.id === 'string' &&
          row.id.length > 0 &&
          row.id.length <= 160 &&
          resourceIds.has(String(row.resource_id)),
        'Invalid archived annotation reference.',
      );
      invariant(
        typeof row.title === 'string' &&
          row.title.length > 0 &&
          row.title.length <= 160 &&
          !/[\u0000-\u001f]/.test(row.title),
        'Invalid archived annotation title.',
      );
      day(String(row.date));
      invariant(['release', 'note'].includes(String(row.kind)), 'Invalid annotation kind.');
      if (row.url !== null && row.url !== undefined) {
        invariant(typeof row.url === 'string' && row.url.length <= 2048, 'Invalid annotation URL.');
        const u = new URL(String(row.url));
        invariant(
          ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password,
          'Unsafe archived annotation URL.',
        );
      }
    }

    for (const row of inspections) {
      const resource = config.resources.find((r) => r.id === row.resource_id);
      invariant(
        resource && typeof row.result_json === 'string',
        'Invalid archived inspection reference.',
      );
      const result = validateInspection(JSON.parse(row.result_json), resource);
      invariant(
        result.id === row.id && result.url === row.url && result.inspectedAt === row.inspected_at,
        'Archived inspection key mismatch.',
      );
    }

    const archivedReviews = new Map<string, ReviewRecord>();
    for (const row of reviews) {
      invariant(typeof row.record_json === 'string', 'Invalid archived review.');
      const record = validateReviewRecord(JSON.parse(row.record_json), config);
      invariant(
        record.id === row.id &&
          record.projectId === row.project_id &&
          record.createdAt === row.created_at &&
          !archivedReviews.has(record.id),
        'Archived review key mismatch or duplicate.',
      );
      await verifyReviewEvidence(record);
      archivedReviews.set(record.id, record);
    }
    for (const record of archivedReviews.values()) {
      const seen = new Set<string>([record.id]);
      let child = record;
      while (child.followUpOf) {
        const parent = archivedReviews.get(child.followUpOf);
        invariant(
          parent?.projectId === record.projectId && !seen.has(parent.id),
          'Invalid archived review follow-up chain.',
        );
        seen.add(parent.id);
        child = parent;
      }
    }

    for (const r of a.runs) {
      invariant(
        resourceIds.has(String(r.resource_id)) &&
          ['success', 'failed', 'skipped'].includes(String(r.status)),
        'Invalid run in archive.',
      );
      day(String(r.from_day));
      day(String(r.to_day));
    }
    for (const p of a.partitions) {
      const r = runMap.get(String(p.run_id));
      invariant(
        r && r.status === 'success' && r.resource_id === p.resource_id && r.group_id === p.group_id,
        'Invalid published partition in archive.',
      );
      day(String(p.day));
    }
    for (const raw of a.observations) {
      const r = runMap.get(String(raw.run_id));
      invariant(
        r &&
          r.status === 'success' &&
          r.resource_id === raw.resource_id &&
          r.group_id === raw.group_id,
        'Invalid observation run reference.',
      );
      const obs = observation({ ...raw, started_at: r.started_at });
      const resource = config.resources.find((x) => x.id === raw.resource_id);
      invariant(resource, 'Unknown archived resource.');
      validateCollected(
        {
          observations: [obs],
          range: { from: String(r.from_day), to: String(r.to_day) },
          notes: [],
          completeness: 'complete',
        },
        resource.provider,
        1,
      );
      invariant(
        observationKey(obs) === raw.item_key && raw.partition_day === obs.to,
        'Archive observation key mismatch.',
      );
    }
    const growth = a.growth === undefined ? [] : a.growth;
    checkGrowthArchive(growth, a.annotations, new Set(config.projects.map((p) => p.id)));
    const waits = a.retryGuidance === undefined ? [] : a.retryGuidance;
    invariant(
      Array.isArray(waits) && waits.length <= a.runs.length,
      'Invalid archived retry guidance budget.',
    );
    for (const hint of waits)
      invariant(
        hint &&
          typeof hint.dataset === 'string' &&
          typeof hint.runId === 'string' &&
          typeof hint.notBefore === 'string' &&
          guidedRun(hint, runMap.get(hint.runId)),
        'Invalid archived retry guidance.',
      );
    invariant(
      new Set(waits.map((hint) => hint.dataset)).size === waits.length,
      'Duplicate archived retry guidance.',
    );
    // Restore all tables in one atomic driver batch. SQL identifiers below are constants.
    const statements: Statement[] = [];
    const tables: [string, Row[], string[]][] = [
      [
        'resources',
        a.resources,
        ['id', 'provider', 'identity', 'provider_identity', 'config_json'],
      ],
      [
        'runs',
        a.runs,
        [
          'id',
          'resource_id',
          'group_id',
          'from_day',
          'to_day',
          'status',
          'started_at',
          'finished_at',
          'rows_count',
          'requests_count',
          'error_code',
          'error_message',
          'notes_json',
          'completeness',
        ],
      ],
      ['observations', a.observations, OBS_FIELDS],
      ['partitions', a.partitions, ['resource_id', 'group_id', 'day', 'run_id']],
      ['annotations', a.annotations, ['id', 'resource_id', 'date', 'title', 'url', 'kind']],
      ['metadata', growth, ['key', 'value']],
      ['url_inspections', inspections, ['id', 'resource_id', 'url', 'inspected_at', 'result_json']],
      ['review_records', reviews, ['id', 'project_id', 'created_at', 'record_json']],
    ];
    for (const [table, rows, fields] of tables) {
      for (let i = 0; i < rows.length; i += 100) {
        const chunk = rows
          .slice(i, i + 100)
          .map((row) => Object.fromEntries(fields.map((f) => [f, row[f] ?? null])));
        statements.push({
          sql: `INSERT INTO ${table}(${fields.join(',')}) SELECT ${fields.map((f) => `json_extract(value,'$.${f}')`).join(',')} FROM json_each(?)`,
          params: [json(chunk)],
        });
      }
    }
    statements.push({
      sql: "INSERT OR REPLACE INTO metadata(key,value) VALUES('config',?)",
      params: [json(config)],
    });
    for (const hint of waits)
      statements.push({
        sql: 'INSERT INTO metadata(key,value) VALUES(?,?)',
        params: [
          RETRY_GUIDANCE_PREFIX + hint.dataset,
          json({ run: hint.runId, notBefore: hint.notBefore }),
        ],
      });
    await this.driver.batch(statements);
  }
  /** Delete only unreachable staging/replaced observations; never prune active source history. */
  async compact(): Promise<void> {
    await this.driver.batch([
      {
        sql: "DELETE FROM observations WHERE run_id IN (SELECT id FROM runs WHERE julianday(started_at) < julianday('now','-7 days')) AND NOT EXISTS(SELECT 1 FROM partitions p WHERE p.run_id=observations.run_id AND p.resource_id=observations.resource_id AND p.group_id=observations.group_id AND p.day=observations.partition_day)",
      },
      {
        sql: "UPDATE runs SET status='failed',error_code='LEASE_LOST',error_message='Interrupted collection; prior history retained.',finished_at=datetime('now') WHERE status='running' AND julianday(started_at) < julianday('now','-1 day')",
      },
    ]);
  }
}
