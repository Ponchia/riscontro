import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { localMail, startHosted } from '../src/hosted.js';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accounts, Accounts, type Grant } from '../src/hosted/accounts.js';
import { readInvitations } from '../src/hosted/setup.js';
import { HostedJobs } from '../src/hosted/jobs.js';
import { HostedService } from '../src/hosted/service.js';
import { summary } from '../src/hosted/week.js';
import { suggestions } from '../src/hosted/actions.js';
import { saveCheckin } from '../src/hosted/history.js';
import { days, defaultRange, addDays } from '../src/time.js';
import { now } from './helpers.js';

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
async function fixture(t: TestContext, cloudflare?: Grant) {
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
  const app = new HostedService(root, users, origin);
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
  return { root, users, invites, call, login, mails };
}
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
