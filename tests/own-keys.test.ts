import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyedAccounts, keyedIds, readKeyed, type KeyedId } from '../src/content/keyed.js';
import { keyedLabels } from '../src/content/platforms.js';
import { outcomes, type OutcomeSource } from '../src/hosted/outcomes.js';
import type { Tools } from '../src/hosted/settings.js';

const now = new Date('2026-12-21T09:00:00Z');
// Synthetic answers in the shape of each public API reference.
const services: Record<
  KeyedId,
  { key: string; host: string; answers: Record<string, unknown>; name: string; post: object }
> = {
  beehiiv: {
    key: 'b'.repeat(32),
    host: 'api.beehiiv.com',
    name: 'Letters',
    answers: {
      '/v2/publications': { data: [{ id: 'pub_1', name: 'Letters' }] },
      '/v2/publications/pub_1/posts': {
        data: [
          {
            id: 'post_1',
            title: 'October',
            web_url: 'https://letters.example.org/p/october?utm_source=x',
            publish_date: 1793000000,
            stats: { email: { unique_opens: 45, unique_clicks: 8 } },
          },
        ],
      },
    },
    post: {
      key: 'post_1',
      url: 'https://letters.example.org/p/october',
      title: 'October',
      published: '2026-10-26',
      counts: { views: 45, clicks: 8 },
    },
  },
  kit: {
    key: 'kit_' + 'a'.repeat(24),
    host: 'api.kit.com',
    name: 'Ada',
    answers: {
      '/v4/account': { account: { id: 7, name: 'Ada' } },
      '/v4/broadcasts/stats': {
        broadcasts: [
          {
            id: 27,
            subject: 'October',
            send_at: '2026-10-05T08:00:00Z',
            stats: { emails_opened: 30, total_clicks: 4 },
          },
          { id: 28, subject: 'Draft', send_at: null, stats: {} },
        ],
      },
    },
    post: {
      key: '27',
      title: 'October',
      published: '2026-10-05',
      counts: { views: 30, clicks: 4 },
    },
  },
  mailchimp: {
    key: 'a'.repeat(32) + '-us7',
    host: 'us7.api.mailchimp.com',
    name: 'Studio',
    answers: {
      '/3.0/': { account_id: 'abc', account_name: 'Studio' },
      '/3.0/reports': {
        reports: [
          {
            id: 'c1',
            subject_line: 'October',
            send_time: '2026-10-05T08:00:00+00:00',
            opens: { unique_opens: 12 },
            clicks: { unique_subscriber_clicks: 3 },
          },
        ],
      },
    },
    post: {
      key: 'c1',
      title: 'October',
      published: '2026-10-05',
      counts: { views: 12, clicks: 3 },
    },
  },
  brevo: {
    key: 'xkeysib-' + 'a'.repeat(40),
    host: 'api.brevo.com',
    name: 'Studio',
    answers: {
      '/v3/account': { companyName: 'Studio' },
      '/v3/emailCampaigns': {
        campaigns: [
          {
            id: 1,
            subject: 'October',
            sentDate: '2026-10-05T08:00:00Z',
            statistics: { globalStats: { uniqueViews: 9, uniqueClicks: 0 } },
          },
          {
            id: 2,
            subject: 'March',
            sentDate: '2026-03-05T08:00:00Z',
            statistics: { globalStats: { uniqueViews: 1, uniqueClicks: 0 } },
          },
        ],
      },
    },
    post: { key: '1', title: 'October', published: '2026-10-05', counts: { views: 9, clicks: 0 } },
  },
  mailerlite: {
    key: 'a'.repeat(60),
    host: 'connect.mailerlite.com',
    name: 'MailerLite',
    answers: {
      '/api/campaigns': {
        data: [
          {
            id: '1',
            name: 'Internal name',
            finished_at: '2026-10-05 15:12:17',
            emails: [{ subject: 'October' }],
            stats: { unique_opens_count: 5, unique_clicks_count: 2 },
          },
        ],
      },
    },
    post: { key: '1', title: 'October', published: '2026-10-05', counts: { views: 5, clicks: 2 } },
  },
  buzzsprout: {
    key: 'a'.repeat(32),
    host: 'www.buzzsprout.com',
    name: 'Talk show',
    answers: {
      '/api/podcasts': [{ id: 5, title: 'Talk show' }],
      '/api/5/episodes': [
        {
          id: 9,
          title: 'One',
          audio_url: 'https://www.buzzsprout.com/5/episodes/9-one.mp3',
          published_at: '2026-10-05T03:00:00.000-04:00',
          total_downloads: 150,
          private: false,
        },
        { id: 10, title: 'Members', published_at: '2026-10-06T03:00:00Z', private: true },
      ],
    },
    post: {
      key: '9',
      url: 'https://www.buzzsprout.com/5/episodes/9-one',
      title: 'One',
      published: '2026-10-05',
      counts: { views: 150 },
    },
  },
  transistor: {
    key: 'a'.repeat(24),
    host: 'api.transistor.fm',
    name: 'Talk show',
    answers: {
      '/v1/shows': { data: [{ id: '3', attributes: { title: 'Talk show' } }] },
      '/v1/episodes': {
        data: [
          {
            id: '9',
            attributes: {
              title: 'One',
              status: 'published',
              share_url: 'https://share.example.org/s/1',
              published_at: '2026-10-05 00:00:00 UTC',
            },
          },
        ],
      },
      '/v1/analytics/3/episodes': {
        data: {
          attributes: {
            episodes: [
              {
                id: 9,
                downloads: [
                  { date: '05-10-2026', downloads: 7 },
                  { date: '06-10-2026', downloads: 5 },
                ],
              },
            ],
          },
        },
      },
    },
    post: { key: '9', title: 'One', published: '2026-10-05', counts: { views: 12 } },
  },
  buttondown: {
    key: 'a1b2c3d4-0000-4000-8000-000000000000',
    host: 'api.buttondown.com',
    name: 'ada',
    answers: {
      '/v1/accounts/me': { username: 'ada', email_address: 'hidden' },
      '/v1/emails': {
        results: [
          {
            id: 'em_1',
            subject: 'October',
            absolute_url: 'https://buttondown.com/ada/archive/october/',
            publish_date: '2026-10-05T08:00:00Z',
            analytics: null,
          },
        ],
      },
      '/v1/emails/em_1/analytics': { opens: 40, clicks: 0, recipients: 90 },
    },
    post: {
      key: 'em_1',
      url: 'https://buttondown.com/ada/archive/october/',
      title: 'October',
      published: '2026-10-05',
      counts: { views: 40, clicks: 0 },
    },
  },
  emailoctopus: {
    key: 'eo_' + 'a'.repeat(60),
    host: 'api.emailoctopus.com',
    name: 'EmailOctopus',
    answers: {
      '/campaigns': {
        data: [
          { id: 'c-1', status: 'sent', subject: 'October', sent_at: '2026-10-05T08:00:00+00:00' },
          { id: 'c-2', status: 'draft', subject: 'Later', sent_at: null },
          { id: 'c-3', status: 'sent', subject: 'Old', sent_at: '2024-10-05T08:00:00+00:00' },
        ],
      },
      '/campaigns/c-1/reports/summary': {
        opened: { total: 60, unique: 41 },
        clicked: { total: 9, unique: 7 },
      },
    },
    post: {
      key: 'c-1',
      title: 'October',
      published: '2026-10-05',
      counts: { views: 41, clicks: 7 },
    },
  },
  getresponse: {
    key: 'a'.repeat(32),
    host: 'api.getresponse.com',
    name: 'Studio',
    answers: {
      '/v3/accounts': { accountId: 'VfEy1', companyName: 'Studio' },
      '/v3/newsletters': [
        {
          newsletterId: 'N',
          subject: 'October',
          sendOn: '2026-10-05T08:00:00+0000',
          sendMetrics: { status: 'finished' },
        },
        {
          newsletterId: 'M',
          subject: 'Next year',
          sendOn: '2027-01-05T08:00:00+0000',
          sendMetrics: { status: 'scheduled' },
        },
      ],
      '/v3/newsletters/N/statistics': [
        { uniqueOpened: 80, uniqueHumanOpened: 50, uniqueClicked: 9, uniqueHumanClicked: 6 },
      ],
    },
    post: { key: 'N', title: 'October', published: '2026-10-05', counts: { views: 50, clicks: 6 } },
  },
};
for (const id of keyedIds)
  test(id + ' reads posts with a key that reaches one host only', async () => {
    const { key, host, answers, name, post } = services[id];
    const fetcher = async (input: unknown, init?: RequestInit) => {
      const url = new URL(String(input));
      assert.equal(url.origin, 'https://' + host);
      assert.ok(!String(input).includes(key), 'The key stays out of the address.');
      assert.ok(
        Object.values(init!.headers as Record<string, string>).some((v) => v.includes(key)),
      );
      assert.equal(init!.redirect, 'manual');
      const answer = answers[url.pathname];
      assert.ok(answer, 'Unexpected path ' + url.pathname);
      return Response.json(answer);
    };
    const [account] = await keyedAccounts(id, key, fetcher);
    assert.equal(account!.name, name);
    const posts = await readKeyed(id, account!.handle, key, now, fetcher);
    assert.deepEqual({ ...posts[0], ...post }, posts[0]);
    // Brevo's old totals shrink, so they are left out. Drafts and members' posts are not listed.
    assert.equal(posts.length, id === 'brevo' ? 2 : 1);
    if (id === 'brevo') assert.deepEqual(posts[1]!.counts, {});
    await assert.rejects(
      keyedAccounts(id, key, async () => new Response('', { status: 401 })),
      (error: Error) => error.message.includes(keyedLabels[id]!) && !error.message.includes(key),
    );
    await assert.rejects(keyedAccounts(id, 'short', fetcher), /does not look like/);
  });
test('Kit without counts still lists newsletters, and an unready answer is retried later', async () => {
  const { key } = services.kit;
  const posts = await readKeyed('kit', '7', key, now, async (input) =>
    String(input).includes('/stats')
      ? new Response('', { status: 403 })
      : Response.json({
          broadcasts: [{ id: 1, subject: 'A', send_at: '2026-10-05T08:00:00Z' }],
        }),
  );
  assert.deepEqual(posts[0]!.counts, {});
  await assert.rejects(
    readKeyed('beehiiv', 'pub_1', services.beehiiv.key, now, async () =>
      Response.json({}, { status: 202, headers: { 'retry-after': '60' } }),
    ),
    { code: 'UNAVAILABLE' },
  );
});

const booked = '2026-12-18T10:00:00.000Z';
const sources: Record<
  OutcomeSource,
  { tools: Tools; count: number; answer: (url: URL) => unknown }
> = {
  calcom: {
    tools: { calcom: 'cal_live_' + 'a'.repeat(24) },
    count: 2,
    answer: (url) =>
      url.searchParams.get('cursor')
        ? { data: [{ createdAt: booked, status: 'accepted' }], pagination: { nextCursor: null } }
        : {
            data: [
              { createdAt: booked, status: 'accepted' },
              { createdAt: booked, status: 'cancelled' },
            ],
            pagination: { nextCursor: 'n' },
          },
  },
  calendly: {
    tools: { calendly: 'a'.repeat(60) },
    count: 1,
    answer: (url) =>
      url.pathname === '/users/me'
        ? { resource: { uri: 'https://api.calendly.com/users/AB12' } }
        : {
            collection: [{ created_at: booked }, { created_at: '2026-01-01T00:00:00Z' }],
            pagination: { next_page_token: null },
          },
  },
  typeform: {
    tools: { typeform: { key: 'tfp_' + 'a'.repeat(30), form: 'AbC123' } },
    count: 1,
    answer: () => ({
      items: [{ submitted_at: '2026-12-18T10:00:00Z', token: 't', answers: ['x'] }],
    }),
  },
  tally: {
    tools: { tally: { key: 'tly-' + 'a'.repeat(20), form: 'wAbC12' } },
    count: 2,
    answer: (url) => ({
      submissions: [{ submittedAt: booked }],
      hasMore: url.searchParams.get('page') === '1',
    }),
  },
  gumroad: {
    tools: { gumroad: 'a'.repeat(43) },
    count: 1,
    answer: () => ({
      sales: [
        { created_at: '2026-12-18T10:00:00Z', refunded: false },
        { created_at: '2026-12-18T11:00:00Z', refunded: true },
      ],
    }),
  },
  acuity: {
    tools: { acuity: { key: 'a'.repeat(32), user: '12345' } },
    count: 1,
    answer: (url) => {
      assert.equal(url.searchParams.get('excludeForms'), 'true');
      return [
        { dateCreated: 'December 18, 2026', datetime: '2027-01-05T10:00:00-0500' },
        { dateCreated: 'June 1, 2026', datetime: '2027-01-06T10:00:00-0500' },
      ];
    },
  },
  jotform: {
    tools: { jotform: { key: 'a'.repeat(32), form: '12345678' } },
    count: 1,
    answer: () => ({
      content: [
        { created_at: '2026-12-18 23:30:00', status: 'ACTIVE', answers: { 1: 'x' } },
        { created_at: '2026-12-18 23:40:00', status: 'DELETED' },
      ],
    }),
  },
  fillout: {
    tools: { fillout: { key: 'a'.repeat(32), form: 'aBcD1234' } },
    count: 2,
    answer: (url) => ({
      responses: [{ submissionTime: booked, questions: ['x'] }],
      totalResponses: 151,
      pageCount: url.searchParams.get('offset') === '0' ? 2 : 1,
    }),
  },
  hubspot: {
    tools: { hubspot: 'pat-eu1-' + 'a'.repeat(36) },
    count: 1,
    answer: () => ({ total: 1, results: [{ id: '1', createdAt: booked }] }),
  },
  eventbrite: {
    tools: { eventbrite: 'A'.repeat(20) },
    count: 1,
    answer: (url) =>
      url.pathname === '/v3/users/me/organizations/'
        ? { organizations: [{ id: '77' }] }
        : {
            attendees: [
              { created: '2026-12-18T10:00:00Z', cancelled: false, refunded: false },
              { created: '2026-12-18T11:00:00Z', cancelled: true, refunded: false },
            ],
            pagination: { has_more_items: false },
          },
  },
  polar: {
    tools: { polar: 'polar_oat_' + 'a'.repeat(30) },
    count: 1,
    answer: () => ({
      items: [
        { created_at: booked, status: 'paid', billing_reason: 'purchase' },
        { created_at: booked, status: 'paid', billing_reason: 'subscription_cycle' },
        { created_at: booked, status: 'refunded', billing_reason: 'purchase' },
      ],
      pagination: { total_count: 3, max_page: 1 },
    }),
  },
  savvycal: {
    tools: { savvycal: 'pt_secret_' + 'a'.repeat(24) },
    count: 2,
    answer: (url) => ({
      entries: [{ created_at: booked, state: 'confirmed', attendees: [{ email: 'x' }] }],
      metadata: { after: url.searchParams.get('after') ? null : 'n' },
    }),
  },
  tidycal: {
    tools: { tidycal: 'a'.repeat(60) },
    count: 1,
    answer: (url) => {
      // The second page reaches back too far. Nothing older is asked for.
      assert.notEqual(url.searchParams.get('page'), '3');
      return url.searchParams.get('page') === '1'
        ? {
            data: [
              { created_at: booked, cancelled_at: null, contact: { email: 'x' } },
              { created_at: booked, cancelled_at: booked },
            ],
            next_page_url: 'https://elsewhere.example.org/never-followed',
          }
        : { data: [{ created_at: '2026-01-01T00:00:00Z' }], next_page_url: 'more' };
    },
  },
  luma: {
    tools: { luma: 'secret-' + 'a'.repeat(24) },
    count: 2,
    answer: (url) =>
      url.pathname === '/v1/calendars/events/list'
        ? { entries: [{ id: 'evt-1' }, { id: 'evt-2' }], has_more: false }
        : {
            entries: [
              { registered_at: booked, user_email: 'x' },
              { registered_at: '2026-01-01T00:00:00Z' },
              { registered_at: null },
            ],
            has_more: true, // Older guests are not asked for.
            next_cursor: 'n',
          },
  },
  teachable: {
    tools: { teachable: 'a'.repeat(32) },
    count: 1,
    answer: () => ({
      transactions: [
        { id: 1, sale_id: 7, purchased_at: booked, status: 'paid', charge: 100 },
        { id: 2, sale_id: 7, purchased_at: booked, status: 'paid' }, // An instalment.
        { id: 3, sale_id: 8, purchased_at: booked, status: null },
        { id: 4, sale_id: 9, purchased_at: booked, status: 'paid', has_chargeback: true },
      ],
      meta: { number_of_pages: 1 },
    }),
  },
  stripelinks: {
    tools: { stripelinks: 'rk_live_' + 'a'.repeat(24) },
    count: 2,
    answer: (url) => {
      const sale = {
        payment_link: 'plink_1',
        payment_status: 'paid',
        created: +new Date(booked) / 1000,
      };
      return url.searchParams.get('starting_after')
        ? { data: [{ id: 'cs_4', ...sale }], has_more: false }
        : {
            data: [
              { id: 'cs_1', ...sale, customer_email: 'x' },
              { id: 'cs_2', ...sale, payment_status: 'unpaid' },
              { id: 'cs_3', ...sale, payment_link: null },
            ],
            has_more: true,
          };
    },
  },
  paddle: {
    tools: { paddle: 'pdl_live_apikey_' + 'a'.repeat(30) },
    count: 2,
    answer: (url) => ({
      data: [{ created_at: booked, status: 'completed', details: {} }],
      meta: {
        pagination: url.searchParams.get('after')
          ? { has_more: false }
          : { has_more: true, next: 'https://elsewhere.example.org/transactions?after=txn_1' },
      },
    }),
  },
  opencollective: {
    tools: { opencollective: 'studio' },
    count: 2,
    answer: () => ({
      data: {
        account: {
          orders: {
            totalCount: 3,
            nodes: ['PAID', 'ACTIVE', 'ERROR'].map((status) => ({ createdAt: booked, status })),
          },
        },
      },
    }),
  },
};
for (const id of Object.keys(sources) as OutcomeSource[])
  test(id + ' becomes daily counts without names, answers or amounts', async () => {
    const { tools, count, answer } = sources[id];
    const result = await outcomes(id, tools, now, async (input) =>
      Response.json(answer(new URL(String(input)))),
    );
    assert.equal(result.rows.length, 28); // Quiet days in a complete answer are zero.
    assert.equal(result.rows.at(-1)!.day, '2026-12-20'); // Today is not over.
    const active = result.rows.filter((row) => row.count);
    assert.deepEqual(
      active.map((r) => [r.day, r.count]),
      [['2026-12-18', count]],
    );
    assert.deepEqual(Object.keys(active[0]!).sort(), ['count', 'day', 'metric', 'source']);
  });
const named = { utm_campaign: 'pricing-talk' },
  foreign = { utm_campaign: 'somebody@example.org' };
const linked: [OutcomeSource, (url: URL) => object][] = [
  [
    'calendly',
    (url) =>
      url.pathname === '/users/me'
        ? { resource: { uri: 'https://api.calendly.com/users/AB12' } }
        : url.pathname.endsWith('/invitees')
          ? {
              collection: [
                {
                  email: 'guest@example.org',
                  tracking: url.pathname.includes('/one/') ? named : foreign,
                },
              ],
            }
          : {
              collection: ['one', 'two'].map((id) => ({
                uri: 'https://api.calendly.com/scheduled_events/' + id,
                created_at: booked,
              })),
              pagination: { next_page_token: null },
            },
  ],
  [
    'calcom',
    () => ({
      data: [
        { createdAt: booked, status: 'accepted', bookingFieldsResponses: named },
        { createdAt: booked, status: 'cancelled', bookingFieldsResponses: named },
        { createdAt: booked, status: 'accepted', bookingFieldsResponses: foreign },
      ],
      pagination: { nextCursor: null },
    }),
  ],
  [
    'typeform',
    () => ({
      items: [
        { submitted_at: booked, hidden: named },
        { submitted_at: booked, hidden: foreign },
      ],
    }),
  ],
  [
    'fillout',
    () => ({
      responses: [
        {
          submissionTime: booked,
          urlParameters: [{ id: 'a', name: 'utm_campaign', value: 'pricing-talk' }],
        },
        { submissionTime: booked, urlParameters: [] },
      ],
      totalResponses: 2,
    }),
  ],
  [
    'polar',
    () => ({
      items: [
        { created_at: booked, status: 'paid', billing_reason: 'purchase', metadata: named },
        {
          created_at: booked,
          status: 'paid',
          billing_reason: 'subscription_cycle',
          metadata: named,
        },
        { created_at: booked, status: 'paid', billing_reason: 'purchase', metadata: foreign },
      ],
      pagination: { max_page: 1 },
    }),
  ],
  [
    'stripelinks',
    () => ({
      data: ['pricing-talk', 'order-77'].map((client_reference_id) => ({
        client_reference_id,
        payment_link: 'plink_1',
        payment_status: 'paid',
        created: +new Date(booked) / 1000,
      })),
      has_more: false,
    }),
  ],
  [
    'paddle',
    () => ({
      data: [
        { created_at: booked, custom_data: named },
        { created_at: booked, custom_data: foreign },
      ],
      meta: { pagination: { has_more: false } },
    }),
  ],
  [
    'jotform',
    () => ({
      content: [
        {
          created_at: '2026-12-18 10:00:00',
          answers: { 3: { name: 'utm_campaign', type: 'control_hidden', answer: 'pricing-talk' } },
        },
        {
          created_at: '2026-12-18 11:00:00',
          answers: { 4: { name: 'message', answer: 'pricing-talk from guest@example.org' } },
        },
      ],
    }),
  ],
  [
    'savvycal',
    () => ({
      entries: [
        { created_at: booked, metadata: named },
        { created_at: booked, metadata: foreign },
      ],
      metadata: { after: null },
    }),
  ],
  [
    'luma',
    (url) =>
      url.pathname === '/v1/calendars/events/list'
        ? { entries: [{ id: 'evt-1' }], has_more: false }
        : {
            entries: [
              { registered_at: booked, attribution_params: named },
              { registered_at: booked, attribution_params: foreign },
            ],
            has_more: false,
          },
  ],
  [
    'tally',
    () => ({
      questions: [
        {
          id: 'q1',
          type: 'HIDDEN_FIELDS',
          fields: [{ uuid: 'u1', type: 'HIDDEN_FIELDS', title: 'utm_campaign' }],
        },
        { id: 'q2', type: 'INPUT_TEXT', title: 'utm_campaign' },
      ],
      submissions: [
        { submittedAt: booked, responses: [{ questionId: 'q1', answer: { u1: 'pricing-talk' } }] },
        // What a person typed never counts as a link.
        { submittedAt: booked, responses: [{ questionId: 'q2', answer: 'pricing-talk' }] },
      ],
      hasMore: false,
    }),
  ],
];
test('a Tally form without the hidden field credits no link instead of zero', async () => {
  const result = await outcomes(
    'tally',
    sources.tally.tools,
    now,
    async () => Response.json({ questions: [], submissions: [{ submittedAt: booked }] }),
    new Set(['pricing-talk']),
  );
  assert.equal(result.links, undefined);
  assert.equal(result.rows.at(-3)!.count, 1);
});
for (const [id, answer] of linked)
  test(id + ' credits only the owner’s own link names', async () => {
    const run = (tags?: Set<string>) =>
      outcomes(
        id,
        sources[id].tools,
        now,
        async (input) => Response.json(answer(new URL(String(input)))),
        tags,
      );
    const result = await run(new Set(['pricing-talk']));
    assert.deepEqual(result.links!.rows, [{ tag: 'pricing-talk', day: '2026-12-18', count: 1 }]);
    assert.equal(
      result.rows.reduce((sum, row) => sum + row.count, 0),
      2,
    );
    assert.doesNotMatch(JSON.stringify(result), /example\.org/);
    assert.equal((await run()).links, undefined); // Without links nothing more is asked.
    // The same answer with a test's name: seen, and left out of the total and of every link.
    const test = 'riscontro-test-0a1b2c3d';
    const tried = await outcomes(
      id,
      sources[id].tools,
      now,
      async (input) =>
        Response.json(
          JSON.parse(
            JSON.stringify(answer(new URL(String(input)))).replaceAll(
              '"pricing-talk"',
              `"${test}"`,
            ),
          ),
        ),
      new Set(['pricing-talk']),
    );
    assert.deepEqual([...tried.tests], [[test, '2026-12-18']]);
    assert.deepEqual(tried.links!.rows, []);
    assert.equal(
      tried.rows.reduce((sum, row) => sum + row.count, 0),
      1,
    );
  });
test('a busy Calendly account keeps its total and credits no link in part', async () => {
  let lookups = 0;
  const result = await outcomes(
    'calendly',
    sources.calendly.tools,
    now,
    async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/invitees')) lookups++;
      return Response.json(
        url.pathname === '/users/me'
          ? { resource: { uri: 'https://api.calendly.com/users/AB12' } }
          : {
              collection: Array.from({ length: 101 }, (_, i) => ({
                uri: 'https://api.calendly.com/scheduled_events/' + i,
                created_at: booked,
              })),
              pagination: { next_page_token: null },
            },
      );
    },
    new Set(['pricing-talk']),
  );
  assert.equal(lookups, 0);
  assert.equal(result.links, undefined);
  assert.equal(result.rows.at(-3)!.count, 101);
});

test('untracked Buttondown letters have no counts instead of zeros', async () => {
  const [post] = await readKeyed('buttondown', 'account', services.buttondown.key, now, async () =>
    Response.json({
      results: [
        {
          id: 'em_2',
          subject: 'Quiet',
          publish_date: '2026-10-05T08:00:00Z',
          analytics: { opens: 0, clicks: 0 },
        },
      ],
    }),
  );
  assert.deepEqual(post!.counts, {});
});
test('HubSpot is asked for dates only, and European accounts use the European address', async () => {
  let asked = '';
  await outcomes('hubspot', { hubspot: 'pat-eu1-x' }, now, async (_url, init) => {
    asked = String(init!.body);
    return Response.json({ results: [] });
  });
  assert.deepEqual(JSON.parse(asked).properties, ['createdate']);
  for (const [id, host] of [
    ['jotform', 'eu-api.jotform.com'],
    ['fillout', 'eu-api.fillout.com'],
  ] as const) {
    const access = { key: 'a'.repeat(32), form: '12345678', region: 'eu' as const };
    await outcomes(id, { [id]: access }, now, async (input) => {
      assert.equal(new URL(String(input)).hostname, host);
      return Response.json({ content: [], responses: [], totalResponses: 0 });
    });
  }
});
test('an endless list is refused rather than cut short', async () => {
  await assert.rejects(
    outcomes('gumroad', { gumroad: 'a'.repeat(43) }, now, async () =>
      Response.json({ sales: [], next_page_key: 'again' }),
    ),
    { code: 'ROW_LIMIT' },
  );
});
