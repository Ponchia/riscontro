import type { Fetcher } from '../http.js';
import { RiscontroError, invariant } from '../errors.js';
import { array, object, text } from '../validation.js';
import { addDays, dateInZone, days } from '../time.js';
import { remote } from './remote.js';
import type { Tools } from './settings.js';
import type { Reading } from './signals.js';

/** Bookings, form answers and sales from an owner's own key. Each answer also
 * holds names and messages. Only the date and status are read, and only daily
 * counts are kept. Checked against each API reference on 2026-12-21. */
export const outcomeSources = {
  calcom: { metric: 'bookings', goal: 'bookings' },
  calendly: { metric: 'bookings', goal: 'bookings' },
  typeform: { metric: 'enquiries', goal: 'enquiries' },
  tally: { metric: 'enquiries', goal: 'enquiries' },
  gumroad: { metric: 'orders', goal: 'orders' },
} as const;
export type OutcomeSource = keyof typeof outcomeSources;
export const isOutcomeSource = (source: string): source is OutcomeSource =>
  Object.hasOwn(outcomeSources, source);
const pages = 10;

type Row = Record<string, unknown>;
const bearer = (key: string) => ({ Authorization: 'Bearer ' + key });
const query = (values: Record<string, string>) => '?' + new URLSearchParams(values);

export async function outcomes(
  source: OutcomeSource,
  tools: Tools,
  now: Date,
  fetcher?: Fetcher,
): Promise<{ rows: Reading[]; snapshot: { date: string; note: string; items: [] } }> {
  const today = dateInZone(now),
    from = addDays(today, -28),
    to = addDays(today, -1);
  const since = from + 'T00:00:00.000Z',
    until = today + 'T00:00:00.000Z';
  const totals = new Map(days({ from, to }).map((day) => [day, 0]));
  const add = (value: unknown) => {
    const stamp = Date.parse(text(value));
    invariant(Number.isFinite(stamp), 'Missing date.');
    const day = new Date(stamp).toISOString().slice(0, 10);
    if (totals.has(day)) totals.set(day, totals.get(day)! + 1);
  };
  /** Follows pages to the end. A partial list would look like a quiet month. */
  async function every(
    first: string,
    headers: Record<string, string>,
    read: (answer: Row) => { rows: unknown[]; next?: string },
    each: (row: Row) => void,
  ) {
    let url: string | undefined = first;
    for (let page = 0; url; page++) {
      if (page === pages)
        throw new RiscontroError('ROW_LIMIT', 'This account has more activity than we can read.');
      const { rows, next } = read(object(await remote(fetcher, url, { headers })));
      for (const row of rows) each(object(row));
      url = next;
    }
  }
  if (source === 'calcom') {
    const base = 'https://api.cal.com/v2/bookings';
    const range = {
      afterCreatedAt: since,
      beforeCreatedAt: until,
      sortCreated: 'asc',
      limit: '100',
    };
    await every(
      base + query(range),
      { ...bearer(tools.calcom!), 'cal-api-version': '2026-05-01' },
      (answer) => {
        const page = object(answer.pagination);
        return {
          rows: array(answer.data),
          next: page.nextCursor
            ? base + query({ ...range, cursor: text(page.nextCursor) })
            : undefined,
        };
      },
      (row) => {
        // A moved meeting is a cancelled one and a new one. Count it once.
        if (row.status !== 'cancelled' && row.status !== 'rejected') add(row.createdAt);
      },
    );
  } else if (source === 'calendly') {
    const headers = bearer(tools.calendly!);
    const me = object(
      object(await remote(fetcher, 'https://api.calendly.com/users/me', { headers })).resource,
    );
    const user = text(me.uri);
    invariant(
      /^https:\/\/api\.calendly\.com\/users\/[A-Za-z0-9-]{1,80}$/.test(user),
      'Unexpected user.',
    );
    const base = 'https://api.calendly.com/scheduled_events';
    // A meeting cannot start before it was booked, so this covers every new booking.
    const range = { user, status: 'active', min_start_time: since, count: '100' };
    await every(
      base + query(range),
      headers,
      (answer) => {
        const token = object(answer.pagination).next_page_token;
        return {
          rows: array(answer.collection),
          next: token ? base + query({ ...range, page_token: text(token) }) : undefined,
        };
      },
      (row) => add(row.created_at),
    );
  } else if (source === 'typeform') {
    const { key, form } = tools.typeform!;
    const base = 'https://api.typeform.com/forms/' + form + '/responses';
    const range = { since: since.slice(0, 19), response_type: 'completed', page_size: '200' };
    await every(
      base + query(range),
      bearer(key),
      (answer) => {
        const rows = array(answer.items);
        const last = rows.length === 200 ? text(object(rows.at(-1)).token) : undefined;
        return { rows, next: last ? base + query({ ...range, before: last }) : undefined };
      },
      (row) => add(row.submitted_at),
    );
  } else if (source === 'tally') {
    const { key, form } = tools.tally!;
    const base = 'https://api.tally.so/forms/' + form + '/submissions';
    let page = 1;
    const range = () =>
      query({
        filter: 'completed',
        startDate: since,
        endDate: until,
        limit: '200',
        page: String(page),
      });
    await every(
      base + range(),
      bearer(key),
      (answer) => {
        page++;
        return {
          rows: array(answer.submissions),
          next: answer.hasMore === true ? base + range() : undefined,
        };
      },
      (row) => add(row.submittedAt),
    );
  } else {
    const base = 'https://api.gumroad.com/v2/sales';
    const range = { after: addDays(from, -1), before: addDays(today, 1) };
    await every(
      base + query(range),
      bearer(tools.gumroad!),
      (answer) => ({
        rows: array(answer.sales),
        next: answer.next_page_key
          ? base + query({ ...range, page_key: text(answer.next_page_key) })
          : undefined,
      }),
      (row) => {
        if (row.refunded !== true && row.chargedback !== true) add(row.created_at);
      },
    );
  }
  const { metric } = outcomeSources[source];
  return {
    // The whole period was read, so a day without activity is a real zero.
    rows: [...totals].map(([day, count]) => ({ source, metric, day, count })),
    snapshot: {
      date: today,
      note: 'Daily counts by the day they were made, UTC. Cancelled or refunded ones are left out.',
      items: [],
    },
  };
}
