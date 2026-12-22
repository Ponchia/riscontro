import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importPosts } from '../src/content/library.js';
import { accounts, Accounts } from '../src/hosted/accounts.js';
import { archive, stopAll } from '../src/hosted/membership.js';
import { publicPage, savePage, type PageSettings } from '../src/hosted/page.js';
import { HostedService } from '../src/hosted/service.js';
import { provision } from '../src/hosted/setup.js';
import type { Owner } from '../src/hosted/accounts.js';

const now = new Date('2026-12-20T12:00:00Z');
const origin = 'https://app.example.org';
const page: PageSettings & { live: boolean } = {
  name: 'Ada <b>Studio</b>',
  intro: 'I help "small" teams & shops.',
  link: 'ada@example.org',
  days: 365,
  platforms: ['linkedin'],
  followers: true,
  best: true,
  live: true,
};
async function fixture(t: { after(fn: () => unknown): void }) {
  const root = await mkdtemp(join(tmpdir(), 'hosted-page-'));
  const db = await accounts(root);
  t.after(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  const invites = new Map([['ada@example.org', undefined]]);
  let code = '';
  const users = new Accounts(db, invites, async (_to, _subject, body) => {
    code = body.split('\n')[2]!;
  });
  await users.request('ada@example.org', +now);
  const session = users.verify('ada@example.org', code, +now)!;
  const owner = db.prepare('SELECT * FROM owners').get() as unknown as Owner;
  await provision(
    root,
    users,
    owner,
    { kind: 'creator', name: 'Ada', goal: 'enquiries', accounts: [] },
    now,
  );
  const post = (platform: string, n: number, views: number, title = platform + ' ' + n) => ({
    date: '2026-10-' + String(n + 1).padStart(2, '0'),
    platform,
    title,
    views,
  });
  importPosts(
    db,
    owner.id,
    [
      ...[100, 110, 90, 105].map((v, n) => post('linkedin', n, v)),
      post('linkedin', 9, 400, '<script>alert(1)</script> wins'),
      ...[700, 710, 720, 1900].map((v, n) => post('newsletter', n, v, 'Secret letter ' + n)),
    ],
    now,
  );
  const service = new HostedService(root, users, origin);
  const get = (path: string, signedIn = false) =>
    service.respond(
      new Request(origin + path, {
        headers: signedIn ? { cookie: '__Host-riscontro=' + session } : {},
      }),
      now,
    );
  return { root, db, users, invites, get, owner: users.owner(session, +now)! };
}

test('a page shows only what was chosen, escaped, and only at its own address', async (t) => {
  const { users, owner, get } = await fixture(t);
  const { path } = savePage(users, owner.id, page);
  assert.match(path!, /^\/p\/[A-Za-z0-9_-]{22}$/);
  const response = await get(path!);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('x-robots-tag')!, /noindex/);
  assert.match(html, /Ada Studio/);
  assert.match(html, /&quot;small&quot; teams &amp; shops/);
  assert.match(html, /href="mailto:ada@example\.org"/);
  assert.match(html, /105 <small>views/);
  assert.match(html, /Entered by Ada Studio/); // A visitor can tell typed numbers from read ones.
  assert.match(html, /3\.8×/);
  assert.ok(!html.includes('<script'));
  for (const hidden of ['Secret letter', 'Newsletter', '710', 'nquir', owner.id])
    assert.ok(!html.includes(hidden), hidden);
  const missing = await get('/p/' + 'A'.repeat(22));
  assert.equal(missing.status, 404);
  assert.equal((await get('/account/page')).status, 303);
});

test('a draft is private, and turning the page off retires its address', async (t) => {
  const { users, owner, get } = await fixture(t);
  assert.equal(savePage(users, owner.id, { ...page, live: false }).path, null);
  assert.match(await (await get('/account/page', true)).text(), /Preview\. Only you/);
  const first = savePage(users, owner.id, page).path!;
  assert.equal(savePage(users, owner.id, { ...page, name: 'Grace' }).path, first);
  assert.match(await (await get(first)).text(), /<h1>Grace/); // An update shows at once.
  savePage(users, owner.id, { ...page, live: false });
  assert.equal((await get(first)).status, 404);
  assert.notEqual(savePage(users, owner.id, page).path, first);
});

test('a withdrawn invitation or a full stop closes the page, and the archive has no address', async (t) => {
  const { root, users, invites, owner, get } = await fixture(t);
  const { path } = savePage(users, owner.id, page);
  assert.equal((await get(path!)).status, 200);
  const saved = await archive(root, users, owner, now);
  assert.equal(saved.page!.name, 'Ada Studio');
  assert.ok(!JSON.stringify(saved).includes(path!.slice(3)));
  invites.delete('ada@example.org');
  assert.equal((await get(path!)).status, 404);
  invites.set('ada@example.org', undefined);
  stopAll(users, owner.id);
  assert.equal(publicPage(users, path!.slice(3), now), undefined);
});

test('a page needs a name, a safe contact and something to show', async (t) => {
  const { users, owner } = await fixture(t);
  for (const [change, message] of [
    [{ name: ' ' }, /Add the name/],
    [{ link: 'javascript:alert(1)' }, /https link or an email/],
    [{ link: 'http://example.org' }, /https link or an email/],
    [{ platforms: [] }, /at least one platform/],
    [{ days: 30 }, /Check the page/],
  ] as const)
    assert.throws(() => savePage(users, owner.id, { ...page, ...change }), message);
});
