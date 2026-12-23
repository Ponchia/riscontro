import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netlifyTotals } from '../web/netlify.js';
import { readWeeks } from '../web/weekly-csv.js';
import { countFile, nameColumn, openFile, period } from '../web/sales-file.js';
const model = {
  goal: 'bookings',
  source: 'manual',
  review: { weeks: [{ from: '2026-10-12' }, { from: '2026-10-05' }], actions: ['Shared a page'] },
};
test('daily files require seven distinct dates per measure and preserve explicit zero', () => {
  const rows = Array.from(
    { length: 7 },
    (_, i) => '2026-10-' + (12 + i) + ';' + (i ? 2 : '') + ';0',
  );
  const report = readWeeks('\uFEFFdate;visits;bookings\r\n' + rows.reverse().join('\r\n'), model);
  assert.deepEqual(report.weeks, [{ from: '2026-10-12', visits: null, outcomes: 0, action: null }]);
  assert.match(report.notes.join(' '), /Incomplete/);
  assert.throws(
    () => readWeeks('date;visits;bookings\n' + rows.join('\n') + '\n' + rows[0], model),
    /once/,
  );
});
test('daily search and listing counts combine separately without averaging rates or retaining raw columns', () => {
  const rows = Array.from(
    { length: 7 },
    (_, i) => '2026-10-' + (12 + i) + ',4,80,5%,3.4,' + (i ? '1' : ''),
  );
  const csv = ['Date,Clicks,Impressions,CTR,Position,listing_clicks', ...rows].join('\n');
  const result = readWeeks(csv, model);
  assert.deepEqual(result.weeks, [
    { from: '2026-10-12', visits: null, outcomes: null, action: null, discovery: [560, 28, null] },
  ]);
  assert.match(result.notes.join(' '), /Incomplete/);
  assert.throws(() => readWeeks(csv.replace('Position', 'Query'), model), /Remove personal/);
});
test('weekly files match the workspace goal, reject unknown columns and leave connected visits alone', () => {
  const csv =
    'week_start,visits,bookings,change\n2026-10-05,25,"9",Shared a page\n2026-10-12,,,\n2026-09-28,9,1,';
  const parsed = readWeeks(csv, { ...model, source: 'cloudflare' });
  assert.deepEqual(parsed.weeks, [
    { from: '2026-10-05', visits: null, outcomes: 9, action: 'Shared a page' },
  ]);
  assert.equal(parsed.notes.length, 2);
  for (const invalid of [
    csv.replace('bookings', 'calls'),
    csv.replace('visits', 'customer'),
    csv.replace('25', '=1+1'),
    csv.replace('10-05', '10-06'),
    csv.replace('Shared a page', 'private note'),
  ])
    assert.throws(() => readWeeks(invalid, model));
});

test('Netlify counting uses the first reporting Monday even late in a week', () => {
  const at = new Date('2026-12-20T12:00Z');
  const options = {
    zone: 'Europe/Zurich',
    earliest: '2025-12-15',
    from: '2025-12-15',
    to: '2025-12-21',
    complete: true,
  };
  const csv = 'created_at\n2025-12-15T13:00:00Z';
  assert.equal(netlifyTotals(csv, options, at).rows.length, 7);
  assert.throws(() => netlifyTotals(csv, { ...options, from: '2025-12-14' }, at));
});
test('verified form files count by local date and strip submission fields before preview', () => {
  const options = { from: '2026-03-28', to: '2026-03-30', zone: 'Europe/Zurich' };
  const at = new Date('2026-04-04T10:00Z');
  const csv =
    '\uFEFF"Submission ID",Name,Message,Created At\r\n"abc","Fixture","line, one\n""private""",2026-03-28T23:10:00Z\r\nabc,Private,again,2026-03-28T23:10:00Z\r\nb,Private,send,2026-03-29T22:30:00+00:00\r\nc,Private,last,2026-03-30T22:00:00Z';
  const result = netlifyTotals(csv, options, at);
  assert.deepEqual(result, {
    total: 2,
    hasIds: true,
    duplicates: 1,
    outside: 1,
    rows: ['2026-03-29', '2026-03-30'].map((day) => ({
      source: 'netlify',
      metric: 'enquiries',
      tag: 'Europe-Zurich',
      day,
      count: 1,
    })),
  });
  assert.equal(netlifyTotals(csv, { ...options, complete: true }, at).rows[0].count, 0);
  assert.equal(
    netlifyTotals('created_at\n2026-03-28T13:00:00Z\n2026-03-28T13:00:00Z', options, at).total,
    2,
  );
  for (const invalid of [
    csv.replace('abc,Private', 'b,Private'),
    csv.replace('23:10:00Z', '23:10:00'),
    csv.replace('""private"""', 'private'),
    csv.replace('Name', 'created_at'),
    csv.replace('2026-03-30', '2026-02-31'),
    'Name,Message\nSecret,Private',
  ]) {
    assert.throws(
      () => netlifyTotals(invalid, options, at),
      (e) => !/private|secret|fixture/i.test(e.message),
    );
  }
});

const open = new Set(['2026-10-05', '2026-10-12', '2026-10-19']);
const read = (lines) => openFile(new TextEncoder().encode(lines.join('\n')));
/** Counts with everything the screen would have chosen by itself. */
function count(table, change = {}) {
  const left = table.groups.flatMap(({ i, values }) =>
    values.filter((v) => !v.keep).map(({ value }) => ({ i, value })),
  );
  const choice = { date: table.dates[0], id: table.id, left, ...change };
  return countFile(table, { ...period(table, choice.date), ...choice }, open);
}
const totals = (result) => result.weeks.map((w) => [w.from, w.outcomes]);

test('a shop export counts each paid order once and keeps names and amounts out', async () => {
  const table = await read([
    'Name,Email,Financial Status,Total,Lineitem name,Created at,Billing Name',
    '#1001,ada@example.org,paid,20.00,Print,2026-10-05 09:00:00 +0200,Ada',
    '#1001,ada@example.org,,,Card,,', // The second item of the same order.
    '#1002,bo@example.org,refunded,15.00,Print,2026-10-06 09:00:00 +0200,Bo',
    '#1003,cy@example.org,paid,15.00,Print,2026-10-18 23:59:00 +0200,Cy',
  ]);
  assert.equal(table.headers[table.dates[0]], 'Created at');
  assert.equal(table.headers[table.id], 'Name');
  const result = count(table);
  assert.deepEqual(totals(result), [
    ['2026-10-12', 1],
    ['2026-10-05', 1],
  ]);
  assert.match(result.notes.join(' '), /1 row left out by status.*1 row repeat/);
  assert.doesNotMatch(JSON.stringify(result), /example|Ada|20\.00/);
});
test('support and payment exports leave out payouts, fees and negative amounts', async () => {
  const table = await read([
    'Date;Type;Status;Gross;Transaction ID',
    '05/10/2026;Coffee;Completed;5,00;A1',
    '07/10/2026;Coffee;Pending;5,00;A2',
    '08/10/2026;General Withdrawal;Completed;-50,00;A3',
    '09/10/2026;Coffee;Completed;-5,00;A4',
    '25/10/2026;Membership;Completed;5,00;A5',
  ]);
  const result = count(table);
  // A quiet week inside the file is a real zero.
  assert.deepEqual(totals(result), [
    ['2026-10-19', 1],
    ['2026-10-12', 0],
    ['2026-10-05', 1],
  ]);
  assert.match(result.notes.join(' '), /2 rows left out by status.*1 row with a negative amount/);
});
test('a booking export is counted by the day it was made, and a cut week is not imported', async () => {
  const table = await read([
    'id,start_at,created_at,state',
    'e1,2026-11-01T09:00:00Z,2026-10-07T10:00:00Z,confirmed',
    'e2,2026-11-02T09:00:00Z,2026-10-14T10:00:00Z,confirmed',
    'e3,2026-11-03T09:00:00Z,2026-10-20T10:00:00Z,canceled',
  ]);
  assert.equal(table.headers[table.dates[0]], 'created_at');
  const result = count(table);
  assert.deepEqual(totals(result), [['2026-10-12', 1]]);
  assert.match(result.notes.join(' '), /1 row in a week the file does not cover/);
  assert.deepEqual(totals(count(table, { from: '2026-10-05' })), [
    ['2026-10-12', 1],
    ['2026-10-05', 1],
  ]);
});
test('a file that cannot be read for certain is refused', async () => {
  const unclear = await read(['Date,Item', '03/04/2026,Print', '05/06/2026,Print']);
  assert.throws(() => period(unclear, unclear.dates[0]), /read two ways/);
  await assert.rejects(read(['Name,Item', 'Ada,Print', 'Bo,Card']), /no column with dates/);
  const short = await read(['Date,Item', '2026-10-07,Print']);
  assert.throws(() => count(short), /No complete week/);
});
test('a file credits posts by the names of the owner’s links and sends no other name', async () => {
  const table = await read([
    'Order,Created at,Landing page',
    '1,2026-10-05,https://shop.example/?utm_source=x&utm_campaign=price#a',
    '2,2026-10-05,https://shop.example/?utm_campaign=ada-lovelace',
    '3,2026-10-06,price',
    '4,2026-10-07,https://shop.example/?utm_campaign=riscontro-test-0a1b2c3d',
    '5,2026-10-18,',
  ]);
  const tags = new Set(['price']);
  const name = nameColumn(table, tags);
  assert.equal(table.headers[name], 'Landing page');
  const result = count(table, { id: 0, name, tags });
  assert.deepEqual(totals(result), [
    ['2026-10-12', 1],
    ['2026-10-05', 3], // The owner's own test is not a sale.
  ]);
  assert.deepEqual(result.links, {
    weeks: [
      {
        from: '2026-10-05',
        days: [
          { day: '2026-10-05', total: 2, through: { price: 1 } },
          { day: '2026-10-06', total: 1, through: { price: 1 } },
        ],
      },
      { from: '2026-10-12', days: [{ day: '2026-10-18', total: 1, through: {} }] },
    ],
    tests: { 'riscontro-test-0a1b2c3d': '2026-10-07' },
  });
  assert.match(
    result.notes.join(' '),
    /2 of them came through one of your links.*1 row of your own link test/,
  );
  assert.doesNotMatch(JSON.stringify(result), /lovelace|shop\.example/);
  assert.equal(count(table, { id: 0 }).links, undefined); // Without the column nothing is claimed.
  const empty = await read(['id,date,UTM Campaign', '1,2026-10-05,', '2,2026-10-11,other']);
  assert.equal(empty.headers[nameColumn(empty, tags)], 'UTM Campaign');
  assert.equal(nameColumn(await read(['id,date,Note', '1,2026-10-05,Hi']), tags), -1);
});
