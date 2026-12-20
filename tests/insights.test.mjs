import { test } from 'node:test';
import assert from 'node:assert/strict';
import { periods, weeklyCsv } from '../web/insights.js';
import { missingDates, missingCsv, readMissingCsv } from '../web/repair.js';

test('repair templates preserve the exact series, ignore unknowns and skip closed and event weeks', () => {
  const weeks = ['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05'].map(
    (from, i) => ({ from, closed: i === 1 }),
  );
  const row = {
    key: 'channel/sessions/email',
    source: 'channel',
    metric: 'sessions',
    tag: 'email',
    mode: 'total',
    repairable: true,
    points: [{ value: 0, days: 6, mask: 126 }, null, null, null, { value: 3, days: 5, mask: 31 }],
  };
  const report = periods({ rows: [row], weeks }, row.key, 4, 2, true);
  const dates = missingDates(report);
  assert.deepEqual(dates, [
    '2026-09-07',
    '2026-09-28',
    '2026-09-29',
    '2026-09-30',
    '2026-10-01',
    '2026-10-02',
    '2026-10-03',
    '2026-10-04',
    '2026-10-10',
    '2026-10-11',
  ]);
  const blank = missingCsv(row, dates);
  const filled = blank
    .replace('sessions,,email', 'sessions,0,email')
    .replace('sessions,,email', 'sessions,9,email');
  assert.deepEqual(
    [...readMissingCsv(filled, row, dates)],
    [
      ['2026-09-07', 0],
      ['2026-09-28', 9],
    ],
  );
  for (const bad of [
    blank,
    filled.replace('email', 'other'),
    filled.replace('09-07', '09-08'),
    filled.replace('09-07', '09-28'),
    filled.replace(',0,', ',-2,'),
    filled.replace('sessions', 'visits'),
  ])
    assert.throws(() => readMissingCsv(bad, row, dates));
  row.repairable = false;
  assert.deepEqual(missingDates(report), []);
});

test('milestone comparisons skip the event week, retain zero and withhold a partial or closed period', () => {
  const weeks = ['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05'].map(
    (from) => ({ from, closed: false }),
  );
  const row = {
    key: 'forms/enquiries/',
    metric: 'enquiries',
    source: 'forms',
    tag: '',
    mode: 'total',
    points: [0, 2, 900, 3, 7].map((value) => ({ value, days: 7 })),
  };
  const read = () => periods({ rows: [row], weeks }, row.key, 4, 2, true);
  assert.equal(read().prior.total, 2);
  assert.equal(read().recent.total, 10);
  assert.equal(read().recent.start, '2026-09-28');
  weeks[1].closed = true;
  assert.equal(read().prior.total, null);
  weeks[1].closed = false;
  row.points[4].days = 6;
  assert.equal(read().recent.total, null);
  row.points[3] = null;
  const csv = weeklyCsv(row, read().samples);
  assert.match(csv, /2026-09-07,0,Complete,7,/);
  assert.match(csv, /2026-09-28,,Missing,0,/);
  assert.match(csv, /2026-10-05,7,Partial,6,/);
});

test('GitHub snapshots compare only period ends and keep earlier observations visible', () => {
  const weeks = ['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28'].map((from) => ({
    from,
    closed: false,
  }));
  const row = {
    key: 'github/stars/',
    metric: 'stars',
    source: 'github',
    tag: '',
    mode: 'snapshot',
    points: [10, 11, 12, 16].map((value, i) => ({
      value,
      days: 1,
      asOf: ['2026-09-13', '2026-09-20', '2026-09-27', '2026-10-04'][i],
    })),
  };
  const read = () => periods({ rows: [row], weeks }, row.key, 3, 2);
  assert.equal(read().prior.total, 11);
  assert.equal(read().recent.total, 16);
  row.points[3].provisional = true;
  assert.equal(read().recent.total, null);
  delete row.points[3].provisional;
  row.points[3].asOf = '2026-10-03';
  assert.equal(read().recent.total, null);
  assert.match(weeklyCsv(row, read().samples), /16,Earlier snapshot,1,2026-10-03/);
});
