import * as z from 'zod/mini';
import { HttpClient, type Fetcher } from '../http.js';
import { invariant } from '../errors.js';
import { addDays, days, day, dateInZone, type DateRange } from '../time.js';
import { type Checkin, lastWeek } from './history.js';
import type { GoogleAccess } from './accounts.js';

import { Credentials } from '../auth.js';
const count = z.int().check(z.gte(0), z.lte(1_000_000_000));
const searchResponse = z.object({
  responseAggregationType: z.literal('byProperty'),
  rows: z.optional(
    z
      .array(z.object({ keys: z.tuple([z.string()]), clicks: count, impressions: count }))
      .check(z.maxLength(84)),
  ),
});
export async function searchHeaders(http: HttpClient, access: GoogleAccess) {
  const auth = new Credentials(
    {
      CLIENT_ID: access.clientId,
      CLIENT_SECRET: access.clientSecret,
      REFRESH_TOKEN: access.refreshToken,
    },
    http,
  );
  const token = await auth.token({
    id: 'search',
    provider: 'gsc',
    clientIdEnv: 'CLIENT_ID',
    clientSecretEnv: 'CLIENT_SECRET',
    refreshTokenEnv: 'REFRESH_TOKEN',
  });
  return { Authorization: 'Bearer ' + token };
}
async function daily(http: HttpClient, access: GoogleAccess, window: DateRange) {
  const headers = await searchHeaders(http, access);
  const site = encodeURIComponent('https://' + access.host + '/');
  const data = searchResponse.parse(
    await http.json(
      'https://www.googleapis.com/webmasters/v3/sites/' + site + '/searchAnalytics/query',
      {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          startDate: window.from,
          endDate: window.to,
          dimensions: ['date'],
          type: 'web',
          aggregationType: 'byProperty',
          dataState: 'final',
          rowLimit: 85,
        }),
      },
    ),
  );
  const readings = new Map<string, { clicks: number; impressions: number }>();
  for (const row of data.rows ?? []) {
    const date = day(row.keys[0]);
    invariant(
      date >= window.from && date <= window.to && !readings.has(date),
      'Unexpected search date.',
    );
    readings.set(date, row);
  }
  return readings;
}

export async function discoveryWeeks(access: GoogleAccess, now: Date, fetcher?: Fetcher) {
  const http = new HttpClient(fetcher, 8000, undefined, 128 * 1024, 2, false);
  // Compare calendar labels without shifting Pacific days into UTC.
  const latest = lastWeek(new Date(dateInZone(now, 'America/Los_Angeles') + 'T12:00Z'));
  const window = { from: addDays(latest.from, -77), to: latest.to };
  const rows = await daily(http, access, window);
  const weeks: Checkin[] = [];
  for (let i = 0; i < 12; i++) {
    const from = addDays(latest.from, -7 * i);
    const readings = days({ from, to: addDays(from, 6) }).map((date) => rows.get(date));
    if (readings.some((v) => !v)) continue;
    const total = (index: 'clicks' | 'impressions') =>
      count.parse(readings.reduce((sum, row) => sum + row![index]!, 0));
    weeks.push({
      from,
      visits: null,
      outcomes: null,
      discovery: [total('impressions'), total('clicks'), null],
    });
  }
  return weeks;
}
