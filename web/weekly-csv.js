// Only approved totals leave the browser. Reject unexpected columns and
// formula cells here, and validate every resulting week again on the server.
export function readWeeks(text, model) {
  const lines = text
    .replace(/^\uFEFF/, '')
    .trim()
    .split(/\r\n?|\n/);
  if (lines.length < 2 || lines.length > 367)
    throw Error('Choose a CSV with a header and up to 366 rows.');
  const sep = lines[0].includes(';') ? ';' : ',';
  function cells(line) {
    return line.split(sep).map((raw) => {
      const s = raw.trim();
      if (/^"[^"]*"$/.test(s)) return s.slice(1, -1).trim();
      if (s.includes('"')) throw Error('Check the quoted fields in your CSV.');
      return s;
    });
  }
  const header = cells(lines[0]).map((s) => s.toLowerCase());
  const daily = header.includes('date');
  const dateKey = daily ? 'date' : 'week_start';
  const discovery = ['impressions', 'clicks', 'listing_clicks'];
  const searchFile = daily && header.includes('clicks') && header.includes('impressions');
  const allowed = [
    dateKey,
    'visits',
    model.goal,
    ...discovery,
    ...(searchFile ? ['ctr', 'position'] : []),
    ...(daily ? [] : ['change']),
  ];
  if (
    new Set(header).size !== header.length ||
    !header.includes(dateKey) ||
    !header.some((h) => h !== dateKey) ||
    !header.every((h) => allowed.includes(h))
  ) {
    throw Error(
      'Use date or week_start and only the columns in your template. Remove personal data and check that the goal matches.',
    );
  }
  const valid = new Set(model.review.weeks.map((w) => w.from));
  const seen = new Set(),
    groups = new Map();
  let outside = 0,
    partial = 0,
    protectedVisits = false;
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const values = cells(lines[i]);
    const problem = (message) => {
      throw Error('Row ' + (i + 1) + ' · ' + message);
    };
    if (values.length !== header.length) problem('Check the number of columns.');
    const field = (name) => values[header.indexOf(name)] || '';
    const date = field(dateKey);
    const day = new Date(date + 'T00:00:00Z');
    if (
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(+day) ||
      day.toISOString().slice(0, 10) !== date
    )
      problem('Use a valid YYYY-MM-DD date.');
    if (seen.has(date)) problem('Include each date only once.');
    seen.add(date);
    const offset = (day.getUTCDay() + 6) % 7;
    if (!daily && offset) problem('Use the Monday that starts the week.');
    const from = new Date(+day - offset * 86400000).toISOString().slice(0, 10);
    const action = field('change') || null;
    if (action && !model.review.actions.includes(action))
      problem('Choose a change from the weekly check-in or leave it blank.');
    const count = (name) => {
      const raw = field(name);
      if (!raw) return null;
      if (!/^\d{1,10}$/.test(raw) || Number(raw) > 1e9)
        problem('Enter whole counts from 0 to 1,000,000,000 or leave the field blank.');
      return Number(raw);
    };
    const visits = count('visits'),
      outcomes = count(model.goal);
    if (!valid.has(from)) {
      outside++;
      continue;
    }
    const group = groups.get(from) ?? {
      from,
      visits: [],
      outcomes: [],
      action,
      discovery: [[], [], []],
    };
    discovery.forEach((name, index) => {
      const value = count(name);
      if (value !== null) group.discovery[index].push(value);
    });
    if (visits !== null) {
      if (model.source === 'manual') group.visits.push(visits);
      else protectedVisits = true;
    }
    if (outcomes !== null) group.outcomes.push(outcomes);
    groups.set(from, group);
  }
  const weeks = [];
  for (const group of groups.values()) {
    const sum = (values) => {
      if (!values.length) return null;
      if (daily && values.length !== 7) {
        partial++;
        return null;
      }
      const total = values.reduce((a, b) => a + b, 0);
      if (total > 1e9) throw Error('A weekly total exceeds 1,000,000,000.');
      return total;
    };
    const visits = sum(group.visits),
      outcomes = sum(group.outcomes);
    const metrics = group.discovery.map(sum);
    const measured = metrics.some((value) => value !== null);
    if (visits !== null || outcomes !== null || group.action || measured)
      weeks.push({
        from: group.from,
        visits,
        outcomes,
        action: group.action,
        ...(measured ? { discovery: metrics } : {}),
      });
  }
  const notes = [];
  if (searchFile)
    notes.push('Search totals use the dates in the file. Rates and positions are ignored.');
  if (outside) notes.push('Rows outside the 52 completed weeks skipped · ' + outside + '.');
  if (partial)
    notes.push(
      'Incomplete daily totals skipped · ' + partial + '. A weekly total needs all seven days.',
    );
  if (protectedVisits)
    notes.push('Cloudflare manages visits. Visit counts from this file were ignored.');
  if (!weeks.length) throw Error(['No complete weekly values to import.', ...notes].join(' '));
  return { weeks: weeks.sort((a, b) => b.from.localeCompare(a.from)), notes };
}
