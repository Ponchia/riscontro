import { entry } from './collectors/context.js';
import { verifyPlausibleQuery } from './collectors/provider-query-contracts.js';
import { umamiDay } from './collectors/umami.js';
import { resourceIdentity, type Config, type Resource } from './config.js';
import { invariant, RiscontroError } from './errors.js';
import type { Observation } from './model.js';
import { contains, dateInZone, day, range, sourceTimezone, type DateRange } from './time.js';
import { array, number, object, text } from './validation.js';

type Website = Extract<Resource, { provider: 'plausible' | 'umami' | 'matomo' }>;
type Row = Record<string, unknown>;

export function archiveFields(row: Row, allowed: string[]) {
  invariant(
    Object.keys(row).every((key) => allowed.includes(key)),
    'Unexpected archive field. Supply only the documented daily aggregates.',
  );
}

function header(config: Config, resource: Website) {
  if (resource.provider === 'matomo' && !resource.groups.includes('traffic'))
    throw new RiscontroError('CONFIG', 'Enable Matomo traffic before importing daily summaries.');
  return {
    source: resourceIdentity(resource, config.connections),
    timezone: sourceTimezone(resource),
    unit: 'day',
  };
}

// This is an operator declaration, not evidence that a provider ran a query.
export function nativeDailyQuery(siteId: string, from: string, to: string) {
  return {
    site_id: siteId,
    metrics: ['pageviews', 'visitors'],
    dimensions: ['time:day'],
    date_range: [from, to],
    include: { imports: false },
  };
}

/** Source identifiers and date labels are required even when a provider
 * response omits them. Never output a connection or a usable example count. */
export function websiteTemplate(config: Config, resource: Website) {
  const from = 'YYYY-MM-DD',
    to = 'YYYY-MM-DD';
  const base = { ...header(config, resource), from, to };
  switch (resource.provider) {
    case 'plausible':
      return {
        ...base,
        data: {
          query: nativeDailyQuery(resource.siteId, from, to),
          results: [],
        },
      };
    case 'umami':
      return { ...base, data: { pageviews: [], sessions: [] } };
    case 'matomo':
      return { ...base, data: [] };
  }
}

function plausibleRows(
  resource: Extract<Website, { provider: 'plausible' }>,
  input: unknown,
  window: DateRange,
  rows: (raw: unknown) => Row[],
) {
  const response = object(input);
  archiveFields(response, ['query', 'meta', 'results']);
  const query = object(response.query);
  archiveFields(query, [
    'site_id',
    'metrics',
    'dimensions',
    'date_range',
    'include',
    'filters',
    'pagination',
  ]);
  const include = object(query.include);
  archiveFields(include, ['imports']);
  invariant(
    include.imports === false,
    'Use only native Plausible statistics with imports excluded.',
  );
  const result = rows(response.results);
  const meta = response.meta === undefined ? {} : object(response.meta);
  archiveFields(meta, ['imports_included', 'total_rows']);
  let limit = 10000;
  if (query.pagination !== undefined) {
    const pagination = object(query.pagination);
    archiveFields(pagination, ['limit', 'offset']);
    limit = number(pagination.limit, 'pagination limit', true);
    invariant(
      limit > 0 &&
        limit <= 10000 &&
        (result.length < limit || (result.length === limit && meta.total_rows === limit)),
      'Plausible page may be incomplete.',
    );
  }
  verifyPlausibleQuery(response, resource.siteId, resource.timezone, window, result.length, limit);
  return result;
}

export function websiteHistory(config: Config, resource: Website, input: Row, now: Date) {
  archiveFields(input, ['source', 'timezone', 'unit', 'from', 'to', 'data']);
  const expected = header(config, resource);
  invariant(
    input.source === expected.source &&
      input.timezone === expected.timezone &&
      input.unit === 'day',
    'Archive source, calendar or granularity differs from the configured website.',
  );
  const window = range(day(text(input.from)), day(text(input.to)), 3660);
  invariant(
    window.from >= '1970-01-01' && window.to < dateInZone(now, expected.timezone),
    'Use completed days in the configured source timezone.',
  );
  const rows = (raw: unknown) => {
    const values = array(raw);
    if (!values.length || values.length > Math.min(config.settings.maxRows, 3660))
      throw new RiscontroError(
        'ROW_LIMIT',
        'Use a nonempty daily series within the configured row limit and 3,660 days.',
      );
    return values.map((value) => object(value));
  };
  const observations: Observation[] = [];
  const dates = new Set<string>();
  const take = (raw: unknown) => {
    const date = day(text(raw, 'date', 10));
    invariant(
      contains(window, date) && !dates.has(date),
      'Duplicate or out-of-window website date.',
    );
    dates.add(date);
    return date;
  };
  const add = (metric: string, date: string, value: unknown) => {
    const dimensions =
      resource.provider === 'matomo'
        ? {
            hostname: resource.hostname,
            ...(resource.pathPrefix ? { path: resource.pathPrefix } : {}),
          }
        : {};
    observations.push({
      ...entry(
        metric,
        date,
        number(value, 'daily aggregate', true),
        dimensions,
        'observed',
        'archive-' + resource.provider + '-daily-v1',
      ),
      timezone: expected.timezone,
    });
  };
  switch (resource.provider) {
    case 'plausible':
      for (const row of plausibleRows(resource, input.data, window, rows)) {
        archiveFields(row, ['dimensions', 'metrics']);
        const dims = array(row.dimensions),
          metrics = array(row.metrics);
        invariant(
          dims.length === 1 && metrics.length === 2,
          'Use daily Plausible pageviews and visitors in that order.',
        );
        const date = take(dims[0]);
        add('plausible.pageviews', date, metrics[0]);
        add('plausible.visitors_daily', date, metrics[1]);
      }
      break;
    case 'umami': {
      const data = object(input.data);
      archiveFields(data, ['pageviews', 'sessions']);
      for (const row of rows(data.pageviews)) {
        archiveFields(row, ['x', 'y']);
        add('umami.pageviews', take(umamiDay(row.x)), row.y);
      }
      // A partition is one whole traffic day. Never install a partial
      // partition that would block a subsequent import of the other series.
      const unmatched = new Set(dates);
      for (const row of rows(data.sessions)) {
        archiveFields(row, ['x', 'y']);
        const date = umamiDay(row.x);
        invariant(unmatched.delete(date), 'Umami sessions must match pageview days exactly.');
        add('umami.sessions_daily', date, row.y);
      }
      invariant(!unmatched.size, 'Umami pageview days lack matching sessions.');
      break;
    }
    case 'matomo':
      for (const row of rows(input.data)) {
        archiveFields(row, ['date', 'nb_pageviews', 'nb_visits', 'nb_uniq_visitors']);
        const date = take(row.date);
        add('matomo.pageviews', date, row.nb_pageviews);
        add('matomo.visits', date, row.nb_visits);
        if (row.nb_uniq_visitors !== undefined)
          add('matomo.visitors_daily', date, row.nb_uniq_visitors);
      }
  }
  return {
    observations,
    ordered: [...dates].sort(),
    window,
    group: 'traffic',
    identity: undefined,
  };
}
