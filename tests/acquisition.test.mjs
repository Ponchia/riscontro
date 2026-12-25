import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  profileRows,
  dailyCSV,
  breakdown,
  acquisitionCsv,
  weeklyOpportunity,
} from '../web/acquisition.js';
test('one localized next check prioritizes declines and ignores incomplete and closed weeks', () => {
  const signals = [
    {
      source: 'channel',
      tag: 'email',
      metric: 'sessions',
      recent: 300,
      prior: 15,
      priorDays: 7,
      recentDays: 7,
    },
    {
      source: 'profile',
      tag: 'office',
      metric: 'call_clicks',
      recent: 7,
      prior: 10,
      priorDays: 7,
      recentDays: 7,
    },
  ];
  const report = { window: { from: '2026-11-30' }, baseline: { from: '2026-11-23' } };
  const choose = (language, closed = []) =>
    weeklyOpportunity(signals, { language, closed }, report);
  assert.match(choose('it').tip, /telefono/);
  assert.match(choose('fr').tip, /téléphone/);
  assert.match(choose('de').tip, /Telefonnummer/);
  assert.match(choose('es').tip, /teléfono/);
  assert.match(choose('pt').tip, /telefone/);
  assert.equal(choose('en', ['2026-11-23']), undefined);
  signals[1].recentDays = 6;
  assert.equal(choose('en').pick.tag, 'email');
  signals[0].prior = 9;
  assert.equal(choose('en'), undefined);
});
test('profile responses keep omitted zeros, missing days and location labels distinct', () => {
  const pack = (values, extra = {}) =>
    JSON.stringify({
      multiDailyMetricTimeSeries: [
        {
          dailyMetricTimeSeries: [
            { dailyMetric: 'CALL_CLICKS', timeSeries: { datedValues: values }, ...extra },
            {
              dailyMetric: 'BUSINESS_DIRECTION_REQUESTS',
              timeSeries: { datedValues: [entry(2, '4')] },
            },
            {
              dailyMetric: 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH',
              timeSeries: { datedValues: [entry(2, '900')] },
            },
          ],
        },
      ],
    });
  const entry = (day, value) => ({ date: { year: 2026, month: 12, day }, value });
  const file = pack([entry(1), entry(3, '7')]);
  const rows = profileRows(file, 'studio');
  assert.deepEqual(
    rows.rows.map((r) => [r.tag, r.metric, r.day, r.count]),
    [
      ['studio', 'call_clicks', '2026-12-01', 0],
      ['studio', 'call_clicks', '2026-12-03', 7],
      ['studio', 'direction_requests', '2026-12-02', 4],
    ],
  );
  assert.equal(profileRows(file, 'studio', '2026-12-02', '2026-12-02').excluded, 2);
  for (const points of [
    [entry(1), entry(1, '3')],
    [entry(undefined, '1')],
    [entry(32, '1')],
    [entry(1, null)],
    [entry(1, '1.1')],
  ]) {
    assert.throws(() => profileRows(pack(points), 'studio'));
  }
  assert.throws(() => profileRows(pack([entry(1)], { dailySubEntityType: {} }), 'studio'));
  assert.throws(() => profileRows(file, 'private@example.org'));
});
test('daily adapters distinguish tagged, channel and sitewide analytics and reject ambiguous rows', () => {
  const channel = 'Date,Session default channel group,Sessions,Key events\n';
  const campaign = 'Date,Session campaign,Sessions,Key events\n';
  assert.deepEqual(
    dailyCSV(channel + '20261201,Organic Search,10,0.0').map((r) => [
      r.source,
      r.tag,
      r.metric,
      r.count,
    ]),
    [
      ['channel', 'organic-search', 'sessions', 10],
      ['channel', 'organic-search', 'key_events', 0],
    ],
  );
  assert.deepEqual(
    dailyCSV(campaign + '20261201,launch,12,').map((r) => r.metric),
    ['sessions'],
  );
  assert.equal(
    dailyCSV('Date,Location,Website clicks,Call clicks,Direction requests\n2026-12-01,a,,0,2')[0]
      .metric,
    'call_clicks',
  );
  assert.equal(dailyCSV('Date;Sessions;Key events\n20261201;0;2')[0].source, 'ga4');
  for (const line of [
    '20260230,launch,1,1',
    '20261111,=SUM,1,1',
    '20261111,launch,0,1.3',
    '20261111,launch,0,1\n20261111,launch,0,1',
  ])
    assert.throws(() => dailyCSV(campaign + line));
  assert.throws(() => dailyCSV(channel + '20261111,unknown,1,2'));
});
test('compare weighted event counts, withhold incomplete periods and never combine channels or campaigns', () => {
  const weeks = [7, 14, 21, 28].map((d) => ({
    from: '2026-09-' + String(d).padStart(2, '0'),
    closed: false,
  }));
  const row = (tag, metric, values, source = 'campaign') => ({
    key: [source, metric, tag].join('/'),
    source,
    tag,
    metric,
    mode: 'total',
    points: values.map((value) => ({ value, days: 7 })),
  });
  const rows = [
    row('a', 'sessions', [1, 1, 2, 38]),
    row('a', 'goals', [1, 1, 3, 47]),
    row('a', 'sessions', [200, 40, 400, 200], 'channel'),
    row('b', 'sessions', [0, 0, 70, 0]),
  ];
  const load = () => breakdown({ rows, weeks }, [], 'campaign', 3, 2, 'sessions');
  assert.equal(load()[0].tag, 'b');
  assert.equal(load()[1].per100, 125);
  assert.equal(load()[1].measures.sessions.change, 38);
  rows[3].points[2].days = 2;
  assert.equal(load()[0].tag, 'a');
  assert.equal(load()[1].value, null);
  assert.match(
    acquisitionCsv(load(), 'campaign', '2026-09-07', '2026-09-21', '2026-10-04'),
    /b,sessions,2026-09-07,2026-09-21,2026-10-04,0,14,false,,9,false,/,
  );
  weeks[3].closed = true;
  assert.equal(load()[0].per100, undefined);
  assert.equal(load()[0].measures.sessions.change, null);
});
