// Synthetic load for the hosted service. No network, mail or real account.
// Usage: node scripts/bench-hosted.mjs [workspaces] [posts per workspace]
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync } from 'node:zlib';
import { accounts, Accounts } from '../dist/hosted/accounts.js';
import { dailyBackup } from '../dist/hosted/backup.js';
import { contentRound } from '../dist/hosted/content.js';
import { HostedJobs } from '../dist/hosted/jobs.js';
import { HostedService } from '../dist/hosted/service.js';
import { readInvitations } from '../dist/hosted/setup.js';
import { importPosts } from '../dist/content/library.js';
import { asset } from '../dist/server.js';

const count = Number(process.argv[2] ?? 1000),
  posts = Number(process.argv[3] ?? 200);
assert.ok(count >= 20 && count <= 10000 && posts >= 1 && posts <= 2000);
const root = await mkdtemp(join(tmpdir(), 'riscontro-load-'));
const origin = 'https://load.example.test';
const now = new Date('2026-12-21T09:00:00Z');
const ms = (value) => Math.round(value * 10) / 10;
const quantile = (list, q) => ms([...list].sort((a, b) => a - b)[Math.floor(list.length * q)]);
async function timed(run) {
  const from = performance.now();
  const result = await run();
  return [performance.now() - from, result];
}
const feed = (key) =>
  '<feed>' +
  Array.from(
    { length: 15 },
    (_, i) =>
      `<entry><yt:videoId>${key}${String(i).padStart(5, '0')}</yt:videoId><title>Video ${i}</title><link rel="alternate" href="https://www.youtube.com/watch?v=x"/><published>2026-11-${String(10 + i)}T10:00:00Z</published><media:statistics views="${100 + i}"/></entry>`,
  ).join('') +
  '</feed>';
const wait = 80; // A realistic provider answer time.
const fetcher = async () => {
  await new Promise((resolve) => setTimeout(resolve, wait));
  return new Response(feed('abcdef'));
};
const db = await accounts(root);
try {
  const emails = Array.from({ length: count }, (_, i) => 'person' + i + '@example.org');
  let mail = '';
  const users = new Accounts(
    db,
    readInvitations(emails.map((email) => ({ email }))),
    async (_a, _b, text) => {
      mail = text;
    },
  );
  const service = new HostedService(root, users, origin, fetcher);
  const call = async (path, data, cookie = '', csrf = '') => {
    const response = await service.respond(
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
      now,
    );
    return response;
  };
  const sessions = [];
  const [seeding] = await timed(async () => {
    for (const [i, email] of emails.entries()) {
      await call('/account/code', { email });
      const answer = await call('/account/verify', { email, code: mail.split('\n')[2] });
      const cookie = answer.headers.get('set-cookie').split(';')[0];
      const me = await (await call('/account/me', undefined, cookie)).json();
      const made = await call(
        '/account/setup',
        {
          kind: 'creator',
          name: 'Studio ' + i,
          goal: 'enquiries',
          accounts: [{ platform: 'youtube', handle: 'UC' + String(i).padStart(22, '0') }],
        },
        cookie,
        me.csrf,
      );
      assert.equal(made.status, 200, await made.text());
      const { portal, csrf } = await (await call('/account/me', undefined, cookie)).json();
      for (let from = 0; from < posts; from += 200)
        importPosts(
          db,
          portal.id,
          Array.from({ length: Math.min(200, posts - from) }, (_, n) => {
            const k = from + n;
            return {
              date: new Date(+now - (k % 700) * 86400000).toISOString().slice(0, 10),
              platform: ['linkedin', 'newsletter', 'x'][k % 3],
              title: 'A plausible post title of usual length ' + k,
              url: 'https://example.org/' + i + '/' + k,
              topic: ['pricing', 'clients', 'studio'][k % 3],
              views: 500 + ((k * 137) % 900),
              likes: k % 40,
              comments: k % 7,
            };
          }),
          now,
        );
      sessions.push({ cookie, csrf });
    }
  });
  const sample = Array.from({ length: 200 }, (_, i) => sessions[(i * 7) % count]);
  const home = [],
    content = [];
  let bytes = 0;
  for (const { cookie, csrf } of sample) {
    const [a] = await timed(() => call('/account/me', undefined, cookie).then((r) => r.text()));
    const [b, body] = await timed(() =>
      call('/account/tools', { action: 'content', value: { days: 90 } }, cookie, csrf).then((r) =>
        r.text(),
      ),
    );
    home.push(a);
    content.push(b);
    bytes = body.length;
  }
  const [backup] = await timed(() => dailyBackup(root, now));
  let checked = 0;
  const [reading] = await timed(async () => {
    for (let i = 0; i < 5; i++) checked += await contentRound(users, now, fetcher);
  });
  const jobs = new HostedJobs(root, users, origin, fetcher);
  const [pass] = await timed(() => jobs.tick(now));
  let plain = 0,
    packed = 0;
  for (const file of await readdir(new URL('../web', import.meta.url))) {
    const response = await asset('/' + file);
    if (response.status !== 200) continue;
    const data = Buffer.from(await response.arrayBuffer());
    plain += data.length;
    packed += brotliCompressSync(data).length;
  }
  const size = (await stat(join(root, '.accounts.db'))).size;
  console.log(
    JSON.stringify(
      {
        workspaces: count,
        posts: count * posts,
        setupMsPerWorkspace: ms(seeding / count),
        homeMs: { p50: quantile(home, 0.5), p95: quantile(home, 0.95) },
        contentMs: { p50: quantile(content, 0.5), p95: quantile(content, 0.95), bytes },
        accountsChecked: checked,
        checksPerMinuteOfWork: Math.round((checked / reading) * 60000),
        jobPassMs: ms(pass),
        backupMs: ms(backup),
        databaseMiB: ms(size / 1048576),
        databaseKiBPerWorkspace: ms(size / 1024 / count),
        memoryMiB: ms(process.memoryUsage().rss / 1048576),
        assetsKiB: ms(plain / 1024),
        assetsBrotliKiB: ms(packed / 1024),
      },
      null,
      2,
    ),
  );
} finally {
  db.close();
  await rm(root, { recursive: true, force: true });
}
