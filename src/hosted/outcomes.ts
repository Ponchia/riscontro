import type { Fetcher } from '../http.js';
import { RiscontroError, invariant } from '../errors.js';
import { array, object, text } from '../validation.js';
import { addDays, dateInZone, day, days } from '../time.js';
import { post, remote } from './remote.js';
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
  acuity: { metric: 'bookings', goal: 'bookings' },
  jotform: { metric: 'enquiries', goal: 'enquiries' },
  fillout: { metric: 'enquiries', goal: 'enquiries' },
  hubspot: { metric: 'enquiries', goal: 'enquiries' },
  eventbrite: { metric: 'signups', goal: 'signups' },
  polar: { metric: 'orders', goal: 'orders' },
} as const;
export type OutcomeSource = keyof typeof outcomeSources;
export const isOutcomeSource = (source: string): source is OutcomeSource =>
  Object.hasOwn(outcomeSources, source);
const pages = 10;
/** Calendly names the link only on the guest, which takes one request per booking. */
const guestLookups = 100;
/** These services repeat the name in a link. The others give totals only. */
export const linkSources: Partial<Record<OutcomeSource, string>> = {
  calendly: '',
  polar: '',
  fillout: 'In Fillout, add a URL parameter called utm_campaign to the form.',
  typeform: 'In Typeform, add a hidden field called utm_campaign to the form.',
  calcom:
    'In Cal.com, add a hidden booking question with the identifier utm_campaign to the event type.',
};

type Row = Record<string, unknown>;
const campaign = 'utm_campaign';
const field = (holder: unknown) => {
  const value =
    holder !== null && typeof holder === 'object' && !Array.isArray(holder)
      ? (holder as Row)[campaign]
      : undefined;
  return typeof value === 'string' ? value : undefined;
};
const bearer = (key: string) => ({ Authorization: 'Bearer ' + key });
const query = (values: Record<string, string>) => '?' + new URLSearchParams(values);

export async function outcomes(
  source: OutcomeSource,
  tools: Tools,
  now: Date,
  fetcher?: Fetcher,
  /** Names of the owner's own links. Any other campaign name is ignored and never stored. */
  tags: ReadonlySet<string> = new Set(),
): Promise<{
  rows: Reading[];
  links?: { from: string; to: string; rows: { tag: string; day: string; count: number }[] };
  snapshot: { date: string; note: string; items: [] };
}> {
  const today = dateInZone(now),
    from = addDays(today, -28),
    to = addDays(today, -1);
  const since = from + 'T00:00:00.000Z',
    until = today + 'T00:00:00.000Z';
  const totals = new Map(days({ from, to }).map((day) => [day, 0]));
  const through = new Map<string, { tag: string; day: string; count: number }>();
  let linked = !!tags.size && Object.hasOwn(linkSources, source);
  const credit = (value: unknown, tag: unknown) => {
    if (!linked || typeof tag !== 'string' || !tags.has(tag)) return;
    const day = new Date(Date.parse(text(value))).toISOString().slice(0, 10);
    if (!totals.has(day)) return;
    const entry = through.get(day + tag) ?? { tag, day, count: 0 };
    entry.count++;
    through.set(day + tag, entry);
  };
  const add = (value: unknown, tag?: unknown) => {
    const stamp = Date.parse(text(value));
    invariant(Number.isFinite(stamp), 'Missing date.');
    const day = new Date(stamp).toISOString().slice(0, 10);
    tally(day);
    credit(value, tag);
  };
  const tally = (day: string) => {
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
        if (row.status !== 'cancelled' && row.status !== 'rejected')
          add(row.createdAt, field(row.bookingFieldsResponses) ?? field(row.metadata));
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
    const recent: { event: string; created: unknown }[] = [];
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
      (row) => {
        add(row.created_at);
        if (linked && text(row.created_at) >= since && text(row.created_at) < until)
          recent.push({ event: text(row.uri), created: row.created_at });
      },
    );
    // A partial answer would credit some links and not others.
    if (recent.length > guestLookups) linked = false;
    else
      for (const { event, created } of recent) {
        invariant(
          /^https:\/\/api\.calendly\.com\/scheduled_events\/[A-Za-z0-9-]{1,80}$/.test(event),
          'Unexpected booking.',
        );
        const guests = object(
          await remote(fetcher, event + '/invitees' + query({ status: 'active', count: '10' }), {
            headers,
          }),
        );
        // One booking counts once, also when several people joined it.
        credit(
          created,
          array(guests.collection)
            .map((guest) => field(object(guest).tracking))
            .find((tag) => tag !== undefined && tags.has(tag)),
        );
      }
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
      (row) => add(row.submitted_at, field(row.hidden)),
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
  } else if (source === 'acuity') {
    const { user, key } = tools.acuity!;
    const most = 1000;
    // An appointment cannot take place before it was booked, so this covers every new booking.
    const range = { minDate: from, max: String(most), direction: 'ASC', excludeForms: 'true' };
    const rows = array(
      await remote(fetcher, 'https://acuityscheduling.com/api/v1/appointments' + query(range), {
        headers: { Authorization: 'Basic ' + Buffer.from(user + ':' + key).toString('base64') },
      }),
    );
    if (rows.length >= most)
      throw new RiscontroError('ROW_LIMIT', 'This account has more activity than we can read.');
    // "June 17, 2026" is the business's own calendar day. Do not move it to another zone.
    for (const row of rows) {
      const stamp = Date.parse(text(object(row).dateCreated) + ' UTC');
      invariant(Number.isFinite(stamp), 'Missing date.');
      tally(new Date(stamp).toISOString().slice(0, 10));
    }
  } else if (source === 'jotform') {
    const { key, form, region } = tools.jotform!;
    const size = 100;
    const base =
      'https://' +
      (region === 'eu' ? 'eu-api' : 'api') +
      '.jotform.com/form/' +
      form +
      '/submissions';
    let offset = 0;
    const range = () =>
      query({
        limit: String(size),
        offset: String(offset),
        orderby: 'created_at',
        filter: JSON.stringify({ 'created_at:gt': from + ' 00:00:00' }),
      });
    await every(
      base + range(),
      { APIKEY: key },
      (answer) => {
        const rows = array(answer.content);
        offset += size;
        return { rows, next: rows.length === size ? base + range() : undefined };
      },
      (row) => {
        // The time has no zone, so its calendar day is used as it is.
        if (row.status !== 'DELETED') tally(day(text(row.created_at).slice(0, 10)));
      },
    );
  } else if (source === 'fillout') {
    const { key, form, region } = tools.fillout!;
    const size = 150;
    const base =
      'https://' +
      (region === 'eu' ? 'eu-api' : 'api') +
      '.fillout.com/v1/api/forms/' +
      form +
      '/submissions';
    let offset = 0;
    const range = () =>
      query({
        limit: String(size),
        offset: String(offset),
        afterDate: since,
        beforeDate: until,
      });
    await every(
      base + range(),
      bearer(key),
      (answer) => {
        offset += size;
        const more = Number(answer.totalResponses) > offset;
        return { rows: array(answer.responses), next: more ? base + range() : undefined };
      },
      (row) =>
        add(
          row.submissionTime,
          Array.isArray(row.urlParameters)
            ? row.urlParameters
                .map((entry) => object(entry))
                .find((entry) => entry.name === campaign)?.value
            : undefined,
        ),
    );
  } else if (source === 'hubspot') {
    // Only the creation date is requested. Names and addresses are never sent to us.
    const url = 'https://api.hubapi.com/crm/v3/objects/contacts/search';
    let after: string | undefined;
    for (let page = 0; ; page++) {
      if (page === pages)
        throw new RiscontroError('ROW_LIMIT', 'This account has more activity than we can read.');
      const answer = object(
        await remote(
          fetcher,
          url,
          post(
            {
              filterGroups: [
                {
                  filters: [
                    {
                      propertyName: 'createdate',
                      operator: 'BETWEEN',
                      value: String(Date.parse(since)),
                      highValue: String(Date.parse(until) - 1),
                    },
                  ],
                },
              ],
              sorts: [{ propertyName: 'createdate', direction: 'ASCENDING' }],
              properties: ['createdate'],
              limit: 200,
              ...(after ? { after } : {}),
            },
            tools.hubspot!,
          ),
        ),
      );
      for (const row of array(answer.results)) add(object(row).createdAt);
      const next = answer.paging ? object(answer.paging).next : undefined;
      if (!next) break;
      after = text(object(next).after);
    }
  } else if (source === 'eventbrite') {
    const headers = bearer(tools.eventbrite!);
    const root = 'https://www.eventbriteapi.com/v3/';
    const mine = object(await remote(fetcher, root + 'users/me/organizations/', { headers }));
    for (const entry of array(mine.organizations)) {
      const id = text(object(entry).id);
      invariant(/^\d{1,24}$/.test(id), 'Unexpected organization.');
      const base = root + 'organizations/' + id + '/attendees/';
      const range = { status: 'attending', changed_since: since.slice(0, 19) + 'Z' };
      await every(
        base + query(range),
        headers,
        (answer) => {
          const page = object(answer.pagination);
          return {
            rows: array(answer.attendees),
            next:
              page.has_more_items === true
                ? base + query({ ...range, continuation: text(page.continuation) })
                : undefined,
          };
        },
        (row) => {
          if (row.cancelled !== true && row.refunded !== true) add(row.created);
        },
      );
    }
  } else if (source === 'polar') {
    const base = 'https://api.polar.sh/v1/orders/';
    let page = 1;
    const range = () =>
      query({
        created_after: since,
        created_before: until,
        sorting: 'created_at',
        limit: '100',
        page: String(page),
      });
    await every(
      base + range(),
      bearer(tools.polar!),
      (answer) => {
        const more = Number(object(answer.pagination).max_page) > page;
        page++;
        return { rows: array(answer.items), next: more ? base + range() : undefined };
      },
      (row) => {
        // A renewal is not a new order.
        const fresh =
          row.billing_reason === 'purchase' || row.billing_reason === 'subscription_create';
        if (fresh && (row.status === 'paid' || row.status === 'partially_refunded'))
          add(row.created_at, field(row.metadata));
      },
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
    ...(linked ? { links: { from, to, rows: [...through.values()] } } : {}),
    snapshot: {
      date: today,
      note:
        (source === 'acuity' || source === 'jotform'
          ? 'Daily counts by the day they were made, on the calendar of the service. '
          : 'Daily counts by the day they were made, UTC. ') +
        'Cancelled or refunded ones are left out.',
      items: [],
    },
  };
}
