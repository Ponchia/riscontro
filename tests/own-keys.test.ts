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
test('an endless list is refused rather than cut short', async () => {
  await assert.rejects(
    outcomes('gumroad', { gumroad: 'a'.repeat(43) }, now, async () =>
      Response.json({ sales: [], next_page_key: 'again' }),
    ),
    { code: 'ROW_LIMIT' },
  );
});
