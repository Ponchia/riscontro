import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, type ApiContext } from '../src/api/handler.js';
import { database, fixture, now } from './helpers.js';
const token = 'synthetic-reporting-token-long-enough';
async function setup() {
  const config = fixture(),
    store = await database(config);
  const ctx: ApiContext = {
    config,
    store,
    secrets: { TEST_TOKEN: 'never-expose-me' },
    apiToken: token,
    asset: async () => new Response('static', { headers: { 'Content-Type': 'text/html' } }),
    now: () => now,
  };
  return ctx;
}
function request(path: string, auth = true) {
  return new Request('https://pulse.example' + path, {
    headers: auth ? { Authorization: 'Bearer ' + token } : {},
  });
}
test('read-only routes require auth except minimal liveness', async () => {
  const c = await setup();
  try {
    assert.equal((await handle(request('/health', false), c)).status, 200);
    assert.equal((await handle(request('/api/v1/projects', false), c)).status, 401);
    assert.equal((await handle(request('/', false), c)).status, 303);
    assert.equal((await handle(request('/api/v1/projects'), c)).status, 200);
  } finally {
    c.store.driver.close?.();
  }
});
test('API credentials and internal bindings never appear in reports', async () => {
  const c = await setup();
  try {
    const response = await handle(request('/api/v1/health'), c),
      text = await response.text();
    assert.ok(!text.includes('never-expose-me'));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
  } finally {
    c.store.driver.close?.();
  }
});
test('cross-origin login is refused; valid login creates a secure httpOnly session', async () => {
  const c = await setup();
  try {
    const make = (origin: string) =>
      new Request('https://pulse.example/login', {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }),
      });
    assert.equal((await handle(make('https://evil.example'), c)).status, 403);
    const response = await handle(make('https://pulse.example'), c);
    assert.equal(response.status, 303);
    const cookie = response.headers.get('set-cookie')!;
    assert.ok(cookie.includes('HttpOnly'));
    assert.ok(cookie.includes('Secure'));
    assert.ok(!cookie.includes(token));
  } finally {
    c.store.driver.close?.();
  }
});
test('unsupported methods, paths and invalid date ranges fail safely', async () => {
  const c = await setup();
  try {
    assert.equal(
      (
        await handle(
          new Request('https://pulse.example/api/v1/sync', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token },
          }),
          c,
        )
      ).status,
      405,
    );
    assert.equal(
      (await handle(request('/api/v1/projects/project/report?from=2026-02-31'), c)).status,
      400,
    );
    assert.equal((await handle(request('/api/v1/projects/unknown/report'), c)).status, 404);
    assert.equal((await handle(request('/etc/passwd'), c)).status, 404);
  } finally {
    c.store.driver.close?.();
  }
});
test('missing deployment token locks the service rather than opening it', async () => {
  const c = await setup();
  try {
    assert.equal((await handle(request('/api/v1/projects'), { ...c, apiToken: '' })).status, 503);
  } finally {
    c.store.driver.close?.();
  }
});

test('brief, plan and formatted downloads are private and bounded', async () => {
  const c = await setup();
  try {
    for (const path of [
      '/api/v1/brief',
      '/api/v1/plan',
      '/api/v1/projects/project/brief',
      '/api/v1/projects/project/report?format=csv',
    ]) {
      assert.equal((await handle(request(path, false), c)).status, 401);
      const response = await handle(request(path), c);
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.ok(!(await response.text()).includes('never-expose-me'));
    }
    const csv = await handle(request('/api/v1/projects/project/report?format=csv'), c);
    assert.match(csv.headers.get('content-type')!, /text\/csv/);
    assert.match(csv.headers.get('content-disposition')!, /riscontro-project-report\.csv/);
    const md = await handle(request('/api/v1/brief?format=markdown'), c);
    assert.match(await md.text(), /project briefing/);
    assert.equal(
      (await handle(request('/api/v1/projects/project/brief?format=csv'), c)).status,
      400,
    );
    assert.equal(
      (await c.store.runs()).length,
      0,
      'planning and reporting must not start collectors',
    );
  } finally {
    c.store.driver.close?.();
  }
});
test('HEAD routes authenticate normally but return no response body', async () => {
  const c = await setup();
  try {
    const response = await handle(
      new Request('https://pulse.example/api/v1/brief', {
        method: 'HEAD',
        headers: { Authorization: 'Bearer ' + token },
      }),
      c,
    );
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '');
  } finally {
    c.store.driver.close?.();
  }
});
test('login rejects an oversized streaming request without reading the entire body', async () => {
  const c = await setup();
  let reads = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      reads++;
      controller.enqueue(new Uint8Array(4096));
    },
    cancel() {
      cancelled = true;
    },
  });
  try {
    const req = new Request('https://pulse.example/login', {
      method: 'POST',
      headers: { Origin: 'https://pulse.example' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    assert.equal((await handle(req, c)).status, 413);
    assert.equal(cancelled, true);
    assert.ok(reads <= 5, 'body consumption must stay bounded');
  } finally {
    c.store.driver.close?.();
  }
});

for (const row of [
  { origin: 'null', site: 'same-origin', status: 303 },
  { origin: 'null', site: 'cross-site', status: 403 },
  { origin: 'null', site: 'same-site', status: 403 },
  { origin: 'null', site: undefined, status: 403 },
  { origin: 'https://evil.example', site: 'same-origin', status: 403 },
  { origin: 'https://pulse.example', site: 'cross-site', status: 403 },
  { origin: undefined, site: 'cross-site', status: 403 },
])
  test(`native sign-out origin=${row.origin} metadata=${row.site} has safe status ${row.status}`, async () => {
    const c = await setup();
    try {
      const headers: Record<string, string> = {};
      if (row.origin) headers.Origin = row.origin;
      if (row.site) headers['Sec-Fetch-Site'] = row.site;
      const response = await handle(
        new Request('https://pulse.example/logout', { method: 'POST', headers }),
        c,
      );
      assert.equal(response.status, row.status);
      if (row.status === 303) {
        assert.match(response.headers.get('set-cookie')!, /Max-Age=0; Secure/);
        assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
      }
    } finally {
      c.store.driver.close?.();
    }
  });
test('same-origin metadata does not authenticate a login token', async () => {
  const c = await setup();
  try {
    const response = await handle(
      new Request('https://pulse.example/login', {
        method: 'POST',
        headers: { Origin: 'null', 'Sec-Fetch-Site': 'same-origin' },
        body: 'token=not-the-token',
      }),
      c,
    );
    assert.equal(response.status, 401);
  } finally {
    c.store.driver.close?.();
  }
});

test('lazy authenticated data access retains the normal project response and does not collect', async () => {
  const c = await setup();
  let loads = 0;
  const lazy = {
    apiToken: c.apiToken,
    secrets: c.secrets,
    asset: c.asset,
    now: c.now,
    loadData: async () => {
      loads++;
      return { config: c.config, store: c.store };
    },
  };
  try {
    assert.equal((await handle(request('/api/v1/projects', false), lazy)).status, 401);
    assert.equal(loads, 0);
    const response = await handle(request('/api/v1/projects'), lazy);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { projects: { id: string }[] };
    assert.equal(body.projects[0]!.id, 'project');
    assert.equal(loads, 1);
    assert.equal((await c.store.runs()).length, 0);
  } finally {
    c.store.driver.close?.();
  }
});

test('portfolio cards keep overview counts without sending annotation details and require an explicit view', async () => {
  const c = await setup();
  const path = '/api/v1/portfolio?days=2';
  try {
    const cards = path + '&view=cards';
    assert.equal((await handle(request(cards, false), c)).status, 401);
    for (const selector of [
      '&view=',
      '&view=summary',
      '&view=cards&view=cards',
      '&view=cards&format=json',
    ])
      assert.equal((await handle(request(path + selector), c)).status, 400);
    for (let i = 0; i < 100; i++)
      await c.store.addAnnotation({
        id: 'mention:project:' + String(i).padStart(64, '0'),
        resourceId: 'source',
        date: '2026-10-12',
        kind: 'note',
        title: 'Private discussion',
        url: 'https://example.invalid/' + i,
      });
    const full = await (await handle(request(path), c)).text();
    const response = await handle(request(cards), c);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const text = await response.text();
    assert.doesNotMatch(
      text,
      /mention:|Private discussion|example\.invalid|annotations|breakdowns|inspections|investigation/,
    );
    const complete = JSON.parse(full).reports[0],
      data = JSON.parse(text);
    assert.equal(data.view, 'cards');
    assert.equal(data.reports[0].discussions.tracked, 100);
    assert.deepEqual(data.reports[0].discussions, complete.discussions);
    assert.equal(complete.annotations.length, 100);
    assert.ok(text.length < full.length / 2);
  } finally {
    c.store.driver.close?.();
  }
});

test('watchlist targets expose only active choices and withhold scoped links and credentials', async () => {
  const c = await setup();
  const path = '/api/v1/discussion-targets';
  try {
    assert.equal((await handle(request(path, false), c)).status, 401);
    assert.equal((await handle(request(path + '?tag=private'), c)).status, 400);
    const read = async () => {
      const response = await handle(request(path), c);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const text = await response.text();
      assert.doesNotMatch(text, /TEST_TOKEN|never-expose-me|tokenEnv|connection|description/);
      return JSON.parse(text);
    };
    const result = await read();
    assert.deepEqual(result.links, { source: 'github.com/example/project' });
    assert.deepEqual(result.projects[0].resources, [{ id: 'source', linkAllowed: true }]);
    c.config.resources[0] = {
      id: 'source',
      provider: 'plausible',
      siteId: 'example.invalid',
      connection: 'auth',
      timezone: 'UTC',
      enabled: true,
    };
    const project = c.config.projects[0]!;
    project.resources = [
      {
        resource: 'source',
        allowShared: false,
        scope: { hostname: 'example.invalid' },
        effectiveTo: '2026-10-13',
      },
      { resource: 'source', allowShared: false, effectiveFrom: '2026-10-14' },
    ];
    const scoped = await read();
    assert.deepEqual(scoped.links, {});
    assert.deepEqual(scoped.projects[0].resources, [{ id: 'source', linkAllowed: false }]);
    project.resources[1]!.effectiveFrom = '2026-10-15';
    assert.deepEqual((await read()).projects, []);
    project.resources[1]!.effectiveFrom = '2026-10-14';
    c.config.resources[0]!.enabled = false;
    assert.deepEqual((await read()).projects, []);
  } finally {
    c.store.driver.close?.();
  }
});

test('discussion inbox is authenticated, strictly selected, bounded and isolated by effective project bindings', async () => {
  const c = await setup();
  const root = '/api/v1/discussions?days=2';
  const get = async (query = '') => handle(request(root + query), c);
  try {
    assert.equal((await handle(request(root, false), c)).status, 401);
    for (const bad of [
      '&page=0',
      '&page=5001',
      '&source=bogus',
      '&filter=spam',
      '&source=devto&source=linkedin',
      '&other=all',
      '&project=Bad',
    ])
      assert.equal((await get(bad)).status, 400);
    assert.equal((await get('&project=unknown')).status, 404);
    const empty = await get();
    assert.equal(empty.headers.get('cache-control'), 'no-store');
    assert.deepEqual((await empty.json()).items, []);
    const base = c.config.projects[0]!;
    c.config.projects = [
      {
        ...base,
        id: 'a',
        resources: [{ resource: 'source', allowShared: true, effectiveFrom: '2026-10-13' }],
      },
      {
        ...base,
        id: 'ab',
        resources: [{ resource: 'source', allowShared: true, effectiveTo: '2026-10-12' }],
      },
    ];
    const add = (id: string, date: string, title: string, url?: string) =>
      c.store.addAnnotation({ id, resourceId: 'source', kind: 'note', date, title, url });
    for (let i = 0; i < 22; i++)
      await add(
        'mention:a:' + String(i).padStart(64, '0'),
        '2026-10-13',
        i === 0 ? 'LinkedIn · Page post · Saved file' : 'Bluesky · #example · Saved file',
      );
    const question = 'Stack Overflow · #c++ · No answers · Saved file';
    await add('mention:ab:001', '2026-10-12', question, 'https://stackoverflow.com/questions/7');
    await add(
      'mention:ab:002',
      '2026-10-12',
      question,
      'https://stackoverflow.com/questions/7?unexpected',
    );
    await add('mention:ab:003', '2026-10-12', 'LinkedIn · Promotion · Saved file');
    await add('mention:ab:004', '2026-10-12', 'LinkedIn · Organization mention · Saved file');
    await add('mention:ab:005', '2026-10-13', 'outside mapping');
    await add('mention:a:006', '2026-10-12', 'outside mapping');
    await add('mention:abc:007', '2026-10-12', 'outside mapping');
    await add('note', '2026-10-13', 'outside mapping');
    const read = async (query = '') => {
      const res = await get(query);
      assert.equal(res.status, 200);
      return res.json();
    };
    const first = await read(),
      second = await read('&page=2');
    assert.deepEqual(first.totals, { tracked: 26, projects: 2, unanswered: 1, promotions: 2 });
    assert.equal(first.items.length, 20);
    assert.equal(second.items.length, 6);
    assert.equal(new Set([...first.items, ...second.items].map((p) => p.id)).size, 26);
    assert.doesNotMatch(JSON.stringify([first, second]), /outside mapping/);
    assert.deepEqual((await read('&page=3')).items, []);
    assert.equal(
      (await read('&source=linkedin&filter=exclude-promotions')).items[0].title,
      'LinkedIn · Organization mention · Saved file',
    );
    assert.equal((await read('&project=a&filter=promotions')).matching, 1);
    assert.equal((await read('&project=ab&filter=unanswered')).items[0].projectId, 'ab');
    assert.equal((await read('&project=a&filter=unanswered')).matching, 0);
    for (const [source, label] of [
      ['x', 'X'],
      ['reddit', 'Reddit'],
      ['youtube', 'YouTube'],
    ] as const) {
      await add('mention:a:' + source, '2026-10-13', label + ' · Promotion · Saved file');
      assert.equal((await read('&source=' + source + '&filter=promotions')).matching, 1);
      assert.equal((await read('&source=' + source + '&filter=exclude-promotions')).matching, 0);
    }
    assert.equal((await read('&project=a&filter=promotions')).matching, 4);
    const saved = 'X · Reviewed mention · Replies 0 · Likes 31 · ';
    const entry = async (letter: string, title: string, url: string) =>
      add('mention:a:' + letter.repeat(64), '2026-10-13', title, url);
    await entry('a', saved + 'Reviewed 2026-10-13', 'https://x.com/i/status/1');
    await entry('b', saved + 'Reviewed 2026-10-14', 'https://x.com/i/status/2');
    await entry('c', saved + 'Saved file', 'https://x.com/i/status/3?extra');
    await entry('d', saved + 'Saved file', 'https://www.reddit.com/comments/test/');
    await entry('e', 'X · Promotion · Saved file', 'https://x.com/i/status/4');
    await entry(
      'f',
      'LinkedIn · Page post · Saved file',
      'https://www.linkedin.com/feed/update/urn:li:share:123/',
    );
    const x = await read('&source=x');
    assert.deepEqual(x.items.map((row: { recheck?: unknown }) => row.recheck).filter(Boolean), [
      { earliest: '2026-10-14', counts: { Replies: 0, Likes: 31 } },
      { earliest: '2026-10-13', counts: {} },
    ]);
    assert.doesNotMatch(JSON.stringify(await read('&source=linkedin')), /"recheck"/);
    // Historical gaps and shared resources must not
    // widen membership or duplicate the page and its pre-filter totals.
    c.config.projects[0]!.resources = [
      { resource: 'source', allowShared: true, effectiveTo: '2026-10-11' },
      { resource: 'source', allowShared: true, effectiveFrom: '2026-10-13' },
    ];
    assert.deepEqual((await read('&source=x')).items, x.items);
    assert.equal((await read('&project=a')).totals.tracked, 31);
    assert.doesNotMatch(JSON.stringify(await read('&project=a&page=2')), /outside mapping/);
    c.config.demo = true;
    assert.doesNotMatch(JSON.stringify(await read('&source=x')), /"recheck"|x\.com/);
  } finally {
    c.store.driver.close?.();
  }
});

test('portfolio owner review is authenticated, source-bound and exportable as private Markdown', async () => {
  const c = await setup();
  try {
    assert.equal((await handle(request('/api/v1/review', false), c)).status, 401);
    const api = await handle(request('/api/v1/review?days=2'), c);
    assert.equal(api.status, 200);
    assert.equal(api.headers.get('cache-control'), 'no-store');
    assert.equal(api.headers.get('x-robots-tag'), 'noindex, nofollow');
    const review = await api.json();
    assert.equal(review.schemaVersion, 1);
    assert.deepEqual(review.window, { from: '2026-10-12', to: '2026-10-13' });
    assert.equal(review.projects.length, 1);
    assert.equal(review.projects[0].project.id, 'project');
    assert.ok(review.projects[0].focus.length);
    assert.equal(review.totals.projects, 1);
    const markdown = await handle(request('/api/v1/review?days=2&format=markdown'), c);
    assert.equal(markdown.status, 200);
    assert.match(markdown.headers.get('content-disposition')!, /riscontro-private-owner-review/);
    const body = await markdown.text();
    assert.match(body, /Owner review/i);
    assert.ok(!body.includes('never-expose-me'), 'credentials must never enter the owner review');
  } finally {
    c.store.driver.close?.();
  }
});

test('collection plan focuses resource and group without fetching, publishing or changing dates', async () => {
  const c = await setup();
  try {
    const before = await c.store.runs();
    const result = await handle(
      request('/api/v1/plan?resource=source&group=views&from=2026-10-12&to=2026-10-13'),
      c,
    );
    assert.equal(result.status, 200);
    const data = await result.json();
    assert.equal(data.readOnly, true);
    assert.ok(data.jobs.length > 0);
    assert.ok(
      data.jobs.every(
        (job: { resourceId: string; group: string }) =>
          job.resourceId === 'source' && job.group === 'views',
      ),
    );
    assert.ok(
      data.jobs.every(
        (job: { window: { from: string; to: string } }) =>
          job.window.from >= '2026-10-12' && job.window.to <= '2026-10-13',
      ),
    );
    assert.deepEqual(await c.store.runs(), before);
    assert.equal((await handle(request('/api/v1/plan?resource=unknown'), c)).status, 400);
    assert.equal(
      (await handle(request('/api/v1/plan?resource=source&group=unconfigured'), c)).status,
      400,
    );
  } finally {
    c.store.driver.close?.();
  }
});
