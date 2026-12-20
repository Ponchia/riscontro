import { test } from 'node:test';
import assert from 'node:assert/strict';
import { netlifyTotals } from '../web/netlify.js';
import { readWeeks } from '../web/weekly-csv.js';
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
