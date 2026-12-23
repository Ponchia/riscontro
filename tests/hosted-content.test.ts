import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accounts, Accounts } from '../src/hosted/accounts.js';
import { readInvitations } from '../src/hosted/setup.js';
import { HostedJobs } from '../src/hosted/jobs.js';
import { HostedService } from '../src/hosted/service.js';
import { availableSources, supplement } from '../src/hosted/sources.js';
import { toolsFor } from '../src/hosted/vault.js';
import type { Fetcher } from '../src/http.js';
import type { Services } from '../src/hosted/settings.js';
import { now } from './helpers.js';

const origin = 'https://workspace.example',
  first = 'first@example.org',
  second = 'second@example.org';
const channel = 'UC' + 'a'.repeat(22);
const later = (minutes: number) => new Date(+now + minutes * 60000);
const date = (days: number) => new Date(+now - days * 86400000).toISOString();
const feed = (views = 100) =>
  '<feed>' +
  Array.from(
    { length: 6 },
    (_, i) =>
      `<entry><yt:videoId>abcdefghij${i}</yt:videoId><title>Private title ${i}</title><link rel="alternate" href="https://www.youtube.com/watch?v=x"/><published>${date(3 + i * 7)}</published><media:statistics views="${i === 2 ? views * 4 : views}"/></entry>`,
  ).join('') +
  '</feed>';
async function fixture(t: TestContext, fetcher: Fetcher, services: Services = {}) {
  const root = await mkdtemp(join(tmpdir(), 'hosted-content-'));
  const db = await accounts(root);
  t.after(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  const mails: string[] = [];
  const users = new Accounts(
    db,
    readInvitations([{ email: first }, { email: second }]),
    async (_to, _subject, text) => {
      mails.push(text);
    },
    services,
  );
  const app = new HostedService(root, users, origin, fetcher);
  const call = (path: string, data: unknown, cookie = '', csrf = '', at = now) =>
    app.respond(
      new Request(origin + path, {
        method: data ? 'POST' : 'GET',
        headers: {
          origin,
          cookie,
          'content-type': 'application/json',
          'x-riscontro-session': csrf,
        },
        body: data ? JSON.stringify(data) : undefined,
      }),
      at,
    );
  async function login(email: string) {
    await call('/account/code', { email });
    const code = mails.at(-1)!.split('\n')[2]!;
    const cookie = (await call('/account/verify', { email, code })).headers
      .get('set-cookie')!
      .split(';')[0]!;
    const { csrf } = await (await call('/account/me', undefined, cookie)).json();
    const send = (path: string, data: unknown, at = now) => call(path, data, cookie, csrf, at);
    const tool = (action: string, value: unknown, at = now) =>
      send(
        action === 'content-import' ? '/account/totals' : '/account/tools',
        { action, value },
        at,
      );
    const me = async (at = now) => (await call('/account/me', undefined, cookie, '', at)).json();
    return { send, tool, me };
  }
  return { root, users, login, mails };
}
const creator = (accounts: { platform: string; handle: string }[] = []) => ({
  kind: 'creator',
  name: 'Ada Studio',
  goal: 'enquiries',
  accounts,
});

test('a creator workspace compares posts, records weekly results and stays separate', async (t) => {
  let requests = 0;
  const { root, users, login, mails } = await fixture(t, async (url) => {
    requests++;
    assert.equal(new URL(String(url)).host, 'www.youtube.com');
    return new Response(feed());
  });
  const a = await login(first),
    b = await login(second);
  const refused = await a.send(
    '/account/setup',
    creator([{ platform: 'youtube', handle: '@name' }]),
  );
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /Copy channel ID/);
  assert.equal((await a.me()).kind, null); // A mistyped account creates nothing.
  assert.equal(
    (await a.send('/account/setup', creator([{ platform: 'youtube', handle: channel }]))).status,
    200,
  );
  assert.equal((await b.send('/account/setup', creator())).status, 200);
  await new HostedJobs(root, users, origin, async () => {
    requests++;
    return new Response(feed());
  }).tick(later(1));
  assert.equal(requests, 1);
  await new HostedJobs(root, users, origin, async () => {
    requests++;
    return new Response(feed());
  }).tick(later(2));
  assert.equal(requests, 1); // Daily, not every pass.
  const report = await (await a.tool('content', { days: 90 })).json();
  assert.equal(report.posts.length, 6);
  assert.equal(report.best[0].multiple, 4);
  const other = await (await b.tool('content', { days: 90 })).json();
  assert.equal(other.posts.length, 0);
  // An identifier from another workspace changes nothing.
  const id = report.posts[0].id;
  assert.equal((await b.tool('content-topic', { id, topic: 'mine' })).status, 400);
  await b.tool('content-remove', id);
  assert.equal((await (await a.tool('content', { days: 90 })).json()).posts.length, 6);

  const profile = await a.me();
  assert.equal(profile.portal.project.name, 'Ada Studio');
  assert.equal(profile.review.weeks[0].outcomes, null);
  assert.ok(profile.review.actions.includes('Gave a talk'));
  assert.equal(profile.review.content.best.length, 1);
  assert.equal(
    (
      await a.send('/account/checkin', {
        from: profile.review.weeks[0].from,
        visits: null,
        outcomes: 4,
        action: 'Gave a talk',
        discovery: [null, null, null],
        expected: profile.review.weeks[0],
      })
    ).status,
    200,
  );
  const after = await a.me();
  assert.equal(after.review.weeks[0].outcomes, 4);
  assert.match(after.review.lines.join(' '), /Published · \d/);
  assert.doesNotMatch(after.review.lines.join(' '), /Private title|Visits/);
  assert.equal(
    (await a.send('/account/preferences', { weekly: true, alerts: false, paused: false })).status,
    200,
  );
  await new HostedJobs(root, users, origin, async () => new Response(feed())).tick(later(3));
  assert.match(mails.at(-1)!, /enquiries · 4/);
  assert.doesNotMatch(mails.at(-1)!, /Private title/);
  // The owner's language covers the page and the email, still without titles.
  await a.tool('options', {
    language: 'it',
    reviewWeeks: 4,
    threshold: 7,
    quiet: 0,
    notify: false,
    closed: [],
  });
  const { digest } = (await a.me()).review;
  assert.equal(digest.subject, 'La tua settimana con Riscontro');
  assert.match(digest.lines.join('\n'), /^Pubblicati · \d+ \(settimana precedente: \d+\)$/m);
  assert.match(digest.lines.join('\n'), /^Richieste · 4 /m);
  assert.doesNotMatch(digest.lines.join(' '), /Private title/);
});

test('imports, limits, pause and stop apply to followed accounts', async (t) => {
  let requests = 0;
  const { root, users, login } = await fixture(t, async () => {
    requests++;
    return new Response(feed());
  });
  const a = await login(first);
  await a.send('/account/setup', creator());
  const saved = await a.tool('content-import', [
    { date: '2026-01-05', platform: 'linkedin', title: 'One', views: 10 },
  ]);
  assert.deepEqual(await saved.json(), { added: 1, updated: 0 });
  const wrong = await a.tool('content-import', [
    { date: 'soon', platform: 'linkedin', title: 'x' },
  ]);
  assert.equal(wrong.status, 400);
  assert.match((await wrong.json()).error, /Row 1/);
  assert.equal((await a.tool('content', { days: 5000 })).status, 400);
  await a.tool('content-follow', { platform: 'youtube', handle: channel });
  assert.equal(requests, 1);
  for (let i = 0; i < 30; i++)
    await a.tool('content-check', { platform: 'youtube', handle: channel });
  assert.equal(requests, 24); // Manual checks cannot flood a platform.
  const tick = (minutes: number) =>
    new HostedJobs(root, users, origin, async () => {
      requests++;
      return new Response(feed());
    }).tick(later(minutes));
  await a.send('/account/preferences', { weekly: false, alerts: false, paused: true });
  await tick(1500);
  assert.equal(requests, 24);
  await a.tool('stop', {});
  const { accounts: followed, posts } = await (await a.tool('content', { days: 365 })).json();
  assert.equal(followed.length, 0);
  assert.ok(posts.length >= 6); // Stopping keeps saved history.
  assert.equal(
    (await a.tool('content-follow', { platform: 'youtube', handle: channel })).status,
    400,
  );
  const copy = await (await a.tool('export', undefined)).json();
  assert.ok(copy.content.items.length >= 6);
});

test('an owner’s key is tested, encrypted, bound to its workspace and never returned', async (t) => {
  const key = 'rk_test_' + 'Synthetic0'.repeat(3);
  let accept = false;
  const fetcher: Fetcher = async (url, init) => {
    assert.equal(new URL(String(url)).host, 'api.stripe.com');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + key);
    return accept
      ? Response.json({
          has_more: false,
          data: [
            {
              reporting_category: 'charge',
              currency: 'chf',
              created: +now / 1000 - 86400 * 2,
              amount: 5000,
              fee: 100,
            },
          ],
        })
      : new Response(null, { status: 401 });
  };
  const { root, users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first),
    b = await login(second);
  await a.send('/account/setup', creator());
  await b.send('/account/setup', creator());
  const full = await a.tool('key', { source: 'stripe', key: 'sk_live_' + 'x'.repeat(30) });
  assert.equal(full.status, 400);
  assert.match((await full.json()).error, /restricted/);
  assert.equal((await a.tool('key', { source: 'plausible', key: 'x'.repeat(20) })).status, 400);
  assert.equal((await a.tool('key', { source: 'stripe', key })).status, 400);
  const rows = () => users.db.prepare('SELECT * FROM credentials').all();
  assert.equal(rows().length, 0); // A refused key is not kept.
  accept = true;
  assert.equal((await a.tool('key', { source: 'stripe', key })).status, 200);
  assert.equal(rows().length, 1);
  assert.ok(!JSON.stringify(rows()).includes(key));
  const profile = JSON.stringify(await a.me()),
    copy = await (await a.tool('export', undefined)).text();
  for (const text of [profile, copy]) assert.ok(!text.includes(key));
  assert.deepEqual(JSON.parse(profile).portal.keys.saved, ['stripe']);
  const mine = users.db.prepare('SELECT id FROM owners WHERE email=?').get(first)!.id;
  const theirs = users.db.prepare('SELECT id FROM owners WHERE email=?').get(second)!.id;
  const load = (id: unknown) =>
    users.db.prepare('SELECT * FROM owners WHERE id=?').get(id as string) as never;
  assert.equal(toolsFor(users, load(mine)).stripe, key);
  await supplement(users, now, fetcher, origin, root);
  assert.ok(
    availableSources(users, load(mine), now).some((s) => s.source === 'stripe' && s.enabled),
  );
  // A row copied to another workspace cannot be opened there.
  users.db
    .prepare('INSERT INTO credentials SELECT ?,source,data FROM credentials WHERE workspace=?')
    .run(theirs!, mine!);
  assert.equal(toolsFor(users, load(theirs)).stripe, undefined);
  await a.tool('forget-key', 'stripe');
  assert.equal(toolsFor(users, load(mine)).stripe, undefined);
});

test('a newsletter key is tested, encrypted per account and deleted with it', async (t) => {
  const key = 'b'.repeat(32);
  let accept = false;
  const fetcher: Fetcher = async (url, init) => {
    const target = new URL(String(url));
    assert.equal(target.host, 'api.beehiiv.com');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + key);
    if (!accept) return new Response(null, { status: 401 });
    return Response.json({
      data: target.pathname.endsWith('/posts')
        ? [
            {
              id: 'post_1',
              title: 'October',
              publish_date: +now / 1000 - 86400 * 3,
              stats: { email: { unique_opens: 45, unique_clicks: 8 } },
            },
          ]
        : [{ id: 'pub_1', name: 'Letters' }],
    });
  };
  const { root, users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first);
  await a.send('/account/setup', creator());
  const rows = () => users.db.prepare('SELECT * FROM credentials').all();
  const content = async () => (await a.tool('content', { days: 90 })).json();
  assert.equal((await a.tool('content-key', { platform: 'beehiiv', key })).status, 400);
  assert.equal(rows().length, 0);
  accept = true;
  const saved = await a.tool('content-key', { platform: 'beehiiv', key });
  assert.equal(saved.status, 200);
  assert.equal(rows().length, 1);
  const report = await content();
  assert.equal(
    report.accounts.find((x: { platform: string }) => x.platform === 'beehiiv').name,
    'Letters',
  );
  const copy = await (await a.tool('export', undefined)).text();
  for (const text of [JSON.stringify(rows()), JSON.stringify(report), copy])
    assert.ok(!text.includes(key));
  assert.deepEqual((await a.me()).portal.keys.saved, []); // Listed under Content instead.
  // The daily round finds the key by itself.
  accept = false;
  await new HostedJobs(root, users, origin, fetcher).tick(later(1500));
  const issue = (await content()).accounts.find(
    (x: { platform: string }) => x.platform === 'beehiiv',
  );
  assert.match(issue.issue, /refused this key/);
  assert.equal(
    (await a.tool('content-unfollow', { platform: 'beehiiv', handle: 'pub_1', erase: false }))
      .status,
    200,
  );
  assert.equal(rows().length, 0);
});

test('bookings from an owner’s key fill blank weeks and never replace typed ones', async (t) => {
  const key = 'cal_live_' + 'a'.repeat(24);
  const fetcher: Fetcher = async (url) => {
    assert.equal(new URL(String(url)).host, 'api.cal.com');
    return Response.json({
      data: [{ createdAt: new Date(+now - 86400000 * 9).toISOString(), status: 'accepted' }],
      pagination: { nextCursor: null },
    });
  };
  const { root, users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first);
  await a.send('/account/setup', { ...creator(), goal: 'bookings', accounts: [] });
  const before = (await a.me()).review.weeks;
  const typed = before[1];
  assert.equal(
    (
      await a.send('/account/checkin', {
        from: typed.from,
        visits: null,
        outcomes: 7,
        action: 'Gave a talk',
        discovery: [null, null, null],
        expected: typed,
      })
    ).status,
    200,
  );
  const result = await (await a.tool('key', { source: 'calcom', key })).json();
  assert.equal(result.fills, true);
  for (const minutes of [1, 2, 1500, 1501])
    await new HostedJobs(root, users, origin, fetcher).tick(later(minutes));
  const weeks = (await a.me()).review.weeks;
  const filled = weeks.filter((w: { outcomes: number | null }) => w.outcomes !== null);
  assert.ok(filled.length >= 3);
  assert.equal(weeks.find((w: { from: string }) => w.from === typed.from).outcomes, 7);
  assert.equal(
    filled.reduce((sum: number, w: { outcomes: number }) => sum + w.outcomes, 0),
    7 +
      (filled.some(
        (w: { from: string; outcomes: number }) => w.from !== typed.from && w.outcomes === 1,
      )
        ? 1
        : 0),
  );
});

test('a link made for a post is credited with its bookings, in its own workspace only', async (t) => {
  const booking = (days: number, tag?: string) => ({
    createdAt: new Date(+now - 86400000 * days).toISOString(),
    status: 'accepted',
    bookingFieldsResponses: { email: 'guest@example.org', ...(tag ? { utm_campaign: tag } : {}) },
  });
  let bookings: object[] = [];
  const fetcher: Fetcher = async () =>
    Response.json({ data: bookings, pagination: { nextCursor: null } });
  const { root, users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first),
    b = await login(second);
  for (const owner of [a, b])
    await owner.send('/account/setup', { ...creator(), goal: 'bookings', accounts: [] });
  const link = { label: 'Preis & Wért', platform: 'linkedin', url: 'cal.com/ada/call?month=1' };
  const made = await (await a.tool('content-link', link)).json();
  assert.equal(
    made.url,
    'https://cal.com/ada/call?month=1&utm_source=linkedin&utm_medium=post&utm_campaign=preis-wert',
  );
  // Pasting a finished link makes a second one instead of nesting names.
  const again = await (await a.tool('content-link', { ...link, url: made.url })).json();
  assert.match(
    again.url,
    /\?month=1&utm_source=linkedin&utm_medium=post&utm_campaign=preis-wert-2$/,
  );
  for (const url of ['http://cal.com/ada', 'javascript:alert(1)', 'https://a:b@cal.com/x', ''])
    assert.equal((await a.tool('content-link', { ...link, url })).status, 400);
  await a.tool('key', { source: 'calcom', key: 'cal_live_' + 'a'.repeat(24) });
  bookings = [booking(3, 'preis-wert'), booking(4, 'preis-wert'), booking(4), booking(5, 'other')];
  const pass = (minutes: number) =>
    new HostedJobs(root, users, origin, fetcher).tick(later(minutes));
  const read = async (owner: typeof a) => (await owner.tool('content', { days: 90 })).json();
  await pass(1);
  let report = await read(a);
  assert.deepEqual(
    report.results.links.map((l: { tag: string; count: number }) => [l.tag, l.count]),
    [
      ['preis-wert', 2],
      ['preis-wert-2', 0],
    ],
  );
  assert.equal(report.results.through, 2);
  assert.deepEqual(report.counted, [
    { label: 'Cal.com', total: 4, names: true, setup: report.counted[0].setup },
  ]);
  // What brought bookings is suggested first, on every page, until it is answered.
  assert.equal(report.suggestion.key, 'link:preis-wert');
  assert.match(report.suggestion.detail, /on LinkedIn brought 2 bookings/);
  assert.equal((await a.me()).review.content.suggestion.key, 'link:preis-wert');
  const answer = { key: 'link:preis-wert', answer: 'done' };
  assert.equal((await b.tool('content-advice', answer)).status, 400);
  assert.equal((await a.tool('content-advice', answer)).status, 200);
  assert.equal((await a.me()).review.content.suggestion.done, true);
  bookings = [booking(3, 'preis-wert')]; // One was cancelled since.
  await pass(1500);
  report = await read(a);
  assert.equal(report.results.through, 1);
  const from = (await a.me()).review.weeks[0].from;
  for (const count of [3, 2])
    assert.equal(
      (await a.tool('content-heard', { week: from, place: 'recommendation', count })).status,
      200,
    );
  assert.equal((await a.tool('content-heard', { week: from, place: 'Bob', count: 1 })).status, 400);
  report = await read(a);
  assert.deepEqual(report.results.heard, [
    { place: 'recommendation', label: 'A recommendation', count: 2 },
  ]);
  assert.equal(report.results.through, 1); // Answers never add to what links brought.
  const other = await read(b);
  assert.deepEqual(other.results, { links: [], through: 0, heard: [] });
  await b.tool('content-unlink', 'preis-wert');
  assert.equal((await read(a)).results.links.length, 2);
  const archive = await (await a.tool('export', {})).json();
  assert.equal(archive.content.links.length, 2);
  assert.equal(archive.content.advice[0].state, 'done');
  assert.doesNotMatch(JSON.stringify(archive), /guest@example/);
  await a.tool('content-unlink', 'preis-wert');
  report = await read(a);
  assert.equal(report.results.through, 0);
  assert.equal(report.results.links.length, 1);
});

test('a YouTube channel name is resolved with the operator’s key', async (t) => {
  const youtubeKey = 'A'.repeat(39);
  const hosts: string[] = [];
  const { login } = await fixture(
    t,
    async (url, init) => {
      const target = new URL(String(url));
      hosts.push(target.host);
      if (target.host !== 'youtube.googleapis.com') return new Response(feed());
      assert.equal(new Headers(init?.headers).get('x-goog-api-key'), youtubeKey);
      assert.ok(!target.href.includes(youtubeKey));
      return Response.json(
        target.searchParams.get('forHandle') === 'ada' ? { items: [{ id: channel }] } : {},
      );
    },
    { youtubeKey },
  );
  const a = await login(first);
  await a.send('/account/setup', { ...creator(), accounts: [] });
  const missing = await a.tool('content-follow', { platform: 'youtube', handle: '@nobody' });
  assert.equal(missing.status, 400);
  assert.match((await missing.json()).error, /no channel called @nobody/);
  assert.equal(
    (
      await a.tool('content-follow', {
        platform: 'youtube',
        handle: 'https://www.youtube.com/@ada',
      })
    ).status,
    200,
  );
  assert.equal(hosts.length, 3); // Two lookups and one read of the public feed.
});

test('Google Analytics consent is bound to its session and offers only returned properties', async (t) => {
  const calls: string[] = [];
  let scope = 'https://www.googleapis.com/auth/analytics.readonly';
  const { users, login } = await fixture(
    t,
    async (url) => {
      const target = new URL(String(url));
      calls.push(target.host);
      if (target.host === 'oauth2.googleapis.com')
        return Response.json({
          access_token: 'synthetic-access',
          refresh_token: 'synthetic-refresh',
          scope,
        });
      return Response.json({
        accountSummaries: [
          { propertySummaries: [{ property: 'properties/42', displayName: 'Practice site' }] },
        ],
      });
    },
    {
      google: {
        clientId: 'synthetic-client',
        clientSecret: 'synthetic-client',
        vaultKey: 'v'.repeat(40),
      },
    },
  );
  const a = await login(first),
    b = await login(second);
  for (const [who, host] of [
    [a, 'practice.example'],
    [b, 'other.example'],
  ] as const)
    await who.send('/account/setup', { kind: 'website', host, goal: 'bookings', automatic: false });
  const start = async () => {
    const { url } = await (await a.tool('ga-connect', undefined)).json();
    const link = new URL(url);
    assert.equal(link.origin, 'https://accounts.google.com');
    return link.searchParams.get('state')!;
  };
  const state = await start();
  assert.notEqual((await b.tool('consent', { code: 'c', state })).status, 200);
  assert.deepEqual(calls, []);
  scope += ' https://www.googleapis.com/auth/analytics.edit';
  assert.notEqual((await a.tool('consent', { code: 'c', state })).status, 200);
  assert.deepEqual(calls, ['oauth2.googleapis.com']);
  scope = scope.split(' ')[0]!;
  const again = await start();
  assert.equal((await a.tool('consent', { code: 'c', state: again })).status, 200);
  assert.notEqual((await a.tool('consent', { code: 'c', state: again })).status, 200); // Used once.
  const profile = await a.me();
  assert.deepEqual(profile.portal.googleAnalytics.pending, [{ id: '42', name: 'Practice site' }]);
  assert.ok(!JSON.stringify(profile).includes('synthetic-refresh'));
  assert.ok(
    !JSON.stringify(users.db.prepare('SELECT * FROM snapshots').all()).includes(
      'synthetic-refresh',
    ),
  );
  assert.equal((await a.tool('ga-property', '7')).status, 400);
  assert.equal((await a.tool('ga-property', '42')).status, 200);
  const connected = await a.me();
  assert.ok(
    connected.portal.reports.some(
      (r: { source: string; enabled: boolean }) => r.source === 'ga4' && r.enabled,
    ),
  );
  assert.equal(connected.portal.googleAnalytics.pending, undefined);
});

test('a pasted link is enough to follow an account, and an unknown one says so', async (t) => {
  const fetcher: Fetcher = async (url) => {
    assert.equal(new URL(String(url)).host, 'dev.to');
    return Response.json([]);
  };
  const { login } = await fixture(t, fetcher);
  const a = await login(first);
  await a.send('/account/setup', {
    ...creator(),
    accounts: [{ platform: '', handle: 'https://dev.to/ada' }],
  });
  const { accounts: saved } = await (await a.tool('content', { days: 90 })).json();
  assert.deepEqual([saved[0].platform, saved[0].handle], ['devto', 'ada']);
  const added = await (
    await a.tool('content-follow', { platform: '', handle: 'https://dev.to/grace' })
  ).json();
  assert.equal(added.label, 'DEV');
  const unknown = await a.tool('content-follow', {
    platform: '',
    handle: 'ada',
  });
  assert.equal(unknown.status, 400);
  assert.match((await unknown.json()).error, /do not recognize this link/);
  const closed = await a.tool('content-follow', {
    platform: '',
    handle: 'https://www.linkedin.com/in/ada',
  });
  assert.equal(closed.status, 400);
  assert.match((await closed.json()).error, /LinkedIn does not let/);
});
test('a full-length Calendly token and an Acuity account are read back from the vault', async (t) => {
  const token = 'eyJ' + 'a'.repeat(474);
  const fetcher: Fetcher = async (url, init) => {
    const { host, pathname } = new URL(String(url));
    const { Authorization } = init!.headers as Record<string, string>;
    if (host === 'acuityscheduling.com') {
      assert.equal(Authorization, 'Basic ' + btoa('12345:' + 'b'.repeat(32)));
      return Response.json([]);
    }
    assert.equal(Authorization, 'Bearer ' + token);
    return Response.json(
      pathname === '/users/me'
        ? { resource: { uri: 'https://api.calendly.com/users/AB12' } }
        : { collection: [], pagination: { next_page_token: null } },
    );
  };
  const { users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first);
  await a.send('/account/setup', { ...creator(), goal: 'bookings', accounts: [] });
  assert.equal((await a.tool('key', { source: 'calendly', key: token })).status, 200);
  assert.equal(
    (await a.tool('key', { source: 'acuity', key: 'b'.repeat(32), user: '12345' })).status,
    200,
  );
  const owner = users.db.prepare('SELECT * FROM owners WHERE kind IS NOT NULL').get()!;
  const tools = toolsFor(users, owner as never);
  assert.equal(tools.calendly, token);
  assert.deepEqual(tools.acuity, { key: 'b'.repeat(32), user: '12345' });
});
