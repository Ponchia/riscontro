// Counts sales, bookings or signups per week from a file that a shop, booking
// or support page lets its owner download. The file is read in the browser.
// Only weekly totals leave it, and daily counts for the names of the owner's own
// links. Names of people, addresses and amounts never do.
import { dayFirst, openTables, toDay } from './content-import.js';

const label = (value) =>
  String(value ?? '')
    .replace(/[\s_\u00a0]+/g, ' ')
    .trim()
    .toLowerCase();
/** Most specific first. An order with several attendees or items has one order number. */
const ids = [
  'attendee #',
  'attendee id',
  'response id',
  'submission id',
  'booking id',
  'order id',
  'order number',
  'order no',
  'order #',
  'transaction id',
  'payment id',
  'charge id',
  'sale id',
  'reference id',
  'uuid',
  'id',
];
const amounts = ['amount', 'gross', 'total', 'net', 'price', 'order total', 'amount paid'];
/** Words that mark a row as something other than a completed sale or booking. */
const undone =
  /refund|cancel|declin|reject|fail|error|\bvoid|expired|dispute|charge ?back|pending|unpaid|draft|abandon|withdraw|payout|transfer|\bfees?\b|\btax\b|conversion|no.?show/i;
const most = 12;

const dated = (cells, order) => {
  try {
    return cells.map((cell) => toDay(cell, order));
  } catch {
    // 03/04/2026 is a date, only not a clear one. Say so once the column is used.
    return cells.map(() => '?');
  }
};
/** How well a column name says when somebody bought or booked. */
function rank(name) {
  if (
    /start|end|until|birth|updat|cancel|refund|expir|next|last|due|payout|available|event date/.test(
      name,
    )
  )
    return -1;
  if (/creat|order|purchas|paid|payment|sale|sold|submi|regist|since|booked/.test(name)) return 2;
  return /date|time/.test(name) ? 1 : 0;
}

/** The name of a link, alone or inside an address that the file kept whole. */
function linkName(cell) {
  const value = String(cell ?? '').trim();
  const inside = /[?&#]utm_campaign=([^&#\s]+)/i.exec(value)?.[1];
  try {
    return inside ? decodeURIComponent(inside) : value;
  } catch {
    return '';
  }
}
const isTest = (name) => /^riscontro-test-[a-f0-9]{8}$/.test(name);
/** The column that holds the owner's link names, or one that is meant for them. */
export function nameColumn({ headers, body }, tags) {
  const used = headers.findIndex((_, i) =>
    body.some((row) => {
      const name = linkName(row[i]);
      return tags.has(name) || isTest(name);
    }),
  );
  return used >= 0
    ? used
    : headers.findIndex((name) => /utm.?campaign|client.?reference.?id/.test(label(name)));
}
/** The headers, and what the file seems to hold. The owner confirms or changes all of it. */
export async function openFile(bytes) {
  const { rows } = (await openTables(bytes)).reduce((a, b) =>
    b.rows.length > a.rows.length ? b : a,
  );
  const top = rows.findIndex((row) => row.filter((cell) => String(cell ?? '').trim()).length > 1);
  const headers = (rows[top] ?? []).map((cell) => String(cell ?? '').trim());
  const body = rows.slice(top + 1);
  if (top < 0 || !body.length) throw Error('The file has no rows to count.');
  const column = (i) => body.map((row) => row[i]);
  const dates = headers
    .map((name, i) => {
      const cells = column(i).filter((cell) => String(cell ?? '').trim());
      const read = cells.length ? dated(cells.slice(0, 50), dayFirst(cells)) : [];
      const good = read.length && read.filter(Boolean).length / read.length >= 0.9;
      return good ? { i, rank: rank(label(name)) } : undefined;
    })
    .filter(Boolean)
    .sort((a, b) => b.rank - a.rank || a.i - b.i)
    .map(({ i }) => i);
  if (!dates.length) throw Error('We found no column with dates in this file.');
  const find = (names) =>
    names.map((name) => headers.findIndex((h) => label(h) === name)).find((i) => i >= 0) ?? -1;
  let id = find(ids);
  // Shopify calls its order number Name, and writes it as #1001.
  if (id < 0)
    id = headers.findIndex((h, i) => label(h) === 'name' && /^#\w/.test(String(body[0][i] ?? '')));
  return { headers, body, dates, id, amount: find(amounts), groups: choices(headers, body) };
}
/** Status and type columns, with each value and how often it occurs. */
function choices(headers, body) {
  return headers.flatMap((name, i) => {
    if (!/\b(status|state|type)$/i.test(name) || /ship|bill|address|country/i.test(name)) return [];
    const found = new Map();
    for (const row of body) {
      const value = String(row[i] ?? '').trim();
      found.set(value, (found.get(value) ?? 0) + 1);
      if (found.size > most) return [];
    }
    const values = [...found].map(([value, count]) => ({
      value,
      count,
      keep: !undone.test(value),
    }));
    return values.length > 1 || values.some((v) => !v.keep) ? [{ i, name, values }] : [];
  });
}

const monday = (day) => {
  const at = Date.parse(day);
  return new Date(at - ((new Date(at).getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
};
const later = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);

/** The first and last date in the chosen column. */
export function period({ body }, date) {
  const cells = body.map((row) => row[date]).filter((cell) => String(cell ?? '').trim());
  const order = dayFirst(cells);
  const days = cells
    .map((cell) => toDay(cell, order))
    .filter(Boolean)
    .sort();
  return { from: days[0], to: days.at(-1) };
}
/** Weekly totals. A week counts only when the file covers all seven of its days. */
export function countFile(
  table,
  { date, id, left = [], from, to, name = -1, tags = new Set() },
  open,
) {
  const { body, amount } = table;
  const order = dayFirst(body.map((row) => row[date]));
  const seen = new Set();
  const days = new Map();
  const named = new Map();
  const tests = new Map();
  const skipped = { repeated: 0, left: 0, negative: 0, undated: 0, outside: 0, tests: 0 };
  for (const row of body) {
    const key = id >= 0 ? String(row[id] ?? '').trim() : '';
    if (key && seen.has(key)) {
      skipped.repeated++;
      continue;
    }
    if (left.some(({ i, value }) => String(row[i] ?? '').trim() === value)) {
      skipped.left++;
      continue;
    }
    if (amount >= 0 && /^\s*(?:[-−(]|\D{0,3}[-−]\d)/.test(String(row[amount] ?? ''))) {
      skipped.negative++;
      continue;
    }
    const day = String(row[date] ?? '').trim() ? toDay(row[date], order) : undefined;
    if (!day) {
      skipped.undated++;
      continue;
    }
    // Only a counted row claims its number. A refund line must not hide the sale.
    if (key) seen.add(key);
    const tag = name >= 0 ? linkName(row[name]) : '';
    if (isTest(tag)) {
      skipped.tests++;
      if (day > (tests.get(tag) ?? '')) tests.set(tag, day);
      continue;
    }
    if (day < from || day > to) skipped.outside++;
    else {
      days.set(day, (days.get(day) ?? 0) + 1);
      if (tags.has(tag)) {
        const through = named.get(day) ?? new Map();
        named.set(day, through.set(tag, (through.get(tag) ?? 0) + 1));
      }
    }
  }
  const weeks = [];
  let partial = 0;
  if (from && to && from <= to)
    for (let week = monday(from); week <= to; week = later(week, 7)) {
      let total = 0;
      for (let i = 0; i < 7; i++) total += days.get(later(week, i)) ?? 0;
      if (week < from || later(week, 6) > to) partial += total;
      else if (open.has(week))
        weeks.push({ from: week, visits: null, outcomes: total, action: null });
      else skipped.outside += total;
    }
  const notes = [
    [skipped.left, 'left out by status or type'],
    [skipped.negative, 'with a negative amount left out'],
    [skipped.tests, 'of your own link test left out'],
    [skipped.repeated, 'repeat a number that was already counted'],
    [skipped.undated, 'without a date left out'],
    [partial, 'in a week the file does not cover in full'],
    [skipped.outside, 'outside the period or the 52 completed weeks'],
  ]
    .filter(([n]) => n)
    .map(([n, what]) => n + (n === 1 ? ' row ' : ' rows ') + what + '.');
  if (!weeks.length) throw Error(['No complete week to import.', ...notes].join(' '));
  const total = weeks.reduce((sum, w) => sum + w.outcomes, 0);
  if (name < 0) return { weeks: weeks.reverse(), notes, total };
  // Every day of a counted week, so that a quiet day is known to be one.
  const read = weeks.map((week) => ({
    from: week.from,
    days: Array.from({ length: 7 }, (_, i) => later(week.from, i))
      .filter((day) => days.has(day))
      .map((day) => ({
        day,
        total: days.get(day),
        through: Object.fromEntries(named.get(day) ?? []),
      })),
  }));
  const through = read
    .flatMap((week) => week.days)
    .reduce((sum, day) => sum + Object.values(day.through).reduce((a, b) => a + b, 0), 0);
  notes.unshift(through + ' of them came through one of your links.');
  return {
    weeks: weeks.reverse(),
    notes,
    total,
    links: { weeks: read, tests: Object.fromEntries(tests) },
  };
}
