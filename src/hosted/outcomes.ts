import type { Fetcher } from '../http.js';
import { RiscontroError, invariant } from '../errors.js';
import { array, object, text } from '../validation.js';
import { addDays, dateInZone, day, days } from '../time.js';
import { post, remote } from './remote.js';
import type { Tools } from './settings.js';
import type { Reading } from './signals.js';
import { isTestName } from '../content/links.js';

/** Bookings, form answers and sales from an owner's own key. Each answer also
 * holds names and messages. Only the date and status are read, and only daily
 * counts are kept. Checked against each API reference on 2026-12-23. */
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
  savvycal: { metric: 'bookings', goal: 'bookings' },
  tidycal: { metric: 'bookings', goal: 'bookings' },
  luma: { metric: 'signups', goal: 'signups' },
  teachable: { metric: 'orders', goal: 'orders' },
  opencollective: { metric: 'orders', goal: 'orders' },
  stripelinks: { metric: 'orders', goal: 'orders' },
  paddle: { metric: 'orders', goal: 'orders' },
} as const;
export type OutcomeSource = keyof typeof outcomeSources;
export const isOutcomeSource = (source: string): source is OutcomeSource =>
  Object.hasOwn(outcomeSources, source);
/** Services that count what this owner chose at setup. */
export const goalSources = (goal: string | null | undefined) =>
  (Object.keys(outcomeSources) as OutcomeSource[]).filter(
    (source) => outcomeSources[source].goal === goal,
  );
const pages = 10;
/** Calendly names the link only on the guest, which takes one request per booking. */
const guestLookups = 100;
/** Luma lists registrations one event at a time. */
const eventLookups = 50;
/** These services repeat the name in a link. The others give totals only. */
export const linkSources: Partial<Record<OutcomeSource, string>> = {
  calendly: '',
  polar: '',
  stripelinks: '',
  savvycal: '',
  luma: '',
  jotform:
    'In Jotform, add a hidden box to the form and set its unique name to utm_campaign. Share the form’s own link, because a form inside a page can lose the name.',
  paddle: 'In Paddle, pass utm_campaign as custom data when your page opens the checkout.',
  tally: 'In Tally, add a hidden field called utm_campaign to the form.',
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
/** Tally keeps hidden fields as one question. The answer names each by its title or its ID. */
function hiddenNames(questions: unknown) {
  const names = new Map<string, Set<string>>();
  for (const entry of Array.isArray(questions) ? questions : []) {
    const question = object(entry);
    if (question.type !== 'HIDDEN_FIELDS') continue;
    const fields = array(question.fields ?? [])
      .map((item) => object(item))
      .filter((item) => item.title === campaign);
    if (fields.length || question.title === campaign)
      names.set(
        text(question.id),
        new Set([campaign, ...fields.map((item) => String(item.uuid ?? campaign))]),
      );
  }
  return names;
}
const bearer = (key: string) => ({ Authorization: 'Bearer ' + key });
const query = (values: Record<string, string>) => '?' + new URLSearchParams(values);

export async function outcomes(
  source: OutcomeSource,
  tools: Tools,
  now: Date,
  fetcher?: Fetcher,
  /** Names of the owner's own links. Any other campaign name is ignored and never stored. */
  tags: ReadonlySet<string> = new Set(),
  /** Looks for a test made just now. Reads yesterday and today, which is not over yet. */
  recent = false,
): Promise<{
  rows: Reading[];
  links?: { from: string; to: string; rows: { tag: string; day: string; count: number }[] };
  /** Names of tests that came back, with the day. They are in no count. */
  tests: ReadonlyMap<string, string>;
  snapshot: { date: string; note: string; items: [] };
}> {
  const today = dateInZone(now),
    from = addDays(today, recent ? -1 : -28),
    to = recent ? today : addDays(today, -1);
  const since = from + 'T00:00:00.000Z',
    until = addDays(to, 1) + 'T00:00:00.000Z';
  const totals = new Map(days({ from, to }).map((day) => [day, 0]));
  const through = new Map<string, { tag: string; day: string; count: number }>();
  let linked = !!tags.size && Object.hasOwn(linkSources, source);
  const tests = new Map<string, string>();
  const test = (day: string, tag: unknown) => {
    if (!isTestName(tag)) return false;
    // A service that is ahead of UTC may already write tomorrow's date.
    if ((recent || totals.has(day)) && day > (tests.get(tag) ?? ''))
      tests.set(tag, day < today ? day : today);
    return true;
  };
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
    if (test(day, tag)) return;
    tally(day);
    credit(value, tag);
  };
  const tally = (day: string, by = 1) => {
    if (totals.has(day)) totals.set(day, totals.get(day)! + by);
  };
  /** Follows pages to the end. A partial list would look like a quiet month. */
  async function every(
    first: string,
    headers: Record<string, string>,
    read: (answer: Row) => { rows: unknown[]; next?: string },
    each: (row: Row) => void,
    most = pages,
  ) {
    let url: string | undefined = first;
    for (let page = 0; url; page++) {
      if (page === most)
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
    const booked: { event: string; created: unknown }[] = [];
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
          booked.push({ event: text(row.uri), created: row.created_at });
      },
    );
    // A partial answer would credit some links and not others.
    if (booked.length > guestLookups) linked = false;
    else
      for (const { event, created } of booked) {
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
        const tag = array(guests.collection)
          .map((guest) => field(object(guest).tracking))
          .find((name) => name !== undefined && (tags.has(name) || isTestName(name)));
        const made = new Date(Date.parse(text(created))).toISOString().slice(0, 10);
        if (test(made, tag)) tally(made, -1);
        else credit(created, tag);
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
    let hidden = new Map<string, Set<string>>();
    const named = (responses: unknown) => {
      for (const entry of Array.isArray(responses) ? responses : []) {
        const { questionId, answer } = object(entry);
        const names = hidden.get(String(questionId));
        if (!names) continue;
        if (typeof answer === 'string') return answer;
        for (const [name, value] of answer && typeof answer === 'object'
          ? Object.entries(answer)
          : [])
          if (names.has(name)) return value as unknown;
      }
      return undefined;
    };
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
        hidden = hiddenNames(answer.questions);
        // Without the field nothing can be credited. That is unknown, not zero.
        if (!hidden.size) linked = false;
        return {
          rows: array(answer.submissions),
          next: answer.hasMore === true ? base + range() : undefined,
        };
      },
      (row) => add(row.submittedAt, named(row.responses)),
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
    let any = false,
      named = false;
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
        if (row.status === 'DELETED') return;
        // The time has no zone, so its calendar day is used as it is.
        const made = day(text(row.created_at).slice(0, 10));
        const hidden = Object.values(row.answers ?? {}).find(
          (entry: Row | null) => entry?.name === campaign || entry?.text === campaign,
        ) as Row | undefined;
        if (hidden) named = true;
        any = true;
        if (test(made, hidden?.answer)) return;
        tally(made);
        credit(made, hidden?.answer);
      },
    );
    // Answers arrived and none had the field. That is unknown, not zero.
    if (any && !named) linked = false;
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
  } else if (source === 'savvycal') {
    const base = 'https://api.savvycal.com/v1/events';
    // A meeting cannot start before it was booked, so this covers every new booking.
    const range = {
      state: 'confirmed',
      period: 'fixed',
      from,
      until: addDays(today, 730),
      time_zone: 'Etc/UTC',
      limit: '100',
    };
    await every(
      base + query(range),
      bearer(tools.savvycal!),
      (answer) => {
        const after = object(answer.metadata).after;
        return {
          rows: array(answer.entries),
          next: after ? base + query({ ...range, after: text(after) }) : undefined,
        };
      },
      (row) => add(row.created_at, field(row.metadata)),
    );
  } else if (source === 'tidycal') {
    const base = 'https://tidycal.com/api/bookings';
    let page = 1;
    const range = () => query({ order_by: 'created_at desc', page: String(page) });
    await every(
      base + range(),
      { ...bearer(tools.tidycal!), Accept: 'application/json' },
      (answer) => {
        const rows = array(answer.data);
        const last = rows.at(-1);
        // Newest first. Stop at the first page that reaches back far enough.
        const more = last && answer.next_page_url && text(object(last).created_at) >= since;
        page++;
        return { rows, next: more ? base + range() : undefined };
      },
      (row) => {
        if (!row.cancelled_at) add(row.created_at);
      },
    );
  } else if (source === 'luma') {
    const headers = { 'x-luma-api-key': tools.luma! };
    const root = 'https://public-api.luma.com/v1/';
    const listed = root + 'calendars/events/list';
    // People register before an event starts, so this covers every new registration.
    const upcoming = { after: since, pagination_limit: '50' };
    const events: string[] = [];
    const next = (base: string, range: Record<string, string>, answer: Row) =>
      answer.has_more === true
        ? base + query({ ...range, pagination_cursor: text(answer.next_cursor) })
        : undefined;
    await every(
      listed + query(upcoming),
      headers,
      (answer) => ({ rows: array(answer.entries), next: next(listed, upcoming, answer) }),
      (row) => events.push(text(row.id)),
    );
    if (events.length > eventLookups)
      throw new RiscontroError('ROW_LIMIT', 'This account has more activity than we can read.');
    const guests = root + 'events/guests/list';
    for (const event_id of events) {
      const range = {
        event_id,
        approval_status: 'approved',
        sort_column: 'registered_at',
        sort_direction: 'desc nulls last',
        pagination_limit: '100',
      };
      await every(
        guests + query(range),
        headers,
        (answer) => {
          const rows = array(answer.entries);
          const last = rows.length ? object(rows.at(-1)).registered_at : undefined;
          const more = typeof last === 'string' && last >= since;
          return { rows, next: more ? next(guests, range, answer) : undefined };
        },
        (row) => {
          // An invited guest who has not answered has no registration date.
          if (row.registered_at) add(row.registered_at, field(row.attribution_params));
        },
      );
    }
  } else if (source === 'teachable') {
    const base = 'https://developers.teachable.com/v1/transactions';
    const sales = new Set<string>();
    let page = 1;
    const range = () =>
      query({
        start: since,
        end: until,
        is_fully_refunded: 'false',
        per: '100',
        page: String(page),
      });
    await every(
      base + range(),
      { apiKey: tools.teachable! },
      (answer) => {
        const more = Number(object(answer.meta).number_of_pages) > page;
        page++;
        return { rows: array(answer.transactions), next: more ? base + range() : undefined };
      },
      (row) => {
        // Instalments and renewals belong to one sale. Count the sale once.
        const sale = String(row.sale_id ?? row.id);
        if (row.status !== 'paid' || row.has_chargeback === true || sales.has(sale)) return;
        sales.add(sale);
        add(row.purchased_at ?? row.created_at);
      },
    );
  } else if (source === 'stripelinks') {
    const base = 'https://api.stripe.com/v1/checkout/sessions';
    const range = {
      status: 'complete',
      'created[gte]': String(Date.parse(since) / 1000),
      'created[lt]': String(Date.parse(until) / 1000),
      limit: '100',
    };
    await every(
      base + query(range),
      bearer(tools.stripelinks!),
      (answer) => {
        const rows = array(answer.data);
        const last = answer.has_more === true ? text(object(rows.at(-1)).id) : undefined;
        return { rows, next: last ? base + query({ ...range, starting_after: last }) : undefined };
      },
      (row) => {
        // A renewal opens no new session. Checkouts of a shop system are not payment links.
        if (row.payment_link && row.payment_status === 'paid')
          add(new Date(Number(row.created) * 1000).toISOString(), row.client_reference_id);
      },
    );
  } else if (source === 'paddle') {
    const base = 'https://api.paddle.com/transactions';
    const range = {
      status: 'paid,completed',
      origin: 'web,api',
      'created_at[GTE]': since,
      'created_at[LT]': until,
      per_page: '30',
    };
    await every(
      base + query(range),
      bearer(tools.paddle!),
      (answer) => {
        const page = object(object(answer.meta).pagination);
        // The answer holds a full address. Only its cursor is used.
        const after =
          page.has_more === true ? new URL(text(page.next)).searchParams.get('after') : undefined;
        return {
          rows: array(answer.data),
          next: after ? base + query({ ...range, after }) : undefined,
        };
      },
      (row) => add(row.created_at, field(row.custom_data)),
      40,
    );
  } else if (source === 'opencollective') {
    // Public ledger, no key. Only dates and states are asked for, never who gave or how much.
    const size = 100;
    for (let page = 0; ; page++) {
      if (page === pages)
        throw new RiscontroError('ROW_LIMIT', 'This account has more activity than we can read.');
      const answer = object(
        await remote(
          fetcher,
          'https://api.opencollective.com/graphql/v2',
          post({
            query:
              'query($slug:String!,$from:DateTime!,$to:DateTime!,$limit:Int!,$offset:Int!){account(slug:$slug){orders(filter:INCOMING,dateFrom:$from,dateTo:$to,limit:$limit,offset:$offset,orderBy:{field:CREATED_AT,direction:ASC}){totalCount nodes{createdAt status}}}}',
            variables: {
              slug: tools.opencollective!,
              from: since,
              to: until,
              limit: size,
              offset: page * size,
            },
          }),
        ),
      );
      const orders = object(object(object(answer.data).account).orders);
      for (const entry of array(orders.nodes)) {
        const row = object(entry);
        // A monthly contribution is one order. Its later charges are not new ones.
        if (row.status === 'PAID' || row.status === 'ACTIVE') add(row.createdAt);
      }
      if (Number(orders.totalCount) <= (page + 1) * size) break;
    }
  } else {
    const base = 'https://api.gumroad.com/v2/sales';
    const range = { after: addDays(from, -1), before: addDays(to, 2) };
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
    tests,
    snapshot: {
      date: today,
      note:
        (source === 'acuity' || source === 'jotform'
          ? 'Daily counts by the day they were made, on the calendar of the service. '
          : 'Daily counts by the day they were made, UTC. ') +
        (source === 'stripelinks' || source === 'paddle'
          ? 'Later refunds are not taken off.'
          : 'Cancelled or refunded ones are left out.'),
      items: [],
    },
  };
}
