// Read one record at a time. Never return file contents or copy cells to
// the DOM, logs, network or error messages. Messages may span several lines.
function* records(text) {
  const csv = text.replace(/^\uFEFF/, '');
  const malformed = () => Error('Check the CSV quotes and column count. Use a single export.');
  let row = [],
    start = 0,
    quoted = false,
    closed = false;
  for (let i = 0; i <= csv.length; i++) {
    const c = csv[i];
    if (quoted) {
      if (c === undefined) throw malformed();
      if (c === '"') {
        if (csv[i + 1] === '"') i++;
        else {
          quoted = false;
          closed = true;
        }
      }
      continue;
    }
    if (c === ',' || c === '\r' || c === '\n' || c === undefined) {
      if (i !== start || row.length || c === ',') {
        row.push(closed ? csv.slice(start + 1, i - 1).replaceAll('""', '"') : csv.slice(start, i));
        if (row.length > 128) throw malformed();
        if (c !== ',') {
          yield row;
          row = [];
        }
      }
      if (c === '\r' && csv[i + 1] === '\n') i++;
      start = i + 1;
      closed = false;
    } else if (closed) throw malformed();
    else if (c === '"') {
      if (i !== start) throw malformed();
      quoted = true;
    }
  }
}

function validDay(s) {
  if (
    !/^\d{4}-\d\d-\d\d$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 10) !== s
  )
    throw Error('Use valid calendar dates.');
  return Date.parse(s);
}

export function netlifyTotals(text, { from, to, zone, complete, earliest }, now = new Date()) {
  if (text.length > 4194304 || text.includes('\0')) throw Error('Use a UTF-8 CSV up to 4 MiB.');
  let calendar;
  try {
    calendar = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    throw Error('Choose a valid time zone.');
  }
  const tag = calendar.resolvedOptions().timeZone.replaceAll('/', '-').replaceAll('+', '_plus_');
  if (!/^[A-Za-z][\w.-]{0,47}$/.test(tag)) throw Error('Select a named time zone.');
  const first = validDay(from),
    last = validDay(to);
  if (
    first > last ||
    to >= calendar.format(now) ||
    first <
      (earliest ? validDay(earliest) : validDay(now.toISOString().slice(0, 10)) - 365 * 86400000) ||
    last - first > 370 * 86400000
  )
    throw Error('Choose completed dates in the available range.');
  const reader = records(text);
  const header =
    reader.next().value?.map((s) =>
      s
        .trim()
        .toLowerCase()
        .replace(/[\s_-]+/g, ''),
    ) ?? [];
  const fields = (names) => header.flatMap((name, i) => (names.includes(name) ? [i] : []));
  const stamps = fields(['createdat', 'submittedat', 'submissiondate', 'datecreated']);
  const ids = fields(['id', 'submissionid']);
  if (stamps.length !== 1 || ids.length > 1)
    throw Error('Use one Created At or Submitted At column and at most one ID column.');
  const seen = new Map(),
    counts = new Map();
  let total = 0,
    outside = 0,
    duplicates = 0;
  for (const row of reader) {
    if (row.length !== header.length || ++total > 25000)
      throw Error('Check column counts and limit the export to 25,000 submissions.');
    const stamp = row[stamps[0]].trim();
    if (
      !/^\d{4}-\d\d-\d\d[T ]([01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:?\d\d)$/.test(
        stamp,
      )
    )
      throw Error('Use ISO timestamps with a time zone in the submission date column.');
    validDay(stamp.slice(0, 10));
    const time = Date.parse(stamp.replace(' ', 'T'));
    if (!Number.isFinite(time)) throw Error('Check the submission dates.');
    const day = calendar.format(time);
    if (ids.length) {
      const id = row[ids[0]].trim();
      if (!id) throw Error('Missing submission ID. Check the original export.');
      if (seen.has(id)) {
        if (seen.get(id) !== time) throw Error('The same submission ID has conflicting dates.');
        duplicates++;
        continue;
      }
      seen.set(id, time);
    }
    if (day < from || day > to) {
      outside++;
      continue;
    }
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  if (!counts.size) throw Error('No matching submissions. Check your dates and export.');
  const rows = [];
  for (let d = first; d <= last; d += 86400000) {
    const day = new Date(d).toISOString().slice(0, 10);
    if (complete || counts.has(day))
      rows.push({ source: 'netlify', metric: 'enquiries', tag, day, count: counts.get(day) ?? 0 });
  }
  return { rows, duplicates, outside, hasIds: !!ids.length, total: total - duplicates - outside };
}
