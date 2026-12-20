import { resourceIdentity, type Config, type Resource } from './config.js';
import { invariant, RiscontroError } from './errors.js';
import { csvCell } from './report-export.js';
import { dateInZone, day, days, range, sourceTimezone } from './time.js';
import { text } from './validation.js';
import { nativeDailyQuery } from './website-history.js';

export const archiveBytes = 1024 * 1024;

function layout(config: Config, resource: Resource, group?: string) {
  const github = resource.provider === 'github';
  const source = github
    ? 'github:' + resource.repository
    : resourceIdentity(resource, config.connections);
  const calendar = 'day:' + sourceTimezone(resource);
  text(source, 'archive source');
  const metrics = () => {
    switch (resource.provider) {
      case 'npm':
        return ['downloads'];
      case 'pypi':
        return ['downloads_without_mirrors'];
      case 'github':
        invariant(group === 'views' || group === 'clones', 'Choose GitHub views or clones.');
        return group === 'views' ? ['views', 'unique_viewers'] : ['clones', 'unique_cloners'];
      case 'plausible':
        return ['native_pageviews', 'native_visitors'];
      case 'umami':
        return ['pageviews', 'sessions'];
      case 'matomo':
        return ['pageviews', 'visits', 'unique_visitors'];
      default:
        throw new RiscontroError('CONFIG', 'This source has no daily CSV template.');
    }
  };
  const columns = [
    'source',
    'calendar',
    ...(github ? ['repository_id'] : []),
    'date',
    ...metrics(),
  ];
  return { source, calendar, columns };
}

export function csvTemplate(
  config: Config,
  resource: Resource,
  group: string | undefined,
  now: Date,
  from?: string,
  to?: string,
) {
  const { source, calendar, columns } = layout(config, resource, group);
  const prefix = [source, calendar];
  if (resource.provider === 'github') prefix.push(String(resource.repositoryId ?? ''));
  const dates =
    from && to ? days(range(from, to, Math.min(config.settings.maxRows, 3660))) : ['YYYY-MM-DD'];
  if (from && to)
    invariant(
      from >= '1970-01-01' && to < dateInZone(now, sourceTimezone(resource)),
      'Use completed days in the source calendar.',
    );
  const metadata = prefix.map(csvCell).join(',') + ',';
  const suffix = ','.repeat(columns.length - prefix.length - 1);
  const header = columns.join(',');
  // Reject templates which already exceed the read limit before adding counts.
  const length =
    Buffer.byteLength(header) +
    2 +
    dates.length * (Buffer.byteLength(metadata) + 10 + suffix.length + 2);
  if (length > archiveBytes)
    throw new RiscontroError('ROW_LIMIT', 'Split this CSV template into shorter ranges.');
  return [header, ...dates.map((date) => metadata + date + suffix)].join('\r\n');
}

// This format has no multiline fields. Limit both the number of records and
// the number of cells before allocating arrays for untrusted file contents.
function cells(line: string, limit: number) {
  const result: string[] = [];
  const field = /(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/y;
  while (result.length < limit) {
    const match = field.exec(line);
    invariant(match, 'Expected comma-separated fields and balanced quotes.');
    result.push(match[1]?.replaceAll('""', '"') ?? match[2]!);
    if (!match[3]) return result;
  }
  throw new RiscontroError('SCHEMA', 'Too many columns. Keep only the template fields.');
}

function count(value: string) {
  invariant(
    /^\d{1,16}$/.test(value) && Number.isSafeInteger(Number(value)),
    'Use whole nonnegative counts. Leave all counts empty for an unknown day.',
  );
  return Number(value);
}

export function csvArchive(config: Config, resource: Resource, raw: unknown, now: Date) {
  invariant(
    typeof raw === 'string' && Buffer.byteLength(raw) <= archiveBytes,
    'Supply a CSV file up to 1 MiB.',
  );
  const limit = Math.min(config.settings.maxRows, 3660);
  const lines = raw.split(/\r?\n/, limit + 3);
  if (lines.at(-1) === '') lines.pop();
  if (lines.length > limit + 1)
    throw new RiscontroError('ROW_LIMIT', 'Split the CSV into smaller daily files.');
  invariant(lines[0] && lines[0].length <= 256, 'Expected a CSV template header.');
  const header = cells(lines[0], 6);
  const group = header.includes('clones') ? 'clones' : 'views';
  const { source, calendar, columns } = layout(config, resource, group);
  invariant(
    header.length === columns.length && columns.every((name, i) => name === header[i]),
    'CSV columns differ from the history template. Check the source and column order.',
  );
  const timezone = sourceTimezone(resource);
  const today = dateInZone(now, timezone);
  const dates = new Set<string>();
  const rows: { date: string; first: number; second?: number; third?: number }[] = [];
  let repositoryId: number | undefined;
  for (let i = 1; i < lines.length; i++) {
    try {
      const line = lines[i]!;
      invariant(
        line.length <= 8192 && !/[\u0000-\u001f\u007f]/.test(line),
        'Expected one short CSV record per line.',
      );
      const values = cells(line, columns.length);
      invariant(
        values.length === columns.length,
        'Missing columns. Keep empty cells, including trailing commas.',
      );
      invariant(
        values[0] === source && values[1] === calendar,
        'Check the source and reporting calendar against the template.',
      );
      if (resource.provider === 'github') {
        const id = values[2] ? count(values[2]) : undefined;
        invariant(
          i === 1 || id === repositoryId,
          'Use the same GitHub repository ID throughout the file.',
        );
        repositoryId = id;
      }
      const dateIndex = resource.provider === 'github' ? 3 : 2;
      const date = day(values[dateIndex]!);
      invariant(
        date >= '1970-01-01' && date < today && !dates.has(date),
        'Use each completed source date only once.',
      );
      dates.add(date);
      const metrics = values.slice(dateIndex + 1);
      if (metrics.every((value) => value === '')) continue;
      const first = count(metrics[0]!);
      const second = metrics.length > 1 ? count(metrics[1]!) : undefined;
      const third = metrics[2] ? count(metrics[2]) : undefined;
      if (resource.provider === 'github')
        invariant(second! <= first, 'Daily unique count exceeds total traffic.');
      rows.push({ date, first, second, third });
    } catch (error) {
      if (!(error instanceof RiscontroError)) throw error;
      throw new RiscontroError(error.code, 'CSV line ' + (i + 1) + '. ' + error.message);
    }
  }
  invariant(rows.length, 'Fill in at least one complete day of counts before importing.');
  const sorted = [...dates].sort();
  const window = range(sorted[0]!, sorted.at(-1)!, 3660);
  const { from, to } = window;
  const site = { source, timezone, unit: 'day', from, to };
  // Translate the operator's declarations into the same validated daily
  // archive contract as JSON. No raw CSV, query or provider response is stored.
  function archive() {
    switch (resource.provider) {
      case 'npm':
        return {
          package: resource.package,
          start: from,
          end: to,
          downloads: rows.map((r) => ({ day: r.date, downloads: r.first })),
        };
      case 'pypi':
        return {
          package: resource.package,
          type: 'overall_downloads',
          data: rows.map((r) => ({
            date: r.date,
            category: 'without_mirrors',
            downloads: r.first,
          })),
        };
      case 'github':
        return {
          repository: resource.repository,
          repositoryId,
          per: 'day',
          [group]: rows.map((r) => ({
            timestamp: r.date + 'T00:00:00Z',
            count: r.first,
            uniques: r.second,
          })),
        };
      case 'plausible':
        return {
          ...site,
          data: {
            query: nativeDailyQuery(resource.siteId, from, to),
            results: rows.map((r) => ({ dimensions: [r.date], metrics: [r.first, r.second] })),
          },
        };
      case 'umami':
        return {
          ...site,
          data: {
            pageviews: rows.map((r) => ({ x: r.date, y: r.first })),
            sessions: rows.map((r) => ({ x: r.date, y: r.second })),
          },
        };
      case 'matomo':
        return {
          ...site,
          data: rows.map((r) => ({
            date: r.date,
            nb_pageviews: r.first,
            nb_visits: r.second,
            nb_uniq_visitors: r.third,
          })),
        };
      default:
        throw new RiscontroError('CONFIG', 'Unsupported daily archive.');
    }
  }
  return { input: archive(), window };
}
