import { test } from 'node:test';
import assert from 'node:assert/strict';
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
