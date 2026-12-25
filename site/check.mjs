import assert from 'node:assert/strict';
import { readFile, readdir, lstat } from 'node:fs/promises';
import { examples } from './example.mjs';
import { contentExample } from './content.mjs';
import { parseConfig } from '../dist/config.js';
import { jobs } from '../dist/sync.js';
const dir = new URL('../artifacts/riscontro/', import.meta.url);
const read = (name) => readFile(new URL(name, dir), 'utf8');
const pkg = JSON.parse(await read('../../package.json'));
const server = JSON.parse(await read('../../server.json'));
const { version } = JSON.parse(await read('../../site/published.json'));
const { setupPlan } = await import(new URL('setup.js', dir));
const project = 'sample-lib';
const plan = setupPlan({
  project,
  package: '@example/lib',
  repository: 'example/lib',
  pypi: 'example-lib',
  dockerhub: 'example/lib',
});
assert.equal(
  plan.setup.split('\n')[0],
  'npx --no-install riscontro init --project sample-lib --package @example/lib --repository example/lib --pypi example-lib --dockerhub example/lib --config riscontro.config.json',
);
assert.equal(
  plan.collect.split('\n')[1],
  'npx --no-install riscontro channels sample-lib --config riscontro.config.json --db .riscontro/riscontro.db',
);
for (const line of plan.setup.split('\n'))
  assert.ok(line.endsWith(' --config riscontro.config.json'));
for (const line of plan.collect.split('\n'))
  assert.ok(line.endsWith(' --config riscontro.config.json --db .riscontro/riscontro.db'));
assert.equal(plan.summary, '2 daily series · 3 snapshots');
const draft = parseConfig(JSON.parse(JSON.stringify(plan.config)));
assert.deepEqual(draft.connections, []);
assert.deepEqual(
  jobs(draft).map(({ resource, group }) => [resource.provider, group]),
  [
    ['npm', 'downloads'],
    ['github', 'repository'],
    ['github', 'releases'],
    ['pypi', 'downloads'],
    ['dockerhub', 'repository'],
  ],
);
assert.deepEqual(
  draft.projects[0].resources.map((binding) => binding.resource),
  draft.resources.map((resource) => resource.id),
);
assert.ok(
  (await read('cli/index.html')).includes('data-download download="riscontro.config.json"'),
);
assert.ok(setupPlan({ project }).error);
assert.equal(setupPlan({ project, repository: 'example/lib' }).daily, false);
for (const bad of [
  '--db',
  'a b',
  'a\nb',
  'a;echo',
  'a$HOME',
  'https://example.org',
  '../invalid',
]) {
  for (const field of ['package', 'repository', 'dockerhub', 'pypi', 'project']) {
    assert.ok(setupPlan({ project, package: 'valid', [field]: bad }).error);
  }
}
assert.ok(
  (await read('cli/index.html')).includes(
    'data-install="npm install --save-exact @ponchia/riscontro@' + version + '"',
  ),
);
// Source and server versions can advance before npm and the MCP Registry do.
for (const path of ['docs/quickstart.md', 'docs/agent-review.md']) {
  const guide = await read('../../' + path);
  const pins = [...guide.matchAll(/@ponchia\/riscontro@([\w.+-]+)/g)].map((match) => match[1]);
  assert.deepEqual([...new Set(pins)], [version], path + ' must pin the verified npm release');
}
// npm shows the README of the version it belongs to, so a pin there would always
// name the version before. Without one, npm installs the newest beta.
assert.doesNotMatch(await read('../../README.md'), /@ponchia\/riscontro@/);
const root = 'https://docs.zeno.observer/riscontro/';
assert.equal(pkg.homepage, root);
assert.equal(server.websiteUrl, root + 'mcp/');
const routes = [
  '',
  'content/',
  'sources/',
  'cli/',
  'mcp/',
  'release-review/',
  'maintainers/',
  'discussions/',
];
const canonical = routes.map((page) => root + page);
const files = routes
  .map((route) => route + 'index.html')
  .concat([
    'style.css',
    'social.png',
    'mark.svg',
    'controls.js',
    'setup.js',
    'llms.txt',
    'sitemap.xml',
  ]);
for (const path of await readdir(dir, { recursive: true })) {
  const stat = await lstat(new URL(path, dir));
  if (!stat.isDirectory()) assert.ok(stat.isFile() && files.includes(path), path);
}
for (const path of files) assert.ok((await lstat(new URL(path, dir))).size > 0);
const png = await readFile(new URL('social.png', dir));
assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
const sitemap = await read('sitemap.xml');
assert.deepEqual(
  [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]),
  canonical,
);
const titles = new Set(),
  descriptions = new Set();
for (const slug of routes) {
  const html = await read(slug + 'index.html');
  const url = root + slug;
  assert.equal(html.match(/<h1>/g)?.length, 1);
  for (const name of ['google-site-verification', 'msvalidate.01']) {
    assert.equal(html.split(`<meta name="${name}" content="`).length - 1, slug === '' ? 1 : 0);
  }
  assert.ok(html.includes('rel="canonical" href="' + url + '"'));
  assert.ok(html.includes('property="og:url" content="' + url + '"'));
  assert.ok(html.includes('property="og:image" content="' + root + 'social.png"'));
  assert.doesNotMatch(
    html,
    /noindex|localhost|127\.0\.0\.1|api\/v1\/|https?:\/\/[^/ ]*\.brontolotto\.observer/i,
  );
  const structured = JSON.parse(
    html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1],
  )['@graph'];
  const page = structured.find((n) => n['@type'] === 'WebPage');
  const tool = structured.find((n) => n['@type'] === 'SoftwareApplication');
  assert.equal(page.url, url);
  assert.equal(page.about['@id'], root + '#software');
  assert.equal(tool['@id'], page.about['@id']);
  assert.equal(tool.softwareVersion, version);
  assert.ok(html.includes('<title>' + page.name + '</title>'));
  assert.ok(html.includes('name="description" content="' + page.description + '"'));
  titles.add(page.name);
  descriptions.add(page.description);
  for (const [, attr, link] of html.matchAll(/ (href|src)="(.*?)"/g)) {
    const target = new URL(link, url);
    if (attr === 'src') assert.equal(target.origin, new URL(root).origin);
    if (target.origin !== new URL(root).origin) continue;
    assert.ok(target.href.startsWith(root), link);
    const local = target.pathname.slice(new URL(root).pathname.length);
    assert.ok(files.includes(local) || routes.includes(local), link);
  }
  assert.ok((await read('llms.txt')).includes('(' + url + ')'));
}
assert.equal(titles.size, routes.length);
assert.equal(descriptions.size, routes.length);
const sample = contentExample();
assert.deepEqual(sample.best.map((p) => [p.title, p.multiple]).slice(0, 2), [
  ['Day rate or fixed fee?', 2.8],
  ['How I raised my prices', 2.3],
]);
assert.ok(!sample.best.some((p) => p.title === 'What I check before signing'));
for (const [page, command] of [
  ['content', 'content --demo'],
  ['discussions', 'demo --serve'],
])
  assert.ok(
    (await read(`${page}/index.html`)).includes(`npx -y @ponchia/riscontro@${version} ${command}`),
  );
const demo = await examples();
assert.deepEqual(
  demo.map((x) => [x.before.value, x.after.value, x.delta]),
  [
    [167, 266, 99],
    [1483, 2155, 672],
    [134, null, null],
  ],
);
const discussionPage = await read('discussions/index.html');
const events = [
  ...discussionPage.matchAll(/<section id="event-(\d)" class="event">([\s\S]*?)<\/section>/g),
];
assert.deepEqual(
  events.map(([, id]) => id),
  ['0', '1', '2', '3'],
);
for (const [, id] of events) assert.ok(discussionPage.includes(`aria-controls="event-${id}"`));
const [post, launch, article, question] = events.map((m) =>
  m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '),
);
assert.match(post, /Bluesky .*12–18 May .*20–26 May .*npm downloads 1,685 2,198 \+513 \+30\.4%/);
assert.match(post, /GitHub views 196 266 \+70 .*Cloudflare pageviews 376 455 \+79/);
assert.match(launch, /v0\.3\.0 release .*npm downloads 1,483 2,155 \+672/);
assert.match(article, /GitHub views 134 — Withheld .*Cloudflare pageviews 91 — Withheld/);
assert.match(question, /Unanswered .*Stack Overflow .*Withheld .*window has not ended/);
assert.match(discussionPage, /href="#linkedin"/);
for (const step of ['find', 'post', 'check']) {
  assert.ok(discussionPage.includes(`aria-controls="referral-${step}"`));
  assert.ok(discussionPage.includes(`<article id="referral-${step}">`));
}
assert.match(discussionPage, /GitHub top ten · 22 May – 4 Jun 2026/);
assert.match(discussionPage, /7 views from LinkedIn/);
assert.match(discussionPage, /2 comments · 14 reactions/);
assert.ok(discussionPage.includes('Comments 2 → 5 (+3)'));
assert.ok(discussionPage.includes('Reactions 14 → 23 (+9)'));
assert.doesNotMatch(discussionPage, /urn:li:|linkedin\.com|12345/);
assert.doesNotMatch(discussionPage, /mention:|https:\/\/bsky\.app/);
const html = await read('mcp/index.html');
const config = JSON.parse(
  html.match(/<pre><code>(.*?)<\/code><\/pre>/s)[1].replaceAll('&quot;', '"'),
);
assert.deepEqual(config.mcpServers.riscontro, {
  command: 'npx',
  args: [
    '-y',
    pkg.name + '@' + version,
    ...server.packages[0].packageArguments.map((p) => p.value),
  ],
});
console.log(
  'Verified public files, links, canonical and social metadata, structured data, sitemap, MCP launch and release evidence.',
);
