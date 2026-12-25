import { test, type TestContext } from 'node:test';
import { createHash, createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accounts, Accounts } from '../src/hosted/accounts.js';
import { readInvitations } from '../src/hosted/setup.js';
import { HostedJobs } from '../src/hosted/jobs.js';
import { adviceText, languages } from '../src/hosted/briefing.js';
import { HostedService } from '../src/hosted/service.js';
import { availableSources, supplement } from '../src/hosted/sources.js';
import { toolsFor } from '../src/hosted/vault.js';
import { stopAll } from '../src/hosted/membership.js';
import { weekLink } from '../src/hosted/note.js';
import { formatPilot, pilotReport, recordVisit } from '../src/hosted/pilot.js';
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
        ['content-import', 'content-names-save'].includes(action)
          ? '/account/totals'
          : '/account/tools',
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
  assert.match(mails.at(-1)!, /Enquiries · 4/);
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
  assert.match(digest.lines.join('\n'), /^Richieste · 4$/m);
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

test('Open Collective needs the address of a public page and nothing else', async (t) => {
  const asked: string[] = [];
  const fetcher = async (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).startsWith('https://api.opencollective.com/')) return new Response(feed());
    asked.push(JSON.parse(String(init!.body)).variables.slug);
    assert.equal(new Headers(init!.headers).get('authorization'), null);
    return Response.json({ data: { account: { orders: { totalCount: 0, nodes: [] } } } });
  };
  const { login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first);
  await a.send('/account/setup', { ...creator(), goal: 'orders', accounts: [] });
  const add = async (page: string) =>
    (await a.tool('key', { source: 'opencollective', page })).status;
  assert.equal(await add('https://opencollective.com/studio?ref=x'), 200);
  assert.equal(await add('Studio'), 200);
  assert.equal(await add('https://example.org/studio'), 400);
  assert.equal(await add('../studio'), 400);
  assert.deepEqual(asked, ['studio', 'studio']);
});

test('Ko-fi, Buy Me a Coffee and Payhip payments count once, without names, amounts or keys', async (t) => {
  const { root, users, login } = await fixture(t, async () => new Response(feed()), {
    vaultKey: 'v'.repeat(40),
  });
  const app = new HostedService(root, users, origin);
  const a = await login(first);
  await a.send('/account/setup', { ...creator(), goal: 'orders', accounts: [] });
  const id = (await a.me()).portal.id;
  const token = '11111111-2222-4333-8444-555555555555',
    secret = 's'.repeat(32),
    payhip = 'payhip-api-key-example';
  const post = async (source: string, body: string, headers: Record<string, string> = {}) =>
    (
      await app.respond(
        new Request(origin + '/hooks/' + source + '/' + id, { method: 'POST', body, headers }),
        now,
      )
    ).status;
  const kofi = (change: object) =>
    post(
      'kofi',
      new URLSearchParams({
        data: JSON.stringify({
          verification_token: token,
          timestamp: now.toISOString(),
          type: 'Donation',
          from_name: 'Private Person',
          email: 'guest@example.org',
          amount: '5.00',
          kofi_transaction_id: 'aaaaaaaa-1111-2222-3333-444444444444',
          ...change,
        }),
      }).toString(),
    );
  assert.equal(await kofi({}), 403); // Not connected yet.
  for (const [source, key] of Object.entries({ kofi: token, buymeacoffee: secret, payhip }))
    assert.deepEqual(await (await a.tool('key', { source, key })).json(), {
      saved: true,
      waits: true,
    });
  assert.equal(await kofi({ verification_token: 'b'.repeat(36) }), 403);
  // Ko-fi repeats a call until it gets 200.
  for (let i = 0; i < 2; i++) assert.equal(await kofi({}), 200);
  const member = {
    type: 'Subscription',
    is_subscription_payment: true,
    kofi_transaction_id: 'bbbbbbbb-1111-2222-3333-444444444444',
  };
  assert.equal(await kofi(member), 200);
  assert.equal(await kofi({ kofi_transaction_id: '00000000-1111-2222-3333-444444444444' }), 200);
  assert.equal(await post('kofi', 'data=nonsense'), 400);
  const coffee = (change: object, key = secret) => {
    const body = JSON.stringify({
      event_id: 7,
      type: 'donation.created',
      live_mode: true,
      created: +now / 1000,
      data: { supporter_name: 'Private Person' },
      ...change,
    });
    return post('buymeacoffee', body, {
      'x-signature-sha256': createHmac('sha256', key).update(body).digest('hex'),
    });
  };
  assert.equal(await coffee({}, 'another secret'), 403);
  assert.equal(await coffee({}), 200);
  assert.equal(await coffee({ event_id: 8, live_mode: false }), 200);
  assert.equal(await coffee({ event_id: 9, type: 'membership.updated' }), 200);
  assert.equal(await coffee({ event_id: 10, type: 'donation.refunded' }), 200);
  const signature = createHash('sha256').update(payhip).digest('hex');
  const sale = { id: 'ZG', type: 'paid', date: +now / 1000, items: [], email: 'guest@example.org' };
  assert.equal(await post('payhip', JSON.stringify({ ...sale, signature: 'f'.repeat(64) })), 403);
  assert.equal(await post('payhip', JSON.stringify(sale)), 403);
  assert.equal(await post('payhip', JSON.stringify({ ...sale, signature })), 200);
  const counts = users.db
    .prepare("SELECT source||'.'||metric AS name,count,tag FROM daily ORDER BY name")
    .all()
    .map((row) => [row.name, row.count, row.tag]);
  assert.deepEqual(counts, [
    ['buymeacoffee.orders', 1, 'events'],
    ['buymeacoffee.refunds', 1, 'events'],
    ['kofi.orders', 1, 'events'],
    ['kofi.renewals', 1, 'events'],
    ['payhip.orders', 1, 'events'],
  ]);
  const archive = JSON.stringify(await (await a.tool('export', {})).json());
  assert.doesNotMatch(archive, /Private Person|guest@example|payhip-api-key|11111111-2222/);
  await a.tool('forget-key', 'kofi');
  assert.equal(await kofi({ kofi_transaction_id: 'cccccccc-1111-2222-3333-444444444444' }), 403);
});

test('the weekly email carries one result, one suggestion and a link that can do little else', async (t) => {
  const { root, users, login, mails } = await fixture(t, async () => new Response(feed()));
  const app = new HostedService(root, users, origin);
  const a = await login(first),
    b = await login(second);
  for (const owner of [a, b])
    await owner.send('/account/setup', creator([{ platform: 'youtube', handle: channel }]));
  await new HostedJobs(root, users, origin, async () => new Response(feed())).tick(later(1));
  const monday = (weeks: number) => new Date(+now + weeks * 7 * 86400000);
  const id = String(users.db.prepare('SELECT id FROM owners WHERE email=?').get(first)!.id);
  const mail = async (language: string, at: Date) => {
    users.db
      .prepare(
        'INSERT INTO links(workspace,language) VALUES(?,?) ON CONFLICT(workspace) DO UPDATE SET language=excluded.language',
      )
      .run(id, language);
    users.db.prepare('UPDATE owners SET weekly=1,due=0 WHERE id=?').run(id);
    const before = mails.length;
    await new HostedJobs(root, users, origin, async () => new Response(feed())).tick(at);
    assert.equal(mails.length, before + 1);
    return mails.at(-1)!;
  };
  const english = await mail('en', later(2));
  assert.match(english, /Enquiries · not entered yet\n/);
  assert.match(
    english,
    /One thing to try: Follow up on your post of \d+ \w+ \(YouTube\)\. It got 4× your usual result\./,
  );
  assert.doesNotMatch(english, /Private title/);
  const path = english.match(/https:\/\/\S+(\/w\/[\w-]{22})\n/)![1]!;
  assert.equal(
    JSON.stringify(users.db.prepare('SELECT * FROM week_links').all()).includes(path.slice(3)),
    false,
  );
  const open = (
    where: string,
    form?: string,
    headers: Record<string, string> = {},
    at = later(60),
  ) =>
    app.respond(
      new Request(origin + where, {
        method: form === undefined ? 'GET' : 'POST',
        headers: {
          origin: 'null',
          'sec-fetch-site': 'same-origin',
          ...(form === undefined ? {} : { 'content-type': 'application/x-www-form-urlencoded' }),
          ...headers,
        },
        body: form,
      }),
      at,
    );
  const page = await (await open(path)).text();
  assert.match(page, /How many did you get that week/);
  assert.doesNotMatch(page, /Private title|first@|script/);
  assert.equal((await a.me()).review.weeks[0].outcomes, null); // Opening it saves nothing.
  // The page works only for itself, for whole numbers and for its own week.
  assert.equal((await open(path, 'count=3', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await open(path, 'count=3', { origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await open(path, '{}', { 'content-type': 'application/json' })).status, 415);
  for (const form of ['count=-1', 'count=1.5', 'count=99999999', 'week=2026-01-05', ''])
    assert.equal((await open(path, form)).status, 400);
  assert.equal((await open('/w/' + 'a'.repeat(22), 'count=3')).status, 404);
  assert.equal((await open(path + '?count=3')).status, 403);
  const saved = await open(path, 'count=3');
  assert.deepEqual(
    [saved.status, saved.headers.get('location'), saved.headers.has('set-cookie')],
    [303, path, false],
  );
  const { weeks } = (await a.me()).review;
  assert.deepEqual([weeks[0].outcomes, weeks[1].outcomes], [3, null]);
  assert.equal((await b.me()).review.weeks[0].outcomes, null);
  assert.match(await (await open(path)).text(), /Saved: <b>3<\/b>/);
  // Its suggestion can be answered once. A second tap is not an error.
  const key = page.match(/name="key" value="([^"]+)"/)![1]!;
  const answer = new URLSearchParams({ key, answer: 'done' }).toString();
  for (let i = 0; i < 2; i++) assert.equal((await open(path, answer)).status, 303);
  assert.equal((await a.me()).review.content.suggestion.done, true);
  assert.doesNotMatch(await (await open(path)).text(), /name="key"/);
  // Each language names the result and the suggestion, and the next email retires the old link.
  for (const [i, [language, text]] of [
    ['it', /Richieste · non ancora inserito \(settimana precedente: 3\)[^]*Una cosa da provare: /],
    ['de', /Anfragen · noch nicht eingetragen[^]*Eine Idee für diese Woche: /],
    ['fr', /Demandes · pas encore saisi[^]*Une chose à essayer : /],
    ['es', /Consultas · sin indicar todavía[^]*Una cosa para probar: /],
    ['pt', /Consultas · ainda não informado[^]*Uma coisa para testar: /],
  ].entries() as Iterable<[number, [string, RegExp]]>) {
    const at = monday(i + 1);
    const body = await mail(language, at);
    assert.match(body, text);
    assert.doesNotMatch(body, /undefined|NaN|Private title|Enquiries/);
    const next = body.match(/(\/w\/[\w-]{22})\n/)![1]!;
    const shown = await (await open(next, undefined, {}, at)).text();
    assert.match(shown, new RegExp('<html lang="' + language + '">'));
    assert.doesNotMatch(shown, /undefined/);
    assert.equal((await open(path, undefined, {}, at)).status, 404);
  }
  const last = mails.at(-1)!.match(/(\/w\/[\w-]{22})\n/)![1]!;
  assert.equal((await open(last, undefined, {}, monday(5))).status, 200);
  assert.equal((await open(last, undefined, {}, monday(7.1))).status, 404); // Expired.
  stopAll(users, id);
  assert.equal((await open(last, undefined, {}, monday(5))).status, 404);
});
test('a pilot notes the days people come back, only when the operator turns it on', async (t) => {
  const quiet = await fixture(t, async () => new Response(feed()));
  const plain = await quiet.login(first);
  await plain.send('/account/setup', creator());
  assert.equal((await plain.me()).pilot, false);
  assert.equal(quiet.users.db.prepare('SELECT count(*) AS n FROM visits').get()!.n, 0);

  const { root, users, login } = await fixture(t, async () => new Response(feed()), {
    pilot: true,
  });
  const app = new HostedService(root, users, origin);
  const a = await login(first),
    b = await login(second);
  for (const owner of [a, b]) await owner.send('/account/setup', creator());
  const at = (week: number, day = 0) => new Date(+now + (week * 7 + day) * 86400000);
  const { review, pilot } = await a.me();
  assert.equal(pilot, true);
  const ids = [first, second].map((email) =>
    String(users.db.prepare('SELECT id FROM owners WHERE email=?').get(email)!.id),
  );
  // The session lasts a day, so later weeks are recorded the way the service does it.
  for (const [week, way] of [
    [1, 'workspace'],
    [3, 'workspace'],
  ] as const)
    recordVisit(users, ids[0]!, way, at(week));
  const link = weekLink(users, ids[0]!, review.window.from, at(2));
  const open = (form?: string) =>
    app.respond(
      new Request(origin + link, {
        method: form ? 'POST' : 'GET',
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
        body: form,
      }),
      at(2),
    );
  await open(); // A mail scanner does this too.
  const only = async (when: Date) => pilotReport(root, users.db, when);
  assert.deepEqual((await only(at(2)))[0]!.weeks.length, 3);
  assert.equal((await only(at(2))).find((r) => ids[0]!.startsWith(r.id))!.weeks[2], null);
  await open('count=2');
  recordVisit(users, ids[1]!, 'workspace', at(4));
  const rows = await only(at(5));
  const row = (id: string) => rows.find((r) => id.startsWith(r.id))!;
  assert.deepEqual(row(ids[0]!).weeks, [
    'workspace',
    'workspace',
    'email',
    'workspace',
    null,
    null,
  ]);
  assert.deepEqual([row(ids[0]!).returned, row(ids[1]!).returned], [true, false]);
  assert.equal(row(ids[0]!).entered, 1);
  assert.equal((await only(at(3))).find((r) => ids[1]!.startsWith(r.id))!.returned, null);
  const text = formatPilot(rows);
  assert.match(text, /●●○●––  came back/);
  assert.match(text, /1 of 2 came back/);
  assert.doesNotMatch(text + JSON.stringify(rows), /example\.org|Ada Studio/);
  recordVisit(users, ids[1]!, 'workspace', at(30));
  assert.equal(
    users.db
      .prepare('SELECT count(*) AS n FROM visits WHERE day<?')
      .get(at(4).toISOString().slice(0, 10))!.n,
    0,
  );
});
test('every suggestion has a text without titles in each language', () => {
  for (const language of languages)
    for (const key of ['follow', 'pace', 'again', 'gap', 'topic', 'format', 'weekday', 'link', ''])
      for (const empty of [true, false]) {
        const text = adviceText(
          language,
          'orders',
          {
            key: key && key + ':secret',
            facts: key
              ? { place: 'LinkedIn', date: '2026-12-08', multiple: 3.4, count: 2 }
              : undefined,
          },
          empty,
        );
        assert.ok(text.length > 20);
        assert.doesNotMatch(text, /undefined|secret|Invalid|××/);
        if (language !== 'en' && key === 'follow') assert.match(text, /3[.,]4×/);
      }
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
  // Stripe keeps its own reference with an order. One that is already there is never replaced.
  const pay = { label: 'Pay', platform: 'linkedin', url: 'https://buy.stripe.com/abc' };
  const paid = await (await a.tool('content-link', pay)).json();
  assert.match(paid.url, /utm_campaign=pay&client_reference_id=pay$/);
  const paidAgain = await (await a.tool('content-link', { ...pay, url: paid.url })).json();
  assert.match(paidAgain.url, /client_reference_id=pay-2$/);
  assert.equal(
    (await a.tool('content-link', { ...pay, url: pay.url + '?client_reference_id=cart' })).status,
    400,
  );
  for (const tag of ['pay', 'pay-2']) await a.tool('content-unlink', tag);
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
  const early = await (await a.tool('content', { days: 90 })).json();
  // Nobody has asked the booking service yet, so this is not a zero.
  assert.deepEqual(
    early.results.links.map((l: { count: number | null }) => l.count),
    [null, null],
  );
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
      ['preis-wert-2', null], // Made today. Counts end yesterday.
    ],
  );
  assert.equal(report.results.through, 2);
  assert.deepEqual(report.counted, [
    {
      label: 'Cal.com',
      total: 4,
      names: true,
      setup: report.counted[0].setup,
      through: 2,
      without: 2,
      unknown: 0,
      active: true,
    },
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
  // People still have the deleted link. A new post must not inherit its bookings.
  const fresh = await (await a.tool('content-link', link)).json();
  assert.match(fresh.url, /utm_campaign=preis-wert-3$/);
  await pass(3000);
  assert.equal((await read(a)).results.through, 0);
});
test('a link shared before keeps its address, and its last weeks count soon', async (t) => {
  const names = ['Spring_26', 'Spring_26', 'spring_26', 'other'];
  let calls = 0;
  const fetcher: Fetcher = async () => {
    calls++;
    return Response.json({
      data: names.map((utm_campaign, i) => ({
        createdAt: date(3 + i),
        status: 'accepted',
        bookingFieldsResponses: { utm_campaign },
      })),
      pagination: { nextCursor: null },
    });
  };
  const { root, users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first);
  await a.send('/account/setup', { ...creator(), goal: 'bookings', accounts: [] });
  await a.tool('key', { source: 'calcom', key: 'cal_live_' + 'a'.repeat(24) });
  const pass = (minutes: number) =>
    new HostedJobs(root, users, origin, fetcher).tick(later(minutes));
  const read = async () => (await (await a.tool('content', { days: 90 })).json()).results.links;
  await pass(1);
  const before = calls;
  const url = 'https://cal.com/ada/call?month=1&utm_source=ig&utm_campaign=Spring_26';
  const keep = (address: string) =>
    a.tool('content-link-keep', { label: 'Spring', platform: 'instagram', url: address });
  assert.deepEqual(await (await keep(url)).json(), { url, name: 'Spring_26', soon: true });
  const [link] = await read();
  assert.deepEqual([link.url, link.kept, link.count], [url, true, null]);
  assert.doesNotMatch(link.test, /Spring_26/);
  await pass(3);
  assert.ok(calls > before);
  assert.equal((await read())[0].count, 2); // Another spelling is another name.
  // The same name again, no name, one we cannot match, and Stripe without its own reference.
  for (const address of [
    url,
    'https://cal.com/ada/call',
    'https://cal.com/ada?utm_campaign=spring%20sale',
    'https://cal.com/ada?utm_campaign=riscontro-test-0a1b2c3d',
    'https://buy.stripe.com/abc?utm_campaign=spring',
    'http://cal.com/ada?utm_campaign=spring',
  ])
    assert.equal((await keep(address)).status, 400, address);
  const stripe = 'https://buy.stripe.com/abc?utm_campaign=x&client_reference_id=shop-1';
  assert.equal((await (await keep(stripe)).json()).name, 'shop-1');
  const form = 'https://ada.typeform.com/to/abc#utm_campaign=form_1&team=x';
  assert.equal((await (await keep(form)).json()).url, form);
  // Its first days were never counted, so no comparison is offered or accepted.
  await a.tool('content-advice', { key: 'link:Spring_26', answer: 'done' });
  assert.equal((await (await a.tool('content', { days: 90 })).json()).next, undefined);
  const next = { label: 'Next', platform: 'instagram', after: 'Spring_26' };
  assert.equal((await a.tool('content-link', next)).status, 400);
  // A new link to the same address starts clean.
  const fresh = await a.tool('content-link', { label: 'New', platform: 'instagram', url });
  assert.match((await fresh.json()).url, /month=1&utm_source=instagram&.*utm_campaign=new$/);
  for (const tag of ['Spring_26', 'shop-1', 'form_1']) await a.tool('content-unlink', tag);
  assert.equal(users.db.prepare('SELECT count(*) AS n FROM content_link_kept').get()!.n, 0);
});
test('a test shows whether an address keeps the name, and is never counted', async (t) => {
  const booking = (days: number, tag?: string) => ({
    createdAt: new Date(+now - 86400000 * days).toISOString(),
    status: 'accepted',
    bookingFieldsResponses: { email: 'guest@example.org', ...(tag ? { utm_campaign: tag } : {}) },
  });
  let bookings: object[] = [],
    down = false;
  const fetcher: Fetcher = async () =>
    down
      ? new Response(null, { status: 503 })
      : Response.json({ data: bookings, pagination: { nextCursor: null } });
  const { root, users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first),
    b = await login(second);
  for (const owner of [a, b])
    await owner.send('/account/setup', { ...creator(), goal: 'bookings', accounts: [] });
  const make = async (label: string, url = 'cal.com/ada/call') =>
    a.tool('content-link', { label, platform: 'linkedin', url });
  for (const label of ['One', 'Two']) await make(label);
  await make('Elsewhere', 'cal.com/ada/other');
  const links = async () => {
    const { results, counted } = await (await a.tool('content', { days: 90 })).json();
    const by = Object.fromEntries(results.links.map((l: { tag: string }) => [l.tag, l]));
    return { by, total: counted[0]?.total };
  };
  const look = async (owner = a, tag = 'one') => {
    const response = await owner.tool('content-link-test', tag);
    return response.json();
  };
  assert.match((await look()).error, /Connect the service/);
  await a.tool('key', { source: 'calcom', key: 'cal_live_' + 'a'.repeat(24) });
  const { one, two, elsewhere } = (await links()).by;
  const name = new URL(one.test).searchParams.get('utm_campaign')!;
  assert.match(name, /^riscontro-test-[a-f0-9]{8}$/);
  assert.equal(one.test, two.test);
  assert.notEqual(one.test, elsewhere.test);
  assert.match((await look(b)).error, /was deleted/); // Another workspace has no such link.
  // A form that drops the name: the booking arrives, the test does not.
  bookings = [booking(0)];
  assert.deepEqual(
    (await look()).looked.map((l: { arrived: number }) => l.arrived),
    [1],
  );
  assert.equal((await links()).by.one.tested, null);
  down = true;
  assert.deepEqual(
    (await look()).looked.map((l: { arrived: null }) => l.arrived),
    [null],
  );
  down = false;
  bookings = [booking(0, name), booking(3, 'one')];
  assert.equal((await look()).found, 'Cal.com');
  let seen = await links();
  assert.ok(seen.by.one.tested && seen.by.two.tested);
  assert.equal(seen.by.elsewhere.tested, null);
  // The owner forgets to cancel it. The daily update still leaves it out.
  bookings = [booking(2, name), booking(3, 'one')];
  await new HostedJobs(root, users, origin, fetcher).tick(later(1));
  seen = await links();
  assert.equal(seen.total, 1);
  assert.equal(seen.by.one.count, 1);
  // A post cannot take a test's name, and the last link takes its test along.
  assert.match((await (await make(name)).json()).url, new RegExp(name + '-2$'));
  for (const tag of ['one', 'two', name + '-2']) await a.tool('content-unlink', tag);
  assert.equal(users.db.prepare('SELECT count(*) AS n FROM content_link_tests').get()!.n, 0);
});
test('a file credits links on days that no service covers, and only in its own workspace', async (t) => {
  const ago = (days: number) => date(days).slice(0, 10);
  const monday = ((now.getUTCDay() + 6) % 7) + 7 * 6; // Six full weeks ago.
  const fetcher: Fetcher = async () =>
    Response.json({
      data: [
        { createdAt: date(3), status: 'accepted', bookingFieldsResponses: { utm_campaign: 'one' } },
      ],
      pagination: { nextCursor: null },
    });
  const { root, users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first),
    b = await login(second);
  for (const owner of [a, b])
    await owner.send('/account/setup', { ...creator(), goal: 'bookings', accounts: [] });
  await a.tool('content-link', { label: 'One', platform: 'linkedin', url: 'cal.com/ada/call' });
  users.db.prepare('UPDATE content_links SET created=?').run(ago(60));
  assert.deepEqual(await (await a.tool('content-names', undefined)).json(), {
    names: ['one'],
    services: [],
  });
  const read = async (owner = a) => {
    const { results, counted } = await (await owner.tool('content', { days: 90 })).json();
    return {
      link: results.links[0]?.count,
      files: counted
        .filter((entry: { label: string }) => entry.label === 'Imported files')
        .map((entry: Record<string, number>) => [entry.total, entry.through, entry.without]),
    };
  };
  assert.deepEqual(await read(), { link: null, files: [] });
  const week = (back: number, through: object, total = 3) => ({
    from: ago(back),
    days: [{ day: ago(back - 1), total, through }],
  });
  const file = {
    weeks: [week(monday - 35, { one: 1 }), week(monday, { one: 2, 'someone-else': 1 })],
    tests: {},
  };
  assert.equal((await a.tool('content-names-save', file)).status, 200);
  assert.equal((await a.tool('content-names-save', file)).status, 200); // Again changes nothing.
  assert.deepEqual(await read(), { link: 3, files: [[6, 3, 3]] });
  assert.deepEqual(await read(b), { link: undefined, files: [] });
  for (const weeks of [
    [week(monday - 1, {})], // Not a Monday.
    [week(monday - 42, {})], // This week is not over.
    [week(monday, { one: 4 })], // More links than sales.
    [week(monday, {}), week(monday, {})],
  ])
    assert.equal((await a.tool('content-names-save', { weeks, tests: {} })).status, 400);
  // The service reads the last 28 days. The file keeps the week before them.
  await a.tool('key', { source: 'calcom', key: 'cal_live_' + 'a'.repeat(24) });
  await new HostedJobs(root, users, origin, fetcher).tick(later(1));
  assert.deepEqual(await read(), { link: 3, files: [[3, 2, 1]] });
  assert.deepEqual((await (await a.tool('content-names', undefined)).json()).services, ['Cal.com']);
  await a.tool('content-unlink', 'one');
  assert.deepEqual(await read(), { link: undefined, files: [[3, 0, 3]] });
});
test('each post shows what came through the link in its text, or in the post the owner chose', async (t) => {
  let carrying: Record<number, string> = { 0: 'price', 1: 'price' };
  const fetcher: Fetcher = async (input) => {
    if (!String(input).includes('youtube'))
      return Response.json({
        data: ['price', 'price', 'talk'].map((utm_campaign) => ({
          createdAt: date(3),
          status: 'accepted',
          bookingFieldsResponses: { utm_campaign },
        })),
        pagination: { nextCursor: null },
      });
    let i = 0;
    return new Response(
      feed().replaceAll('</entry>', () => {
        const name = carrying[i++];
        return (
          (name ? `<media:description>x?utm_campaign=${name}</media:description>` : '') + '</entry>'
        );
      }),
    );
  };
  const { root, users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first),
    b = await login(second);
  for (const owner of [a, b])
    await owner.send('/account/setup', {
      ...creator([{ platform: 'youtube', handle: channel }]),
      goal: 'bookings',
    });
  for (const [label, platform] of [
    ['Price', 'youtube'],
    ['Talk', 'linkedin'],
  ])
    await a.tool('content-link', { label, platform, url: 'cal.com/ada/call' });
  users.db.prepare('UPDATE content_links SET created=?').run(date(20).slice(0, 10));
  await a.tool('key', { source: 'calcom', key: 'cal_live_' + 'a'.repeat(24) });
  const check = async (minutes: number) => {
    await new HostedJobs(root, users, origin, fetcher).tick(later(minutes));
    const report = await (await a.tool('content', { days: 90 })).json();
    return {
      report,
      led: Object.fromEntries(
        report.posts.flatMap((p: { title: string; led?: object }) =>
          p.led ? [[p.title, p.led]] : [],
        ),
      ),
    };
  };
  await a.tool('content-check', { platform: 'youtube', handle: channel });
  const shared = { count: 2, shared: true };
  assert.deepEqual((await check(1)).led, { 'Private title 0': shared, 'Private title 1': shared });
  carrying = { 2: 'price' }; // The link moved to another video.
  const { report, led } = await check(1500);
  assert.deepEqual(led, { 'Private title 2': { count: 2, shared: false } });
  const { id } = report.posts.find((p: { title: string }) => p.title === 'Private title 0');
  // Home shows the same number beside its strongest post.
  assert.deepEqual((await a.me()).review.content.best[0].led, led['Private title 2']);
  // LinkedIn shares no text, so the owner says which post it was.
  const choose = (owner: typeof a, tag: string, post: string | null) =>
    owner.tool('content-link-post', { tag, post });
  assert.equal((await choose(b, 'talk', id)).status, 400);
  assert.equal((await choose(a, 'talk', 'f'.repeat(32))).status, 400);
  assert.equal((await choose(a, 'talk', id)).status, 200);
  assert.deepEqual((await check(3000)).led['Private title 0'], { count: 1, shared: false });
  assert.equal((await choose(a, 'talk', null)).status, 200);
  assert.equal((await check(3001)).led['Private title 0'], undefined);
  await choose(a, 'talk', id);
  await a.tool('content-remove', id);
  await a.tool('content-unlink', 'price');
  assert.equal(users.db.prepare('SELECT count(*) AS n FROM content_link_posts').get()!.n, 0);
});
test('after Done, the next link is compared over the same number of days', async (t) => {
  const booking = (days: number, tag: string) => ({
    createdAt: new Date(+now - 86400000 * days).toISOString(),
    status: 'accepted',
    bookingFieldsResponses: { utm_campaign: tag },
  });
  const bookings = [
    ...[18, 18, 5].map((days) => booking(days, 'one')), // The last one is after nine days.
    booking(8, 'two'),
  ];
  const fetcher: Fetcher = async () =>
    Response.json({ data: bookings, pagination: { nextCursor: null } });
  const { root, users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first),
    b = await login(second);
  for (const owner of [a, b])
    await owner.send('/account/setup', { ...creator(), goal: 'bookings', accounts: [] });
  const make = async (label: string, days: number, where: object) => {
    const answer = await a.tool('content-link', { label, platform: 'linkedin', ...where });
    // Links are made today. Move them back to see what a few weeks bring.
    const day = new Date(+now - 86400000 * days).toISOString().slice(0, 10);
    users.db.prepare('UPDATE content_links SET created=? WHERE label=?').run(day, label);
    return answer;
  };
  await make('One', 20, { url: 'cal.com/ada/call?month=1' });
  await make('Old', 40, { url: 'cal.com/ada/old' });
  assert.match(
    (await (await make('Two', 9, { after: 'one' })).json()).url,
    /^https:\/\/cal\.com\/ada\/call\?month=1&.*utm_campaign=two$/,
  );
  await make('Newer', 9, { after: 'old' });
  const refused = { label: 'X', platform: 'linkedin', after: 'one' };
  assert.equal((await b.tool('content-link', refused)).status, 400); // Not this workspace's link.
  await a.tool('key', { source: 'calcom', key: 'cal_live_' + 'a'.repeat(24) });
  await new HostedJobs(root, users, origin, fetcher).tick(later(1));
  const read = async () => (await a.tool('content', { days: 90 })).json();
  const compared = (report: { followUps: { tag: string; compared: object | null }[] }) =>
    Object.fromEntries(report.followUps.map((f) => [f.tag, f.compared]));
  let report = await read();
  assert.deepEqual(compared(report), {
    two: { days: 9, first: 2, next: 1 },
    newer: null, // The first days of “Old” were before the service was read.
  });
  assert.equal(report.next, undefined);
  assert.equal(report.suggestion.key, 'link:one');
  await a.tool('content-advice', { key: 'link:one', answer: 'done' });
  report = await read();
  assert.deepEqual(report.next, { after: 'one', label: 'One', platform: 'linkedin' });
  assert.deepEqual((await a.me()).review.content.next, report.next);
  await make('Three', 0, { after: 'one' });
  report = await read();
  assert.equal(report.next, undefined);
  assert.equal(report.followUp.tag, 'three');
  assert.equal(report.followUp.compared, null); // Not a week old.
  await a.tool('content-unlink', 'one');
  assert.deepEqual(Object.keys(compared(await read())), ['newer']);
});
test('bookings whose link could not be read are unknown, also after disconnecting', async (t) => {
  let guests = 101;
  const fetcher: Fetcher = async (input) => {
    const { pathname } = new URL(String(input));
    if (pathname === '/users/me')
      return Response.json({ resource: { uri: 'https://api.calendly.com/users/AB12' } });
    if (pathname.endsWith('/invitees'))
      return Response.json({ collection: [{ tracking: { utm_campaign: 'price' } }] });
    return Response.json({
      collection: Array.from({ length: guests }, (_, i) => ({
        uri: 'https://api.calendly.com/scheduled_events/' + i,
        created_at: new Date(+now - 86400000 * 3).toISOString(),
      })),
      pagination: { next_page_token: null },
    });
  };
  const { root, users, login } = await fixture(t, fetcher, { vaultKey: 'v'.repeat(40) });
  const a = await login(first);
  await a.send('/account/setup', { ...creator(), goal: 'bookings', accounts: [] });
  await a.tool('content-link', { label: 'Price', platform: 'linkedin', url: 'calendly.com/ada' });
  await a.tool('key', { source: 'calendly', key: 'a'.repeat(60) });
  const read = async (minutes: number) => {
    await new HostedJobs(root, users, origin, fetcher).tick(later(minutes));
    const { results, counted } = await (await a.tool('content', { days: 90 })).json();
    const { total, through, without, unknown } = counted[0];
    return [results.links[0].count, total, through, without, unknown];
  };
  assert.deepEqual(await read(1), [null, 101, 0, 0, 101]);
  guests = 2;
  assert.deepEqual(await read(1500), [2, 2, 2, 0, 0]);
  await a.tool('forget-key', 'calendly');
  assert.deepEqual(await read(3000), [2, 2, 2, 0, 0]);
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
