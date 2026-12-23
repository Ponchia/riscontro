import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { localMail, startHosted } from '../src/hosted.js';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accounts, Accounts, type Grant, type Owner } from '../src/hosted/accounts.js';
import { availableSources, chooseSource, supplement } from '../src/hosted/sources.js';
import { readInvitations } from '../src/hosted/setup.js';
import { HostedJobs } from '../src/hosted/jobs.js';
import { HostedService } from '../src/hosted/service.js';
import { summary } from '../src/hosted/week.js';
import { suggestions } from '../src/hosted/actions.js';
import { saveCheckin, lookBack } from '../src/hosted/history.js';
import { days, defaultRange, addDays } from '../src/time.js';
import { now, publish } from './helpers.js';
import { entry } from '../src/collectors/context.js';
import { openInstallation } from '../src/installation.js';
import { removeAccount, replayRemovals } from '../src/hosted/removal.js';
import { createHmac } from 'node:crypto';
import type { Services } from '../src/hosted/settings.js';
import type { Fetcher } from '../src/http.js';
import { channels, gaReport, responseQueue, packageStats } from '../src/hosted/providers.js';
import { pageFindings, perspective, snapshot } from '../src/hosted/signals.js';

const origin = 'https://workspace.example',
  first = 'first@example.org',
  second = 'second@example.org';
const grant = {
  host: 'practice.example',
  accountId: 'a'.repeat(32),
  siteTag: 'b'.repeat(32),
  token: 'synthetic-fixture',
};
const later = (minutes: number) => new Date(now.getTime() + minutes * 60000);
async function fixture(
  t: TestContext,
  cloudflare?: Grant,
  services: Services = {},
  fetcher?: Fetcher,
) {
  const root = await mkdtemp(join(tmpdir(), 'hosted-test-'));
  const db = await accounts(root);
  t.after(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  const mails: { to: string; subject: string; text: string }[] = [];
  const invites = readInvitations([{ email: first, cloudflare }, { email: second }]);
  const users = new Accounts(db, invites, async (to, subject, text) => {
    mails.push({ to, subject, text });
  });
  Object.assign(users.services, services);
  const app = new HostedService(root, users, origin, fetcher);
  const call = (path: string, data?: unknown, cookie = '', csrf = '', at = now, from = origin) =>
    app.respond(
      new Request(origin + path, {
        method: data ? 'POST' : 'GET',
        headers: {
          origin: from,
          cookie,
          'content-type': 'application/json',
          'x-riscontro-session': csrf,
        },
        body: data ? JSON.stringify(data) : undefined,
      }),
      at,
    );
  const login = async (email: string, at = now) => {
    await call('/account/code', { email }, '', '', at);
    const code = mails.at(-1)!.text.split('\n')[2]!;
    const res = await call('/account/verify', { email, code }, '', '', at);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('set-cookie')!, /HttpOnly; Secure; SameSite=Strict/);
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
    const profile = await (await call('/account/me', undefined, cookie, '', at)).json();
    const request = (path: string, data?: unknown, when = at) =>
      call(path, data, cookie, profile.csrf, when);
    const save = async (path: string, data: unknown) =>
      assert.equal((await request('/account/' + path, data)).status, 200);
    const me = async () => (await request('/account/me')).json();
    return { request, save, me, cookie, code, csrf: profile.csrf };
  };
  return { root, users, invites, call, login, mails, app };
}
const site44 = { kind: 'website', host: grant.host, goal: 'enquiries', automatic: false };
test('workspace principals can switch and pair a project, guests see only a revocable summary, stale tabs cannot write', async (t) => {
  const { login, call } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  await a.save('setup', site44);
  const original = (await a.me()).portal.id;
  const op = (action: string, value: unknown) => a.save('tools', { action, value });
  await op('share', second);
  const shared = async () => (await b.request('/account/tools', { action: 'shared' })).json();
  const view = await shared();
  assert.equal(view.reports[0].name, grant.host);
  assert.equal(view.reports[0].lines.length, 3);
  assert.doesNotMatch(JSON.stringify(view), /workspaceId|csrf|@example|cookie/i);
  assert.ok(
    (await b.request('/account/tools', { action: 'switch', value: original })).status >= 400,
  );
  await op('unshare', second);
  assert.deepEqual((await shared()).reports, []);
  await op('create', {
    kind: 'project',
    name: 'Sample',
    github: 'org/project',
    npm: 'sample',
    pypi: '',
  });
  const other = await a.me();
  assert.equal(other.kind, 'project');
  assert.notEqual(other.portal.id, original);
  assert.equal(other.email, first);
  assert.equal(
    (await a.request('/account/tools', { action: 'switch', value: original })).status,
    403,
  );
  assert.equal(
    (await call('/account/tools', { action: 'pair', value: original }, a.cookie, other.csrf))
      .status,
    200,
  );
  assert.equal((await a.me()).portal.pair.label, grant.host);
  assert.equal(
    (await call('/account/tools', { action: 'switch', value: original }, a.cookie, other.csrf))
      .status,
    200,
  );
  assert.equal((await a.me()).portal.spaces.length, 2);
});
test('reviewed daily readings retain zeros, reject stale previews and only promote a complete week', async (t) => {
  const { login } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  for (const u of [a, b]) await u.save('setup', site44);
  const window = (await a.me()).review.window;
  const rows = days(window).map((day, i) => ({
    source: 'forms',
    metric: 'enquiries',
    day,
    count: i,
  }));
  const tool = (action: string, value: unknown) => a.request('/account/tools', { action, value });
  const preview = await (await tool('import', { rows })).json();
  assert.equal(preview.changes.length, 7);
  assert.equal((await a.me()).portal.signals.length, 0);
  assert.equal(
    (
      await b.request('/account/tools', {
        action: 'import',
        value: { rows, confirm: preview.fingerprint },
      })
    ).status,
    409,
  );
  assert.equal((await tool('import', { rows, confirm: preview.fingerprint })).status, 200);
  assert.equal((await tool('import', { rows, confirm: preview.fingerprint })).status, 409);
  assert.equal((await a.me()).portal.signals[0].recent, 21);
  const input = { source: 'forms', metric: 'enquiries', from: window.from };
  const ready = await (await tool('week', input)).json();
  assert.equal((await tool('week', { ...input, confirm: ready.fingerprint })).status, 200);
  assert.equal((await a.me()).review.weeks[0].outcomes, 21);
  assert.equal((await tool('import', { rows: [{ ...rows[0], name: 'private' }] })).status, 400);
  const closed = {
    language: 'it',
    reviewWeeks: 8,
    threshold: 5,
    quiet: 9,
    notify: true,
    closed: [window.from],
  };
  await a.save('tools', { action: 'options', value: closed });
  assert.equal((await a.me()).review.choices.length, 0);
  const report = await (await tool('export', {})).json();
  assert.equal(report.entries.length, 7);
  assert.doesNotMatch(JSON.stringify(report), /refreshToken|ingestKey|csrf/);
  const weeks = Array.from({ length: 16 }, (_, i) => ({
    from: addDays(window.from, -7 * i),
    outcomes: i % 3 === 0 ? 1 : 0,
    visits: 2,
  }));
  assert.equal(perspective(weeks, { ...closed, closed: [], stop: false }).status, 'quiet');
});
test('signed totals, booking moves and sponsorship deliveries deduplicate and never persist raw customer fields', async (t) => {
  const { app, login, invites } = await fixture(t);
  const key = 'x'.repeat(40);
  invites.set(first, { tools: { ingestKey: key, calKey: key, sponsorKey: key } });
  const a = await login(first);
  await a.save('setup', site44);
  const id = (await a.me()).portal.id,
    stamp = String(+now / 1000);
  const send = (path: string, data: unknown, headers: Record<string, string>) =>
    app.respond(
      new Request(origin + '/hooks/' + path, {
        method: 'POST',
        body: JSON.stringify(data),
        headers,
      }),
      now,
    );
  const mac = (s: string) => createHmac('sha256', key).update(s).digest('hex');
  const row = { rows: [{ source: 'forms', metric: 'phone_taps', day: '2026-10-10', count: 0 }] };
  const headers = {
    'x-riscontro-workspace': id,
    'x-riscontro-time': stamp,
    'x-riscontro-signature': mac(stamp + '.' + id + '.' + JSON.stringify(row)),
  };
  assert.equal((await send('totals', row, headers)).status, 200);
  assert.equal((await send('totals', { rows: [] }, headers)).status, 403);
  for (const event of ['BOOKING_CREATED', 'BOOKING_RESCHEDULED', 'BOOKING_CANCELLED']) {
    const item = {
      triggerEvent: event,
      createdAt: now.toISOString(),
      payload: { uid: 'example', startTime: '2026-10-17T14:00:00Z', customer: 'sensitive fixture' },
    };
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await send('cal/' + id, item, { 'x-cal-signature-256': mac(JSON.stringify(item)) }))
          .status,
        204,
      );
  }
  const sponsor = { action: 'created', sponsorship: { node_id: 'fixture-user-id' } };
  for (let i = 0; i < 2; i++)
    assert.equal(
      (
        await send('sponsors/' + id, sponsor, {
          'x-github-event': 'sponsorship',
          'x-hub-signature-256': 'sha256=' + mac(JSON.stringify(sponsor)),
        })
      ).status,
      204,
    );
  const results = await (await a.request('/account/tools', { action: 'export' })).json();
  assert.equal(results.entries.length, 8);
  assert.equal(results.entries.filter((r: { day: string }) => r.day === '2026-10-17').length, 3);
  assert.equal(results.entries.filter((r: { count: number }) => r.count === 1).length, 7);
  assert.doesNotMatch(JSON.stringify(results), /sensitive fixture|fixture-user-id/);
  await a.save('tools', { action: 'stop' });
  assert.equal((await send('totals', row, headers)).status, 403);
});
test('Google consent binds a session, single-use state, scope and exact property before enabling a protected grant', async (t) => {
  let property = 'https://wrong.example/',
    revoked = false;
  const fetcher: Fetcher = async (input) => {
    const u = String(input);
    if (u.endsWith('/token'))
      return Response.json({
        scope: 'https://www.googleapis.com/auth/webmasters.readonly',
        access_token: 'synthetic-access',
        refresh_token: 'synthetic-refresh',
      });
    if (u.endsWith('/revoke')) {
      revoked = true;
      return new Response('');
    }
    return Response.json({ siteEntry: [{ siteUrl: property, permissionLevel: 'siteOwner' }] });
  };
  const { login, users } = await fixture(
    t,
    undefined,
    { google: { clientId: 'example', clientSecret: 'fixture', vaultKey: 'f'.repeat(40) } },
    fetcher,
  );
  const a = await login(first);
  await a.save('setup', site44);
  const start = async () =>
    new URL((await (await a.request('/account/tools', { action: 'google' })).json()).url)
      .searchParams;
  const finish = (state: string | null) =>
    a.request('/account/tools', { action: 'consent', value: { state, code: 'synthetic' } });
  const params = await start();
  assert.equal(params.get('code_challenge_method'), 'S256');
  assert.equal((await finish('wrong')).status, 400);
  assert.equal((await finish(params.get('state'))).status, 400);
  property = 'https://' + grant.host + '/';
  assert.equal((await finish(params.get('state'))).status, 400);
  const state = (await start()).get('state');
  assert.equal((await finish(state)).status, 200);
  assert.equal((await finish(state)).status, 400);
  assert.equal((await a.me()).discovery[0].enabled, false);
  await a.save('discovery', { source: 'search', enabled: true });
  assert.doesNotMatch(
    JSON.stringify([await a.me(), users.db.prepare('SELECT * FROM authorizations').all()]),
    /synthetic-refresh|synthetic-access/,
  );
  await a.save('tools', { action: 'revoke' });
  assert.equal(revoked, true);
  assert.equal((await a.me()).portal.personalGoogle, false);
});
test('signups are bounded, address changes need both mailboxes and a deletion request revokes all access', async (t) => {
  const { login, users, call, mails } = await fixture(t, undefined, { signupLimit: 1 });
  const a = await login('new@example.org');
  await a.save('setup', site44);
  await users.request('extra@example.org', +now);
  assert.equal(mails.length, 1);
  const action = { action: 'address', email: 'next@example.org' };
  await a.save('tools', { action: 'identity', value: action });
  const [code, proof] = mails.slice(-2).map((m) => m.text.split('\n')[2]!);
  assert.equal(
    (await a.request('/account/tools', { action: 'identity', value: { ...action, code } })).status,
    400,
  );
  await a.save('tools', { action: 'identity', value: { ...action, code, proof } });
  assert.equal((await a.me()).signedIn, false);
  const b = await login(action.email, later(1));
  assert.equal((await b.me()).host, grant.host);
  await b.save('tools', { action: 'identity', value: { action: 'delete' } });
  const confirm = mails.at(-1)!.text.split('\n')[2];
  await b.save('tools', { action: 'identity', value: { action: 'delete', code: confirm } });
  assert.equal((await b.me()).signedIn, false);
  const before = mails.length;
  await call('/account/code', { email: action.email }, '', '', later(4));
  assert.equal(mails.length, before);
});

test('provider reports keep scopes and coverage distinct and discard unrelated fields', async () => {
  const job = async (id: string, data: unknown) =>
    channels(
      id,
      {
        stripe: 'synthetic',
        linkedin: { token: 'test', version: '202609', organization: '12' },
        mailchimp: { campaign: 'autumn', region: 'us1', key: 'test' },
        youtube: { key: 'test', term: 'project' },
      },
      now,
      async (_url, init) => {
        assert.equal(init?.redirect, 'manual');
        return Response.json(data);
      },
    );
  const entry = {
    reporting_category: 'charge',
    created: +now / 1000 - 86400,
    currency: 'chf',
    amount: 100,
    fee: 2,
  };
  const paid = await job('stripe', {
    data: [
      entry,
      { ...entry, currency: 'eur' },
      { ...entry, reporting_category: 'refund', amount: -20 },
    ],
    has_more: false,
  });
  assert.equal(paid.rows?.length, 5);
  assert.equal(paid.rows?.find((x) => x.metric === 'refunds')?.count, 20);
  await assert.rejects(job('stripe', { data: [entry], has_more: true }));
  assert.equal(
    (
      await job('mailchimp', {
        id: 'autumn',
        send_time: now.toISOString(),
        clicks: { clicks_total: 3 },
        emails_sent: 40,
        unsubscribed: 0,
      })
    ).rows?.[1]?.count,
    3,
  );
  assert.equal(
    (
      await job('youtube', {
        items: [{ id: { videoId: 'abcd1234567' }, snippet: { title: 'Example' } }],
      })
    ).snapshot.items.length,
    1,
  );
  const mention = {
    action: 'SHARE_MENTION',
    organizationalEntity: 'urn:li:organization:12',
    generatedActivity: 'urn:li:share:912',
    sourcePost: 'urn:li:activity:12345',
  };
  assert.equal((await job('linkedin', { elements: [mention, mention] })).snapshot.items.length, 1);
  const deps = await packageStats('example', 'NPM', '1.2.3', now, async () =>
    Response.json({ directDependentCount: 6, indirectDependentCount: 4 }),
  );
  assert.deepEqual(
    deps.items.map((i) => i.detail),
    ['6', '4'],
  );
  const q = await responseQueue('org/test', now, async (url) => {
    if (String(url).includes('comments'))
      return Response.json([
        { user: { type: 'Bot' }, author_association: 'MEMBER' },
        { user: { type: 'User', login: 'opener' }, author_association: 'OWNER' },
      ]);
    if (String(url).includes('/reviews'))
      return Response.json([
        {
          user: { type: 'User', login: 'maintainer' },
          author_association: 'MEMBER',
          submitted_at: '2026-10-12T12:00Z',
        },
      ]);
    return Response.json(
      [1, 2].map((n) => ({
        number: n,
        comments: 2,
        user: { type: 'User', login: 'opener' },
        created_at: '2026-10-10T12:00Z',
        ...(n === 2 ? { pull_request: {} } : {}),
      })),
    );
  });
  assert.equal(q.items[0]?.days, 4);
  assert.match(q.items[1]!.detail, /48 h/);
  const window = { from: '2026-10-01', to: '2026-10-03' };
  const { rows } = await gaReport({ property: '1', ...google }, window, async (url) =>
    String(url).endsWith('/token')
      ? Response.json({ access_token: 'example' })
      : Response.json({
          rowCount: 1,
          metadata: {},
          rows: [
            {
              dimensionValues: [{ value: '20261002' }],
              metricValues: [{ value: '40' }, { value: '2' }],
            },
          ],
          metricHeaders: [{ name: 'sessions' }, { name: 'keyEvents' }],
          dimensionHeaders: [{ name: 'date' }],
        }),
  );
  assert.equal(rows[1]!.count, 2);
  const empty = await gaReport({ property: '1', ...google }, window, async (url) =>
    String(url).endsWith('/token')
      ? Response.json({ access_token: 'example' })
      : Response.json({
          metadata: { timeZone: 'Europe/Zurich' },
          metricHeaders: [{ name: 'sessions' }, { name: 'keyEvents' }],
          dimensionHeaders: [{ name: 'date' }],
        }),
  );
  assert.deepEqual(empty, { rows: [], timeZone: 'Europe/Zurich' });
  const dates = days({ from: '2026-09-28', to: '2026-10-11' });
  const pages = pageFindings(
    dates.flatMap((date, i) =>
      ['/a', '/b'].flatMap((path) =>
        i === 0 && path === '/b' ? [] : [{ path, date, clicks: i < 7 ? 5 : 1, impressions: 100 }],
      ),
    ),
    '2026-10-05',
  );
  assert.deepEqual(
    pages.map((p) => p.loss),
    [28, 0],
  );
});
test('subscription delivery verifies the signature and checks current plan state on retries', async (t) => {
  const key = 's'.repeat(40);
  let active = true,
    id = '';
  const { login, app } = await fixture(
    t,
    undefined,
    { billing: { apiKey: 'fixture', price: 'price_abc', webhookSecret: key } },
    async (input) => {
      if (String(input).endsWith('sessions'))
        return Response.json({ url: 'https://checkout.stripe.com/example' });
      return Response.json({
        customer: 'cus_1',
        id: 'sub_test',
        metadata: { workspace: id },
        status: active ? 'active' : 'past_due',
        items: { data: [{ price: { id: 'price_abc' } }] },
      });
    },
  );
  const a = await login(first);
  await a.save('setup', site44);
  id = (await a.me()).portal.id;
  assert.equal((await a.me()).portal.max, 2);
  await a.save('tools', { action: 'billing' });
  const body = JSON.stringify({
    type: 'customer.subscription.updated',
    data: { object: { id: 'sub_test', customer: 'cus_1', metadata: { workspace: id } } },
  });
  const stamp = String(+now / 1000);
  const mac = createHmac('sha256', key)
    .update(stamp + '.' + body)
    .digest('hex');
  const hook = (sig: string) =>
    app.respond(
      new Request(origin + '/hooks/billing', {
        method: 'POST',
        headers: { 'stripe-signature': 't=' + stamp + ',v1=' + sig },
        body,
      }),
      now,
    );
  assert.equal((await hook('wrong')).status, 403);
  assert.equal((await hook(mac)).status, 204);
  assert.equal((await a.me()).portal.max, 10);
  active = false;
  assert.equal((await hook(mac)).status, 204);
  assert.equal((await a.me()).portal.max, 2);
});
test('daily mapping fills blanks only, automatic page advice follows the same URL after two weeks', async (t) => {
  const { users, invites, root, login } = await fixture(t);
  invites.set(first, { search: google });
  const a = await login(first);
  await a.save('setup', site44);
  const tool = (action: string, value: unknown) => a.request('/account/tools', { action, value });
  const { window, baseline } = (await a.me()).review;
  const rows = days(window).map((d) => ({
    source: 'forms',
    metric: 'enquiries',
    count: 2,
    day: d,
  }));
  const save = async () => {
    const plan = await (await tool('import', { rows })).json();
    assert.equal((await tool('import', { rows, confirm: plan.fingerprint })).status, 200);
  };
  await save();
  await a.save('tools', {
    action: 'map',
    value: { source: 'forms', metric: 'enquiries', tag: '', starts: window.from },
  });
  await a.save('discovery', { source: 'search', enabled: true });
  await a.save('tools', { action: 'connect', value: { source: 'pages', enabled: true } });
  let clicked = 0;
  const jobs = new HostedJobs(root, users, origin, async (input, init) => {
    if (String(input).endsWith('/token')) return Response.json({ access_token: 'example' });
    const q = JSON.parse(String(init?.body));
    if (q.aggregationType === 'byProperty')
      return Response.json({ responseAggregationType: 'byProperty', rows: [] });
    clicked++;
    return Response.json({
      responseAggregationType: 'byPage',
      rows: days({ from: q.startDate, to: q.endDate }).map((d) => ({
        keys: [d, 'https://' + grant.host + '/service'],
        clicks: d < window.from ? 10 : d <= window.to ? 4 : 7,
        impressions: 100,
      })),
    });
  });
  await jobs.tick(now);
  assert.equal(clicked, 1);
  const firstReport = (await a.me()).review;
  assert.equal(firstReport.weeks[0].outcomes, 14);
  assert.equal(firstReport.choices[0].path, '/service');
  assert.equal(firstReport.choices[0].before, 28);
  await a.save('action', { track: firstReport.choices[0].key });
  rows[0]!.count = 3;
  await save();
  const monthly = await (await tool('months', {})).json();
  assert.equal(monthly.edits[0].prior, 2);
  await jobs.tick(later(1441));
  assert.equal((await a.me()).review.weeks[0].outcomes, 14);
  const follow = later(14 * 1440);
  await jobs.tick(follow);
  const b = await login(first, follow);
  const review = (await b.me()).review;
  assert.equal(review.check.value, 49);
  assert.equal(review.check.review, addDays(baseline.from, 21));
  assert.doesNotMatch(review.lines.join(' '), /service/);
});
test('LinkedIn verifies challenges and signed batches, isolates Page IDs and ignores redelivery', async (t) => {
  const { users, invites, app, login } = await fixture(t);
  const key = 'synthetic';
  invites.set(first, { tools: { linkedin: { clientSecret: key, organization: '12' } } });
  const a = await login(first);
  await a.save('setup', site44);
  const id = (await a.me()).portal.id;
  const connect = (enabled: boolean) =>
    a.save('tools', { action: 'connect', value: { source: 'linkedin', enabled } });
  await connect(true);
  const url = origin + '/hooks/linkedin/' + id;
  const challengeCode = '12345678-0000-4000-8000-0123456789ab';
  const mac = (s: string) => createHmac('sha256', key).update(s).digest('hex');
  const challenge = await app.respond(new Request(url + '?challengeCode=' + challengeCode), now);
  assert.deepEqual(await challenge.json(), {
    challengeCode,
    challengeResponse: mac(challengeCode),
  });
  const row = {
    notificationId: 108,
    action: 'SHARE_MENTION',
    organizationalEntity: 'urn:li:organization:12',
    generatedActivity: 'urn:li:share:123',
    sourcePost: 'urn:li:activity:567',
    lastModifiedAt: +now,
    decoratedSourcePost: { text: 'discard-this' },
  };
  const body = JSON.stringify({
    type: 'ORGANIZATION_SOCIAL_ACTION_NOTIFICATIONS',
    notifications: [
      row,
      {
        ...row,
        notificationId: 109,
        organizationalEntity: 'urn:li:organization:13',
        sourcePost: 'urn:li:activity:777',
      },
    ],
  });
  const send = (sig = mac('hmacsha256=' + body)) =>
    app.respond(
      new Request(url, { method: 'POST', headers: { 'x-li-signature': sig }, body }),
      now,
    );
  assert.equal((await send(mac(body))).status, 403);
  for (let i = 0; i < 2; i++) assert.equal((await send()).status, 204);
  const report = users.db
    .prepare("SELECT data FROM snapshots WHERE source='report:linkedin' AND workspace=?")
    .get(id);
  assert.match(String(report?.data), /activity:567/);
  assert.doesNotMatch(String(report?.data), /discard-this|777/);
  assert.equal(
    users.db.prepare('SELECT count(*) n FROM deliveries WHERE workspace=?').get(id)?.n,
    1,
  );
  await connect(false);
  assert.equal((await send()).status, 404);
});
test('reviewed video links survive changing results, reject arbitrary links and expire', async (t) => {
  const { users, root, login, invites } = await fixture(t);
  invites.set(first, { tools: { youtube: { term: 'fictional project', key: 'test' } } });
  const a = await login(first);
  await a.save('setup', site44);
  const source = 'youtube';
  await a.save('tools', { action: 'connect', value: { source, enabled: true } });
  let items = [{ id: { videoId: 'abcd1234567' }, snippet: { title: 'Example' } }];
  const jobs = new HostedJobs(root, users, origin, async () => Response.json({ items }));
  await jobs.tick(now);
  const url = 'https://www.youtube.com/watch?v=abcd1234567';
  assert.equal(
    (
      await a.request('/account/tools', {
        action: 'hide',
        value: { source, url: 'https://example.org/', keep: true },
      })
    ).status,
    400,
  );
  await a.save('tools', { action: 'hide', value: { source, url, keep: true } });
  items = [];
  const read = async (minutes: number) => {
    const asOf = later(minutes);
    await jobs.tick(asOf);
    const session = await login(first, asOf);
    return (await session.me()).portal.reports.find((r: { source: string }) => r.source === source)
      .report.items;
  };
  assert.equal((await read(1441))[0].url, url);
  assert.deepEqual(await read(8 * 1440), []);
});
test('site audit origin, alert suppression, recovery and redacted Slack delivery', async (t) => {
  const { users, root, login, invites, mails } = await fixture(t);
  invites.set(first, { tools: { slack: 'https://hooks.slack.com/services/TEST/TEST/TEST' } });
  const a = await login(first);
  await a.save('setup', site44);
  const report = {
    origin: 'https://' + grant.host,
    checkedAt: now.toISOString(),
    findings: [
      {
        code: 'page_http',
        severity: 'error',
        url: 'https://' + grant.host + '/workshop?discard=1',
      },
    ],
  };
  assert.equal(
    (
      await a.request('/account/tools', {
        action: 'audit',
        value: { ...report, origin: 'https://other.example' },
      })
    ).status,
    400,
  );
  await a.save('tools', { action: 'audit', value: report });
  await a.save('tools', {
    action: 'options',
    value: { notify: true, language: 'it', quiet: 0, reviewWeeks: 4, threshold: 7, closed: [] },
  });
  await a.save('preferences', { weekly: true, alerts: false, paused: false });
  const sent: string[] = [];
  const jobs = new HostedJobs(root, users, origin, async (input, init) => {
    assert.equal(new URL(String(input)).hostname, 'hooks.slack.com');
    sent.push(String(init?.body));
    return new Response('ok');
  });
  await jobs.tick(now);
  await jobs.tick(later(1441));
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0]!, /workshop|discard/);
  const review = mails.find((m) => m.subject === 'La tua settimana con Riscontro')!;
  assert.match(review.text, /errori nel campione · 1/);
  assert.match(review.text, /Apri il tuo spazio/);
  assert.doesNotMatch(review.text, /workshop|discard|Open your workspace/);
  await a.save('tools', { action: 'audit', value: { ...report, findings: [] } });
  await jobs.tick(later(2881));
  assert.match(sent[1]!, /recovered/);
});
test('confirmed removal purges only the requested account and a separate removal ledger blocks old backups', async (t) => {
  const { users, root, login, mails } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  for (const u of [a, b]) await u.save('setup', site44);
  const id = (await a.me()).portal.id;
  await a.save('checkin', { from: (await a.me()).review.window.from, visits: 2, outcomes: 0 });
  await assert.rejects(removeAccount(root, id, true));
  await a.save('tools', { action: 'identity', value: { action: 'delete' } });
  const code = mails.at(-1)!.text.split('\n')[2]!;
  await a.save('tools', { action: 'identity', value: { action: 'delete', code } });
  assert.deepEqual(await removeAccount(root, id), { workspaces: [id], applied: false });
  assert.deepEqual(await removeAccount(root, id, true), { workspaces: [id], applied: true });
  assert.equal((await b.me()).signedIn, true);
  await assert.rejects(readFile(join(root, id, 'checkins.db')));
  users.db.prepare('INSERT INTO owners(email,id) VALUES(?,?)').run(first, id);
  await replayRemovals(root, users.db);
  assert.equal(users.active(id), false);
});
test('only invited owners can redeem one short-lived sign-in code, rotate and revoke a session', async (t) => {
  const { call, login, mails, users, invites } = await fixture(t);
  assert.equal(
    (await call('/account/code', { email: first }, '', '', now, 'https://foreign.example')).status,
    403,
  );
  assert.equal((await call('/account/code', { email: 'unlisted@example.org' })).status, 200);
  assert.equal(mails.length, 0);
  const a = await login(first);
  assert.equal((await call('/account/verify', { email: first, code: a.code })).status, 401);
  await call('/account/code', { email: first });
  assert.equal(mails.length, 1);
  assert.equal((await a.request('/api/v1/projects', undefined, later(1440))).status, 401);
  await users.request(first, +later(1));
  const fresh = mails.at(-1)!.text.split('\n')[2]!;
  assert.equal(users.verify(first, fresh, +later(11)), undefined);
  await users.request(first, +later(12));
  for (let i = 0; i < 5; i++) assert.equal(users.verify(first, 'wrong', +later(12)), undefined);
  assert.equal(users.verify(first, mails.at(-1)!.text.split('\n')[2]!, +later(12)), undefined);
  await users.request(first, +later(13));
  const session = users.verify(first, mails.at(-1)!.text.split('\n')[2]!, +later(13))!;
  assert.ok(users.owner(session, +later(14)));
  assert.equal((await a.me()).signedIn, false);
  invites.delete(first);
  assert.equal(users.owner(session, +later(14)), undefined);
  const b = await login(second);
  await b.request('/logout', {});
  assert.equal((await b.me()).signedIn, false);
});
test('business check-ins preserve unknowns and zero, reject foreign writes and retry private weekly mail once', async (t) => {
  const { login, root, users, mails, call } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  const site = { kind: 'website', host: 'practice.example', goal: 'bookings', automatic: false };
  assert.equal((await call('/account/setup', site, a.cookie, b.csrf)).status, 403);
  assert.equal((await a.request('/account/setup', { ...site, automatic: true })).status, 400);
  await a.save('setup', site);
  await b.save('setup', site);
  const { window, baseline } = (await a.me()).review;
  await a.save('checkin', {
    from: baseline.from,
    visits: 42,
    outcomes: 4,
    action: 'Simpler booking form',
  });
  await a.save('checkin', { from: window.from, visits: 80, outcomes: 0 });
  assert.equal((await b.me()).review.weeks[0].visits, null);
  assert.equal((await a.me()).review.weeks[0].outcomes, 0);
  assert.match((await a.me()).review.followup, /Simpler booking form.*4 to 0/);
  assert.match((await a.me()).review.suggestion, /book an appointment/);
  assert.equal(
    (await a.request('/account/checkin', { from: '2026-10-12', visits: 99, outcomes: 3 })).status,
    400,
  );
  const preferences = { weekly: true, alerts: false, paused: false };
  await a.save('preferences', preferences);
  const jobs = new HostedJobs(root, users, origin);
  const original = users.send;
  const broken = new Accounts(users.db, users.invites, async () => {
    throw Error('offline');
  });
  await new HostedJobs(root, broken, origin).tick(now);
  assert.equal((await a.me()).state, 'mail');
  await jobs.tick(later(16));
  assert.equal(await jobs.tick(later(90)), 0);
  assert.equal(mails.length, 3);
  assert.equal(mails[2]!.to, first);
  assert.match(mails[2]!.text, /bookings · 0/);
  await a.save('preferences', { ...preferences, paused: true });
  await new HostedJobs(root, new Accounts(users.db, users.invites, original), origin).tick(
    later(7 * 1440),
  );
  assert.equal(mails.length, 3);
});
test('idle accounts yield all job slots and weekly reviews wake at the UTC boundary', async (t) => {
  const { root, users, login, mails } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  for (const user of [a, b])
    await user.save('setup', {
      kind: 'website',
      host: grant.host,
      goal: 'calls',
      automatic: false,
    });
  const jobs = new HostedJobs(root, users, origin);
  assert.equal(await jobs.tick(now), 0);
  const preferences = { weekly: true, alerts: false, paused: false };
  await a.save('preferences', preferences);
  assert.equal(await jobs.tick(now), 1);
  assert.equal(mails.length, 3);
  const monday = new Date('2026-10-19T00:00:00Z');
  assert.equal(await jobs.tick(new Date(+monday - 1)), 0);
  assert.equal(await jobs.tick(monday), 1);
  assert.equal(mails.length, 4);
  assert.equal(mails.at(-1)?.to, first);
  assert.equal(await jobs.tick(new Date(+monday + 3600000)), 0);
  const c = await login(second, new Date(+monday + 3600000));
  await c.save('preferences', preferences);
  assert.equal(await jobs.tick(new Date(+monday + 3600000)), 1);
  assert.equal(mails.at(-1)?.to, second);
  assert.equal(mails.filter((m) => m.subject === 'Your Riscontro week').length, 3);
});
test('a preview fills only missing fields, rejects stale or foreign confirmations and preserves target history across reloads', async (t) => {
  const { login, root, users, mails } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  const site = { kind: 'website', host: 'practice.example', goal: 'bookings', automatic: false };
  await a.save('setup', site);
  await b.save('setup', site);
  const initial = (await a.me()).review;
  assert.equal(initial.weeks.length, 52);
  const week = (i: number) => ({
    from: addDays(initial.window.from, -7 * i),
    visits: 100 - i,
    outcomes: 8 - i,
  });
  const weeks = Array.from({ length: 8 }, (_, i) => week(i));
  const preview = async () => (await a.request('/account/weeks', { weeks })).json();
  const plan = await preview();
  assert.equal(plan.count, 8);
  assert.equal((await a.me()).review.weeks[0].visits, null);
  assert.equal(
    (await b.request('/account/weeks', { weeks, confirm: plan.fingerprint })).status,
    409,
  );
  assert.equal((await b.me()).review.weeks[0].outcomes, null);
  await a.save('checkin', { ...week(0), outcomes: 0 });
  await a.save('checkin', { ...week(1), outcomes: null, action: 'Shared a page' });
  await a.save('checkin', week(2));
  assert.equal(
    (await a.request('/account/weeks', { weeks, confirm: plan.fingerprint })).status,
    409,
  );
  assert.equal((await a.me()).review.weeks[3].outcomes, null);
  const ready = await preview();
  assert.deepEqual(
    ready.changes.slice(0, 4).map((c: { status: string }) => c.status),
    ['conflict', 'fill', 'unchanged', 'add'],
  );
  assert.equal(ready.count, 6);
  const save = { weeks, confirm: ready.fingerprint };
  await a.save('weeks', save);
  assert.equal((await a.request('/account/weeks', save)).status, 409);
  assert.equal((await preview()).count, 0);
  assert.equal(
    (await a.request('/account/checkin', { ...week(3), expected: initial.weeks[3] })).status,
    409,
  );
  await a.save('target', { target: 6 });
  const after = (await a.me()).review;
  assert.equal(after.weeks[0].outcomes, 0);
  assert.equal(after.weeks[1].action, 'Shared a page');
  assert.equal(after.trend.hit, 2);
  assert.deepEqual(after.trend.outcomes, { recent: 18, previous: 10, change: 8 });
  assert.equal((await b.me()).review.trend.target, null);
  await a.save('preferences', { weekly: true, alerts: false, paused: false });
  await new HostedJobs(root, users, origin).tick(now);
  assert.match(mails.at(-1)!.text, /18 bookings compared with 10/);
  assert.match(mails.at(-1)!.text, /6 below target/);
  await a.save('checkin', { ...week(3), outcomes: null, expected: after.weeks[3] });
  const gap = (await a.me()).review.trend;
  assert.equal(gap.outcomes.change, null);
  assert.equal(gap.visits.change, 16);
  assert.equal(gap.recorded, 3);
  await a.save('target', { target: null });
  assert.equal((await a.me()).review.trend.target, null);
  const oldest = { ...week(51), outcomes: 0 };
  await a.save('checkin', oldest);
  assert.equal((await a.me()).review.weeks[51].outcomes, 0);
  for (const rows of [
    [week(0), week(0)],
    [{ ...oldest, from: addDays(oldest.from, -7) }],
    [{ ...week(0), outcomes: -1 }],
  ]) {
    assert.equal((await a.request('/account/weeks', { weeks: rows })).status, 400);
  }
});
const google = {
  host: grant.host,
  clientId: 'fixture-client',
  clientSecret: 'fixture-secret',
  refreshToken: 'fixture-refresh',
};
test('discovery requires owner consent, protects saved totals and limits each pinned source to two daily requests', async (t) => {
  const { root, users, invites, login } = await fixture(t);
  invites.set(first, readInvitations([{ email: first, search: google }]).get(first));
  const a = await login(first),
    b = await login(second);
  for (const user of [a, b])
    await user.save('setup', {
      kind: 'website',
      host: grant.host,
      goal: 'calls',
      automatic: false,
    });
  const select = { source: 'search', enabled: true };
  assert.equal(
    (await a.request('/account/landing', { channel: 'LinkedIn', path: '/post', remove: false }))
      .status,
    404,
  );
  assert.equal((await b.request('/account/discovery', select)).status, 409);
  assert.equal(
    (await a.request('/account/discovery', { ...select, host: 'other.example' })).status,
    409,
  );
  const { window, weeks } = (await a.me()).review;
  await a.save('checkin', {
    from: weeks[2].from,
    visits: 55,
    outcomes: 0,
    action: 'Shared a page',
    discovery: [0, null, null],
  });
  const dates = days({ from: weeks[11].from, to: window.to });
  const requests: string[] = [];
  const jobs = new HostedJobs(root, users, origin, async (input, init) => {
    const url = new URL(String(input));
    requests.push(url.hostname);
    assert.equal(init?.redirect, 'manual');
    if (url.hostname === 'oauth2.googleapis.com') {
      assert.equal(String(input), 'https://oauth2.googleapis.com/token');
      assert.equal((init!.body as URLSearchParams).get('refresh_token'), google.refreshToken);
      return Response.json({ access_token: 'fixture-access' });
    }
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer fixture-access');
    if (url.hostname === 'www.googleapis.com') {
      assert.equal(
        url.pathname,
        '/webmasters/v3/sites/https%3A%2F%2Fpractice.example%2F/searchAnalytics/query',
      );
      assert.deepEqual(JSON.parse(String(init?.body)), {
        startDate: dates[0],
        endDate: window.to,
        dimensions: ['date'],
        type: 'web',
        aggregationType: 'byProperty',
        dataState: 'final',
        rowLimit: 85,
      });
      return Response.json({
        responseAggregationType: 'byProperty',
        rows: dates
          .slice(1)
          .reverse()
          .map((d) => ({ keys: [d], impressions: d >= window.from ? 10 : 30, clicks: 2 })),
      });
    }
    throw Error('unexpected origin');
  });
  await jobs.tick(now);
  assert.equal(requests.length, 0);
  await a.save('discovery', select);
  await jobs.tick(now);
  assert.deepEqual(requests, ['oauth2.googleapis.com', 'www.googleapis.com']);
  const profile = await a.me();
  assert.doesNotMatch(JSON.stringify(profile), /fixture-|123456789/);
  assert.equal(profile.discovery[0].conflicts, 1);
  assert.deepEqual(profile.review.weeks[0].discovery, [70, 14, null]);
  assert.deepEqual(profile.review.weeks[1].discovery, [210, 14, null]);
  assert.deepEqual(profile.review.weeks[2], {
    from: weeks[2].from,
    visits: 55,
    outcomes: 0,
    action: 'Shared a page',
    discovery: [0, null, null],
  });
  assert.equal(profile.review.weeks[11].discovery, undefined);
  assert.deepEqual(
    profile.review.choices.map((s: { measure: string }) => s.measure),
    ['impressions'],
  );
  assert.deepEqual((await b.me()).discovery, []);
  assert.equal((await b.me()).review.weeks[0].discovery, undefined);
  await a.save('discovery', { ...select, enabled: false });
  await a.save('discovery', select);
  assert.equal(await jobs.tick(later(61)), 0);
  assert.equal(requests.length, 2);
  invites.set(first, {
    search: { ...google, host: 'other.example' },
  });
  assert.equal((await a.me()).discovery[0].available, false);
  await jobs.tick(later(1441));
  assert.equal(requests.length, 2);
  assert.deepEqual((await a.me()).review.weeks[0].discovery, [70, 14, null]);
});

test('malformed dates, retries and disconnecting during a request cannot publish partial results', async (t) => {
  const { root, users, invites, login } = await fixture(t);
  invites.set(first, { search: google });
  const a = await login(first);
  await a.save('setup', { kind: 'website', host: grant.host, goal: 'calls', automatic: false });
  await a.save('discovery', { source: 'search', enabled: true });
  const { window } = (await a.me()).review;
  const dates = days(window);
  let requests = 0;
  const jobs = new HostedJobs(root, users, origin, async (input) => {
    requests++;
    const host = new URL(String(input)).hostname;
    if (host === 'oauth2.googleapis.com') return Response.json({ access_token: 'fixture-access' });
    if (host === 'www.googleapis.com') {
      const rows = dates.map((d) => ({ keys: [d], impressions: 100, clicks: 1 }));
      if (requests === 2) rows.push(rows[0]!);
      else if (requests === 4)
        return new Response('untrusted upstream', {
          status: 429,
          headers: { 'retry-after': '172800' },
        });
      else users.db.prepare('UPDATE search_sync SET enabled=0').run();
      return Response.json({ responseAggregationType: 'byProperty', rows });
    }
    throw Error('unexpected origin');
  });
  await jobs.tick(now);
  const profile = await a.me();
  assert.deepEqual(
    profile.discovery.map((s: { issue: string }) => s.issue),
    ['retry'],
  );
  assert.equal(profile.review.weeks[0].discovery, undefined);
  await jobs.tick(later(1441));
  await jobs.tick(later(2882));
  assert.equal(requests, 4);
  await jobs.tick(later(4323));
  assert.equal(requests, 6);
  assert.equal((await a.me()).review.weeks[0].discovery, undefined);
  assert.throws(() =>
    readInvitations([
      { email: first, cloudflare: grant, search: { ...google, host: 'other.example' } },
    ]),
  );
});
test('discovery inputs respect saved values and tracking compares only the next full week', async (t) => {
  const { root, users, login } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  const site = { kind: 'website', host: grant.host, goal: 'calls', automatic: false };
  await a.save('setup', site);
  await b.save('setup', site);
  const { window, baseline } = (await a.me()).review;
  const week = { from: window.from, visits: 55, outcomes: 7 };
  await a.save('checkin', week);
  const weeks = [
    { from: baseline.from, visits: null, outcomes: null, discovery: [200, 30, 18] },
    { from: window.from, visits: null, outcomes: null, discovery: [210, 10, 7] },
  ];
  const batch = async (rows: unknown[]) =>
    (await a.request('/account/weeks', { weeks: rows })).json();
  const preview = await batch(weeks);
  assert.equal(preview.changes[1].status, 'fill');
  await a.save('weeks', { weeks, confirm: preview.fingerprint });
  const conflict = await batch([{ ...week, discovery: [210, 9, null] }]);
  assert.equal(conflict.changes[0].status, 'conflict');
  const start = (await a.me()).review;
  assert.equal(start.weeks[0].visits, 55);
  assert.deepEqual(
    start.choices.map((s: { measure: string }) => s.measure),
    ['clicks', 'listing'],
  );
  assert.match(start.choices[0].detail, /15.0% to 4.8%/);
  assert.equal((await a.request('/account/checkin', { ...week, expected: week })).status, 409);
  const track = { track: start.choices[1].key };
  assert.equal((await b.request('/account/action', track)).status, 409);
  await a.save('action', track);
  assert.equal((await a.request('/account/action', track)).status, 409);
  assert.equal((await b.me()).review.check, undefined);
  const owner = users.owner(a.cookie.split('=')[1]!, +now)!;
  const dir = join(root, owner.id);
  const read = async (n: number) => (await summary(dir, owner, undefined, later(n * 1440))).check!;
  assert.equal((await read(7)).status, 'waiting');
  const due = await read(14);
  assert.equal(due.status, 'missing');
  assert.equal(due.review, addDays(window.from, 14));
  await saveCheckin(
    dir,
    owner,
    { from: due.review, visits: null, outcomes: null, discovery: [null, null, 0] },
    later(14 * 1440),
  );
  const result = await read(21);
  assert.equal(result.status, 'ready');
  assert.match(result.report, /went from 7 to 0/);
  assert.equal((await read(400)).status, 'expired');
  const next = await login(first, later(21 * 1440));
  assert.equal(
    (await next.request('/account/action', { finish: due.id, expected: 3 })).status,
    409,
  );
  await next.save('action', { finish: due.id, expected: 0 });
  const closed = (await next.me()).review;
  assert.equal(closed.check, undefined);
  assert.equal(closed.results[0].before, 7);
  assert.equal(closed.results[0].after, 0);
  assert.equal((await next.request('/account/action', { clear: due.id })).status, 409);
  const weekAfter = closed.weeks.find((w: { from: string }) => w.from === due.review);
  await next.save('checkin', { ...weekAfter, expected: weekAfter, discovery: [null, null, 9] });
  assert.equal((await next.me()).review.results[0].after, 0);
  assert.equal((await b.me()).review.results.length, 0);
});
test('visibility checks use absolute and relative thresholds and never invent a baseline', () => {
  const item = (n: number | null) => ({
    visits: null,
    outcomes: null,
    from: '2026-10-05',
    discovery: [n, null, null] as [number | null, null, null],
  });
  const hints = (a: number | null, b: number | null) =>
    suggestions([item(a), item(b)], 'bookings', null);
  assert.equal(hints(150, 200)[0]?.measure, 'impressions');
  for (const pair of [
    [151, 200],
    [0, 49],
    [null, 100],
    [100, null],
  ] as const)
    assert.equal(hints(pair[0], pair[1]).length, 0);
});
test('public projects share only validated downloads and keep dashboards and sessions separate', async (t) => {
  const { root, users, login, mails } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  const source = { kind: 'project', github: '', npm: 'sample', pypi: '' };
  await a.save('setup', { ...source, name: 'North' });
  await b.save('setup', { ...source, name: 'South' });
  await a.save('preferences', { weekly: false, alerts: true, paused: false });
  let calls = 0;
  const jobs = new HostedJobs(root, users, origin, async (input) => {
    calls++;
    const [start, end] = new URL(String(input)).pathname.split('/')[3]!.split(':');
    return Response.json({
      package: 'sample',
      start,
      end,
      downloads: days({ from: start!, to: end! }).map((day, i) => ({
        day,
        downloads: i === 27 ? 250 : 10,
      })),
    });
  });
  await jobs.tick(now);
  await jobs.tick(later(2));
  await jobs.tick(later(65));
  assert.equal(calls, 1);
  assert.equal((await a.me()).state, 'current');
  assert.equal(mails.length, 3);
  assert.equal(mails[2]!.to, first);
  assert.match(mails[2]!.subject, /Changes/);
  const timeline = await (await a.request('/account/tools', { action: 'trends' })).json();
  const native = timeline.rows.find((row: { key: string }) => row.key === 'npm/downloads/');
  assert.equal(native.points.at(-1).days, 7);
  assert.equal(native.points.at(-1).value, 310);
  assert.equal(calls, 1);
  const firstReport = await a.request('/api/v1/portfolio');
  assert.equal(firstReport.status, 200);
  const body = await firstReport.text();
  assert.match(body, /North/);
  assert.doesNotMatch(body, /South/);
  assert.match(await (await b.request('/api/v1/portfolio')).text(), /South/);
  assert.equal((await b.request('/api/v1/portfolio?owner=first')).status, 400);
  assert.equal((await a.request('/mcp', {})).status, 404);
  assert.equal((await a.request('/api/v1/projects', {})).status, 404);
});
test('a pinned website imports daily Cloudflare data for its owner only and refuses changed grants', async (t) => {
  const { root, users, login, invites } = await fixture(t, grant);
  const a = await login(first);
  const setup = { kind: 'website', host: grant.host, goal: 'calls', automatic: true };
  assert.equal(
    (await a.request('/account/setup', { ...setup, host: 'different.example' })).status,
    400,
  );
  await a.save('setup', setup);
  let calls = 0;
  const jobs = new HostedJobs(root, users, origin, async (input, init) => {
    calls++;
    if (
      String(input) !== 'https://api.cloudflare.com/client/v4/graphql' ||
      new Headers(init?.headers).get('authorization') !== 'Bearer ' + grant.token
    )
      throw Error('scope');
    const q = JSON.parse(String(init?.body)).query;
    if (!q.includes(grant.host)) throw Error('host');
    const data = days(defaultRange(now, 21)).map((date) => ({
      dimensions: {
        date,
        requestPath: '/visit',
        requestHost: grant.host,
        refererHost: 'referral.example',
      },
      avg: { sampleInterval: 1 },
      count: 25,
      sum: { visits: 10 },
    }));
    return Response.json({
      data: { viewer: { accounts: [{ rumPageloadEventsAdaptiveGroups: data }] } },
    });
  });
  await jobs.tick(now);
  const me = await a.me();
  assert.equal(calls, 3);
  assert.equal(me.state, 'current');
  assert.equal(me.review.weeks[0].visits, 70);
  assert.equal(me.review.weeks[1].visits, 70);
  assert.equal(me.review.weeks[2].visits, null);
  assert.equal(
    (
      await a.request('/account/weeks', {
        weeks: [{ from: me.review.window.from, visits: 5, outcomes: null }],
      })
    ).status,
    400,
  );
  assert.equal(me.review.pages[0].name, '/visit');
  assert.equal(me.review.referrers[0].value, 175);
  await a.save('checkin', {
    from: me.review.baseline.from,
    visits: null,
    outcomes: 0,
    action: 'Updated listing',
  });
  await a.save('checkin', { from: me.review.window.from, visits: null, outcomes: 0 });
  const reviewed = (await a.me()).review;
  assert.match(reviewed.followup, /held steady at 0/);
  assert.ok(reviewed.suggestion.includes('/visit'));
  assert.ok(!reviewed.lines.join(' ').includes('/visit'));
  assert.doesNotMatch(JSON.stringify(me), /synthetic-fixture/);
  assert.equal(
    (await a.request('/account/checkin', { from: me.review.window.from, visits: 55, outcomes: 2 }))
      .status,
    400,
  );
  invites.set(first, { cloudflare: { ...grant, siteTag: 'c'.repeat(32) } });
  await jobs.tick(later(1441));
  assert.equal(calls, 3);
  assert.equal((await a.request('/api/v1/portfolio')).status, 503);
  assert.equal((await a.me()).review, null);
  await a.save('preferences', { weekly: false, alerts: false, paused: true });
  assert.equal((await a.me()).paused, true);
});

test('page declines require complete unsampled weeks and page names stay out of email', async (t) => {
  // Publication uses the wall clock to record completion. Advance it with the scheduler.
  t.mock.timers.enable({ apis: ['Date'], now: now.getTime() });
  const { login, root, users, mails } = await fixture(t, grant);
  const a = await login(first);
  await a.save('setup', { kind: 'website', host: grant.host, goal: 'bookings', automatic: true });
  await a.save('preferences', { weekly: true, alerts: false, paused: false });
  const { window, baseline } = (await a.me()).review;
  let at = now;
  const jobs = new HostedJobs(root, users, origin, async (_input, init) => {
    const q = JSON.parse(String(init?.body)).query;
    const pages = q.includes('requestPath');
    const data = days(defaultRange(at, 21)).flatMap((date) => {
      const row = (path: string, count: number, sample = 1) => ({
        dimensions: {
          date,
          requestPath: path,
          requestHost: grant.host,
          refererHost: 'referral.example',
        },
        avg: { sampleInterval: sample },
        count,
        sum: { visits: 5 },
      });
      if (!pages) return [row('/', 150)];
      const before = date < window.from;
      return [
        row('/hours', before ? 20 : date > window.to ? 15 : 10),
        row('/sampled', before ? 50 : 5, date === baseline.from ? 2 : 1),
        ...(date === window.from ? [] : [row('/gap', before ? 60 : 5)]),
      ];
    });
    return Response.json({
      data: { viewer: { accounts: [{ rumPageloadEventsAdaptiveGroups: data }] } },
    });
  });
  await jobs.tick(at);
  const track = { channel: 'Business listing', path: '/hours', remove: false };
  for (const path of [
    '//host',
    '/a?email=example',
    '/a#test',
    '/../admin',
    'https://other.example/',
  ]) {
    assert.equal((await a.request('/account/landing', { ...track, path })).status, 400);
  }
  await a.save('landing', track);
  assert.equal(
    (await a.request('/account/landing', { ...track, channel: 'LinkedIn' })).status,
    409,
  );
  await a.save('landing', { ...track, channel: 'LinkedIn', path: '/gap' });
  await a.save('landing', { ...track, channel: 'Newsletter', path: '/sampled' });
  assert.equal(
    (await a.request('/account/landing', { ...track, channel: 'Instagram', path: '/social' }))
      .status,
    409,
  );
  const tracked = (await a.me()).review.landings;
  assert.deepEqual(tracked[0], {
    channel: 'Business listing',
    path: '/hours',
    earlier: { days: 7, views: 140 },
    latest: { days: 7, views: 70 },
  });
  assert.deepEqual(tracked[1].latest, { days: 6, views: 30 });
  assert.deepEqual(tracked[2].earlier, { days: 6, views: 300 });
  await a.save('landing', { ...track, remove: true });
  assert.equal((await a.me()).review.landings.length, 2);
  const change = (await a.me()).review.choices[0];
  assert.equal(change.path, '/hours');
  assert.equal(change.before, 70);
  assert.match(change.detail, /140 to 70/);
  assert.doesNotMatch(mails.at(-1)!.text, /\/hours|referral\.example/);
  await a.save('action', { track: change.key });
  at = later(14 * 1440);
  t.mock.timers.setTime(at.getTime());
  await jobs.tick(at);
  const owner = users.owner(a.cookie.split('=')[1]!, +now)!;
  const laterReport = await summary(join(root, owner.id), owner, grant, at);
  assert.equal(laterReport.check?.value, 105);
  assert.match(laterReport.lines.join(' '), /went from 70 to 105/);
  assert.doesNotMatch(laterReport.lines.join(' '), /\/hours/);
});
test('hosted listener pins the HTTPS authority and hands sign-in mail to a local queue without exposing it', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'hosted-mail-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sink = join(root, 'capture');
  await writeFile(
    sink,
    '#!/bin/sh\n[ "$1" = -i ] && [ "$2" = -t ] || exit 1\numask 077\ncat > "$0.eml"\n',
    { mode: 0o700 },
  );
  await writeFile(join(root, 'invitations.json'), JSON.stringify([{ email: first }]), {
    mode: 0o600,
  });
  const handoff = localMail('team@example.org', sink);
  await assert.rejects(handoff(first + '\nCc: another@example.org', 'Hello', 'test'));
  await assert.rejects(startHosted(root, 'http://workspace.example', first, 0, handoff));
  const app = await startHosted(root, origin, first, 0, handoff);
  try {
    const port = (app.server.address() as AddressInfo).port;
    const post = async (host: string) =>
      new Promise<number>((resolve, reject) => {
        const req = request(
          {
            host: '127.0.0.1',
            port,
            path: '/account/code',
            method: 'POST',
            headers: { host, origin, 'content-type': 'application/json' },
          },
          (res) => {
            res.resume();
            res.on('end', () => resolve(res.statusCode!));
          },
        );
        req.on('error', reject);
        req.end(JSON.stringify({ email: first }));
      });
    assert.equal(await post('wrong.example'), 403);
    assert.equal(await post('workspace.example'), 200);
    const [headers, content] = (await readFile(sink + '.eml', 'utf8')).split('\n\n');
    assert.ok(headers?.includes('To: ' + first));
    assert.ok(/\n\n[0-9a-zA-Z_-]{32}\n\n/.test(Buffer.from(content!, 'base64').toString()));
  } finally {
    await app.close();
  }
});

test('only identical public targets share a normalized report across passes until the original expiry', async (t) => {
  const { users, login, root, invites } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  const config = {
    kind: 'project',
    name: 'Example',
    github: 'org/project',
    npm: 'example',
    pypi: '',
  };
  await a.save('setup', config);
  await b.save('setup', { ...config, github: 'Org/Project' });
  const enable = async (session: typeof a, version: string) => {
    await session.me();
    for (const source of ['github', 'dependents'])
      await session.save('tools', { action: 'connect', value: { source, enabled: true, version } });
  };
  const calls: string[] = [];
  const fetcher: Fetcher = async (input) => {
    const url = new URL(String(input));
    calls.push(url.hostname);
    return Response.json(
      url.hostname === 'api.github.com'
        ? [
            {
              user: { type: 'User', login: 'not-retained' },
              number: 5,
              comments: 0,
              created_at: '2026-10-10T12:00Z',
            },
          ]
        : { directDependentCount: 5, indirectDependentCount: 1 },
    );
  };
  const tick = (minutes: number) => supplement(users, later(minutes), fetcher, origin, root);
  await enable(a, '1.2.3');
  await tick(0);
  await enable(b, '1.2.3');
  await tick(60);
  assert.deepEqual(calls.sort(), ['api.deps.dev', 'api.github.com']);
  const status = async (source: string) =>
    (await b.me()).portal.reports.find((r: { source: string }) => r.source === source);
  assert.equal((await status('github')).checked, +now);
  assert.equal((await status('github')).nextCheck, +later(1440));
  assert.doesNotMatch(
    JSON.stringify(users.db.prepare('SELECT * FROM public_reports').all()),
    /not-retained|@example|fixture/,
  );
  await enable(b, '2.0.0');
  assert.equal((await status('dependents')).report, undefined);
  await tick(61);
  assert.equal(calls.length, 3);
  invites.set(second, { tools: { githubRoles: ['OWNER'] } });
  await tick(1441);
  assert.equal(calls.filter((s) => s === 'api.github.com').length, 3);
  assert.equal(calls.filter((s) => s === 'api.deps.dev').length, 2);
});
test('a provider pause skips blocked queues and a disconnect during refresh cannot publish', async (t) => {
  const { users, root, invites } = await fixture(t);
  const add = (id: string) => {
    const email = id + '@example.org';
    invites.set(email, { tools: { youtube: { term: 'demo', key: 'synthetic' } } });
    users.db
      .prepare("INSERT INTO owners(email,id,kind,source) VALUES(?,?,'project','public')")
      .run(email, id);
    const owner = users.db.prepare('SELECT * FROM owners WHERE id=?').get(id) as unknown as Owner;
    snapshot(users, id, 'project', { github: 'org/' + id, name: id });
    chooseSource(users, owner, { source: 'github', enabled: true }, now);
    return owner;
  };
  const owners = Array.from({ length: 6 }, (_, i) => add('repo' + i));
  const last = owners[5]!;
  chooseSource(users, last, { source: 'youtube', enabled: true }, now);
  const urls: string[] = [];
  const run = (minutes: number) =>
    supplement(
      users,
      later(minutes),
      async (input) => {
        const url = String(input);
        urls.push(url);
        if (url.includes('youtube')) return Response.json({ items: [] });
        if (minutes === 0)
          return new Response(null, { status: 429, headers: { 'retry-after': '5400' } });
        if (url.includes('repo1'))
          chooseSource(users, owners[1]!, { source: 'github', enabled: false }, later(minutes));
        return Response.json([]);
      },
      origin,
      root,
    );
  await run(0);
  await run(60);
  assert.equal(urls.length, 2);
  assert.match(urls[1]!, /youtube/);
  assert.equal(
    availableSources(users, last, later(60)).find((s) => s.source === 'github')!.waiting,
    true,
  );
  await run(91);
  assert.match(urls[2]!, /repo1/);
  assert.equal(
    users.db
      .prepare('SELECT 1 FROM snapshots WHERE source=? AND workspace=?')
      .get('report:github', 'repo1'),
    undefined,
  );
  assert.equal(users.db.prepare('SELECT COUNT(*) n FROM public_reports').get()!.n, 3);
});
test('the rolling GitHub budget counts comments and reviews before retrying the oldest waiting job', async (t) => {
  const { users, invites, root } = await fixture(t);
  for (let i = 0; i < 6; i++) {
    const id = 'id' + i,
      email = id + '@example.org';
    invites.set(email, {});
    users.db
      .prepare("INSERT INTO owners(email,id,kind,source) VALUES(?,?,'project','public')")
      .run(email, id);
    const owner = users.db.prepare('SELECT * FROM owners WHERE id=?').get(id) as unknown as Owner;
    snapshot(users, id, 'project', { github: 'org/' + id, name: id });
    chooseSource(users, owner, { source: 'github', enabled: true }, now);
  }
  const urls: string[] = [];
  const run = (minutes: number) =>
    supplement(
      users,
      later(minutes),
      async (input) => {
        const url = String(input);
        urls.push(url);
        if (!url.includes('issues?')) return Response.json([{ user: { type: 'Bot' } }]);
        return Response.json(
          Array.from({ length: 4 }, (_, i) => ({
            number: i + 1,
            comments: 1,
            pull_request: {},
            created_at: '2026-10-10T12:00Z',
            user: { type: 'User', login: 'opener' },
          })),
        );
      },
      origin,
      root,
    );
  await run(0);
  await run(59);
  assert.equal(urls.length, 36);
  await run(61);
  assert.match(urls[36]!, /id4/);
  assert.equal(urls.length, 54);
});

test('hosted npm archives bind exact dates and session, block conflicts and keep archive provenance', async (t) => {
  const { login } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  for (const u of [a, b])
    await u.save('setup', {
      kind: 'project',
      name: 'Demo',
      npm: 'sample',
      github: '',
      pypi: 'example-lib',
    });
  const archive = (u: typeof a, value: unknown) =>
    u.request('/account/totals', { action: 'package-history', value });
  const csv = { provider: 'npm', format: 'csv' };
  const template = await (await archive(a, csv)).json();
  assert.match(template.template, /source,calendar,date,downloads/);
  const file = {
    ...csv,
    data:
      'source,calendar,date,downloads\n' +
      days({ from: '2026-10-05', to: '2026-10-11' })
        .map((d, i) => 'npm:sample,day:UTC,' + d + ',' + i)
        .join('\n'),
  };
  const preview = await (await archive(a, file)).json();
  assert.equal(preview.newDays, 7);
  assert.equal((await archive(b, { ...file, confirm: preview.confirm })).status, 409);
  assert.equal(
    (await archive(a, { ...file, data: file.data + '0', confirm: preview.confirm })).status,
    409,
  );
  const json = {
    provider: 'npm',
    format: 'json',
    data: JSON.stringify({
      package: 'sample',
      start: '2026-10-05',
      end: '2026-10-05',
      downloads: [{ day: '2026-10-05', downloads: 0 }],
    }),
  };
  const single = await (await archive(a, json)).json();
  assert.equal(
    (await (await archive(a, { ...json, confirm: single.confirm })).json()).publishedDays,
    1,
  );
  assert.equal((await archive(a, { ...file, confirm: preview.confirm })).status, 409);
  const conflict = await (
    await archive(a, { ...file, data: file.data.replace('05,0', '05,8') })
  ).json();
  assert.equal(conflict.blocked, true);
  assert.equal(conflict.confirm, undefined);
  const retry = await (await archive(a, file)).json();
  assert.equal(retry.newDays, 6);
  assert.equal(
    (await (await archive(a, { ...file, confirm: retry.confirm })).json()).publishedDays,
    6,
  );
  assert.equal((await (await archive(a, file)).json()).newDays, 0);
  const py = {
    provider: 'pypi',
    format: 'json',
    data: JSON.stringify({
      package: 'example-lib',
      type: 'overall_downloads',
      data: [{ date: '2026-10-06', category: 'without_mirrors', downloads: 7 }],
    }),
  };
  assert.equal(
    (await archive(a, { ...py, data: py.data.replace('without_mirrors', 'with_mirrors') })).status,
    400,
  );
  assert.equal(
    (await archive(a, { ...py, data: py.data.replace('example-lib', 'elsewhere') })).status,
    400,
  );
  const verified = await (await archive(a, py)).json();
  await a.save('tools', { action: 'package-history', value: { ...py, confirm: verified.confirm } });
  const read = async (u: typeof a) =>
    (await u.request('/account/tools', { action: 'trends' })).json();
  const view = await read(a);
  const track = (key: string) =>
    view.rows.find((row: { key: string }) => row.key === key).points.at(-1);
  assert.deepEqual(track('npm/downloads/archive'), { days: 7, value: 21 });
  assert.deepEqual(track('pypi/downloads/archive'), { days: 1, value: 7 });
  assert.equal(track('npm/downloads/'), null);
  assert.doesNotMatch(JSON.stringify(await read(b)), /archive/);
});
test('a whole Sunday report survives cleanup and scheduled mapping, including the oldest Monday', async (t) => {
  const { root, users, login } = await fixture(t);
  const sunday = new Date('2026-12-20T14:00:00Z');
  const u = await login(first, sunday);
  await u.save('setup', site44);
  const { review, portal } = await u.me();
  assert.equal(portal.earliestDaily, '2025-12-15');
  assert.equal(review.weeks.at(-1).from, portal.earliestDaily);
  const range = days({ from: portal.earliestDaily, to: review.window.to });
  assert.equal(range.length, 364);
  const rows = range
    .filter((_, i) => i !== 10)
    .map((day, i) => ({ day, source: 'forms', metric: 'enquiries', count: i < 7 ? 0 : 1 }));
  const send = (value: unknown) => u.request('/account/totals', { action: 'import', value });
  assert.equal((await send({ rows: [{ ...rows[0], day: '2025-12-14' }] })).status, 400);
  const plan = await (await send({ rows })).json();
  assert.equal((await send({ rows, confirm: plan.fingerprint })).status, 200);
  await u.save('tools', {
    action: 'map',
    value: { source: 'forms', metric: 'enquiries', tag: '', starts: range[0] },
  });
  await supplement(users, sunday, undefined, origin, root);
  const weeks = (await u.me()).review.weeks;
  assert.equal(weeks[51].outcomes, 0);
  assert.equal(weeks[50].outcomes, null);
  assert.equal(weeks[49].outcomes, 7);
  assert.equal(weeks[0].outcomes, 7);
  const monthly = await (await u.request('/account/tools', { action: 'months' })).json();
  assert.equal(monthly.rows.find((m: { month: string }) => m.month === '2025-12').days, 16);
  const report = await (await u.request('/account/tools', { action: 'trends' })).json();
  const row = report.rows.find((r: { source: string }) => r.source === 'forms');
  assert.equal(row.points[0].value, 0);
  assert.equal(row.points[1].mask, 119);
  assert.equal(row.points[51].days, 7);
  const monday = new Date('2026-12-21T14:00Z');
  await supplement(users, monday, undefined, origin, root);
  assert.equal(users.db.prepare('SELECT MIN(day) start FROM daily').get()?.start, '2025-12-21');
});
test('reviewing missing dates protects zeros, closed weeks, separate workspaces and intervening syncs', async (t) => {
  const { users, login } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  for (const u of [a, b]) await u.save('setup', site44);
  const { window, baseline } = (await a.me()).review;
  const rows = days(window).map((day, i) => ({
    day,
    source: 'channel',
    metric: 'sessions',
    tag: 'email',
    count: i,
  }));
  const send = (action: string, value: unknown, u = a) =>
    u.request('/account/totals', { action, value });
  async function add(rows: unknown[]) {
    const preview = await (await send('import', { rows })).json();
    assert.equal((await send('import', { rows, confirm: preview.fingerprint })).status, 200);
  }
  await add([rows[0], rows[6]]);
  const report = async () =>
    (await (await a.request('/account/tools', { action: 'acquisition' })).json()).rows[0].points.at(
      -1,
    );
  assert.deepEqual(await report(), { value: 6, days: 2, mask: 65 });
  const candidates = rows.slice(1, 6);
  const plan = await (await send('repair', { rows: candidates })).json();
  assert.ok(plan.fingerprint);
  assert.equal((await send('repair', { rows: [rows[0]] })).status, 409);
  assert.equal(
    (await send('repair', { rows: candidates, confirm: plan.fingerprint }, b)).status,
    409,
  );
  assert.equal(
    (await send('repair', { rows: [{ ...rows[1], day: addDays(window.to, 1) }] })).status,
    409,
  );
  assert.equal((await send('import', { rows: candidates, confirm: plan.fingerprint })).status, 409);
  await add([rows[3]]);
  assert.equal((await send('repair', { rows: candidates, confirm: plan.fingerprint })).status, 409);
  assert.deepEqual(await report(), { value: 9, days: 3, mask: 73 });
  assert.equal(users.db.isTransaction, false);
  const saved = rows.slice(1, 6).filter((r) => r !== rows[3]);
  saved[0] = { ...saved[0]!, count: 0 };
  const repair = await (await send('repair', { rows: saved })).json();
  assert.deepEqual(
    await (await send('repair', { rows: saved, confirm: repair.fingerprint })).json(),
    { saved: 4 },
  );
  assert.deepEqual(await report(), { value: 20, days: 7 });
  const old = [{ ...rows[0], day: baseline.from }];
  const before = await (await send('repair', { rows: old })).json();
  await a.save('tools', {
    action: 'options',
    value: {
      language: 'en',
      reviewWeeks: 4,
      threshold: 5,
      quiet: 9,
      notify: false,
      closed: [baseline.from],
    },
  });
  assert.equal((await send('repair', { rows: old, confirm: before.fingerprint })).status, 409);
  assert.equal(users.db.prepare('SELECT count(*) n FROM daily').get()?.n, 7);
});
test('workspace downloads never silently truncate a busy account', async (t) => {
  const { users, login } = await fixture(t);
  const a = await login(first);
  await a.save('setup', site44);
  const { portal } = await a.me();
  const db = users.db;
  // 64 ordinary series and five event series across a year.
  db.prepare(
    `WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<364),
 k(j) AS (VALUES(0) UNION ALL SELECT j+1 FROM k WHERE j<63)
 INSERT INTO daily SELECT ?,'forms','enquiries','form'||j,date(?, '-'||i||' days'),1,1 FROM n CROSS JOIN k`,
  ).run(portal.id, '2026-10-13');
  db.prepare(
    `WITH RECURSIVE n(i) AS (VALUES(0) UNION ALL SELECT i+1 FROM n WHERE i<364),
 k(metric) AS (VALUES('bookings'),('rescheduled'),('cancelled'),('appointment_day_bookings'),('appointment_day_cancelled'))
 INSERT INTO daily SELECT ?,'cal',metric,'events',date(?, '-'||i||' days'),1,1 FROM n CROSS JOIN k`,
  ).run(portal.id, '2026-10-13');
  const result = await (await a.request('/account/tools', { action: 'export' })).json();
  assert.equal(result.entries.length, 69 * 365);
  assert.equal(result.entries.at(-1).day, '2026-10-13');
  // Simulate a legacy installation that has not run retention yet.
  db.prepare(
    `INSERT INTO daily SELECT workspace,source,metric,tag,date(day,'-400 days'),count,revision
     FROM daily WHERE workspace=? LIMIT 5000`,
  ).run(portal.id);
  const tooLarge = await a.request('/account/tools', { action: 'export' });
  assert.equal(tooLarge.status, 413);
  assert.deepEqual(Object.keys(await tooLarge.json()), ['error']);
});
test('compact reviews protect corrections and isolate weekly acquisition totals by workspace and placement', async (t) => {
  const { login, users } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  for (const u of [a, b]) await u.save('setup', site44);
  const window = (await a.me()).review.window;
  const view = async (u: typeof a) =>
    (await u.request('/account/tools', { action: 'acquisition' })).json();
  const rows = days(window).flatMap((day) => [
    { day, source: 'profile', metric: 'call_clicks', count: 0, tag: 'north' },
    { day, source: 'channel', metric: 'sessions', count: 3, tag: 'email' },
    { day, source: 'campaign', metric: 'sessions', count: 2, tag: 'email' },
    { day, source: 'ga4', metric: 'sessions', count: 12 },
  ]);
  const send = (value: unknown) =>
    a.request('/account/totals', { action: 'import', value, compact: true });
  const plan = await (await send({ rows })).json();
  assert.deepEqual(plan.previous, Array(28).fill(null));
  assert.deepEqual((await view(a)).rows, []);
  assert.deepEqual(await (await send({ rows, confirm: plan.fingerprint })).json(), {
    applied: true,
  });
  const board = await view(a);
  assert.equal(board.weeks.length, 52);
  assert.deepEqual(
    board.rows.map((r: { key: string }) => r.key),
    ['campaign/sessions/email', 'channel/sessions/email', 'profile/call_clicks/north'],
  );
  assert.deepEqual(
    board.rows.map((r: { points: unknown[] }) => r.points.at(-1)),
    [
      { days: 7, value: 14 },
      { days: 7, value: 21 },
      { days: 7, value: 0 },
    ],
  );
  assert.deepEqual((await view(b)).rows, []);
  const change = [
    { ...rows[0], count: 1 },
    { ...rows[1], count: 0 },
  ];
  const correction = await (await send({ rows: change })).json();
  assert.deepEqual(correction.previous, [0, 3]);
  const other = [{ ...rows[1], count: 5 }];
  const newer = await (await send({ rows: other })).json();
  assert.equal((await send({ rows: other, confirm: newer.fingerprint })).status, 200);
  assert.equal((await send({ rows: change, confirm: correction.fingerprint })).status, 409);
  assert.equal(users.db.isTransaction, false);
  assert.equal((await view(a)).rows[2].points.at(-1).value, 0);
  const mixed = [...change, { ...rows[0], tag: 'south', count: 8 }];
  const fresh = await (await send({ rows: mixed })).json();
  assert.deepEqual(fresh.previous, [0, 5, null]);
  assert.equal((await send({ rows: mixed, confirm: fresh.fingerprint })).status, 200);
  const history = await (await a.request('/account/tools', { action: 'months' })).json();
  assert.deepEqual(
    history.edits.map((e: { tag: string; prior: number }) => [e.tag, e.prior]).sort(),
    [
      ['email', 5],
      ['north', 0],
    ],
  );
  assert.equal((await send({ rows: [{ ...rows[0], tag: '' }] })).status, 400);
});
test('portfolio includes only owned workspaces and refuses comparisons for incomplete or closed periods', async (t) => {
  const { login, call } = await fixture(t);
  const a = await login(first),
    b = await login(second);
  await a.save('setup', site44);
  await b.save('setup', { ...site44, host: 'remote.example' });
  const { window, baseline } = (await a.me()).review;
  const op = async (action: string, value?: unknown) =>
    (await a.request('/account/tools', { action, value })).json();
  const input = {
    rows: days({ from: baseline.from, to: window.to })
      .slice(1)
      .map((d) => ({
        source: 'forms',
        metric: 'enquiries',
        count: d < window.from ? 3 : 0,
        day: d,
      })),
  };
  const preview = await op('import', input);
  await op('import', { ...input, confirm: preview.fingerprint });
  await a.save('tools', { action: 'focus', value: 'forms/enquiries/' });
  await a.save('tools', {
    action: 'milestone',
    value: { label: 'Sent newsletter', date: window.from, remove: false },
  });
  assert.equal((await op('trends')).events[0].label, 'Sent newsletter');
  assert.equal((await op('export')).milestones.length, 1);
  const card = (await op('portfolio')).cards[0];
  assert.equal(card.recent, 0);
  assert.equal(card.prior, null);
  await a.save('checkin', { from: window.from, visits: 55, outcomes: 1 });
  await a.save('target', { target: 4 });
  const below = (await op('portfolio')).cards[0];
  assert.equal(below.status, 'target');
  assert.deepEqual(below.shortfall, { metric: 'enquiries', count: 1, target: 4 });
  await a.save('tools', {
    action: 'options',
    value: {
      notify: false,
      language: 'it',
      quiet: 0,
      reviewWeeks: 4,
      threshold: 7,
      closed: [window.from],
    },
  });
  assert.equal((await op('portfolio')).cards[0].status, 'closed');
  assert.equal((await op('portfolio')).cards[0].recent, null);
  await a.save('tools', { action: 'share', value: second });
  const report = await (
    await b.request('/account/tools', { action: 'portfolio', value: card.id })
  ).json();
  assert.equal(report.cards.length, 1);
  assert.equal(report.cards[0].label, 'remote.example');
  assert.doesNotMatch(JSON.stringify(report), /newsletter|practice/);
  await a.save('tools', {
    action: 'create',
    value: { kind: 'project', name: 'Tools', npm: 'example', github: '', pypi: '' },
  });
  const child = await a.me();
  const board = await (
    await call('/account/tools', { action: 'portfolio' }, a.cookie, child.csrf)
  ).json();
  assert.equal(board.cards.length, 2);
  assert.equal(board.cards.find((c: { id: string }) => c.id === card.id).status, 'closed');
  assert.equal((await a.request('/account/tools', { action: 'trends' })).status, 403);
  assert.equal(
    (
      await b.request('/account/tools', {
        action: 'milestone',
        value: { date: window.to, label: 'Private message', remove: false },
      })
    ).status,
    400,
  );
});
test('project trends keep the last observed GitHub snapshot, Sunday coverage and release date', async (t) => {
  const { root, login } = await fixture(t);
  const a = await login(first);
  await a.save('setup', {
    kind: 'project',
    name: 'Demo',
    npm: '',
    github: 'org/project',
    pypi: '',
  });
  const { config, store } = await openInstallation(join(root, (await a.me()).portal.id), 'collect');
  try {
    await publish(
      store,
      config,
      [
        { ...entry('github.stars', '2026-10-12', 10), kind: 'snapshot' },
        { ...entry('github.stars', '2026-10-13', 12), kind: 'snapshot' },
      ],
      'repository',
    );
    await store.addAnnotation({
      id: 'tag:1',
      date: '2026-10-12',
      title: 'Release example',
      kind: 'release',
      resourceId: 'repository',
    });
  } finally {
    store.driver.close?.();
  }
  const laterDate = later(7 * 1440);
  const next = await login(first, laterDate);
  const get = async (action: string) => (await next.request('/account/tools', { action })).json();
  const view = await get('trends');
  assert.deepEqual(
    view.rows.find((row: { metric: string }) => row.metric === 'stars').points.at(-1),
    { value: 12, days: 2, asOf: '2026-10-13' },
  );
  assert.equal(view.events[0].label, 'Release example');
  const card = (await get('portfolio')).cards[0];
  assert.equal(card.recent, null);
  assert.equal(card.releases, 1);
});

test('a quarter is compared with the one before, and small differences are called chance', () => {
  const weeks = (...outcomes: (number | null)[]) =>
    outcomes.map((n) => ({ outcomes: n })) as Parameters<typeof lookBack>[0];
  const quarter = (total: number, missing = 0) =>
    Array.from({ length: 13 }, (_, i) => (i < missing ? null : i === 12 ? total : 0));
  const say = (now: (number | null)[], before: (number | null)[]) =>
    lookBack(weeks(...now, ...before), 'bookings');
  assert.equal(
    say(quarter(9), quarter(5)),
    'Last 13 weeks · 9 bookings, after 5 in the 13 weeks before. A difference like this is often chance.',
  );
  assert.match(say(quarter(20), quarter(5))!, /more than chance usually explains/);
  assert.match(say(quarter(5), quarter(20))!, /more than chance usually explains/);
  assert.match(say(quarter(0), quarter(0))!, /0 bookings, after 0 in the 13 weeks before\.$/);
  // Missing weeks are named and taken into account. Too many of them leave nothing to say.
  assert.match(say(quarter(9, 1), quarter(9, 2))!, /\(1 week has no number\).*\(2 weeks have no/);
  assert.equal(say(quarter(9), quarter(9, 3)), 'Last 13 weeks · 9 bookings.');
  assert.equal(say(quarter(9, 3), quarter(9)), null);
});
