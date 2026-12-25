import { readFile, mkdir, writeFile, copyFile, rm } from 'node:fs/promises';
import { examples } from './example.mjs';
import { chart } from './figure.mjs';
import { explorer } from './discussions.mjs';
import { contentCard, contentExample } from './content.mjs';
import { platformIds, platforms } from '../dist/content/platforms.js';

const read = (file) => readFile(new URL(file, import.meta.url), 'utf8');
const pkg = JSON.parse(await read('../package.json'));
const server = JSON.parse(await read('../server.json'));
const root = pkg.homepage;
const published = JSON.parse(await read('published.json'));
const base = new URL(root).pathname;
const repo = server.repository.url;
const npm = `https://www.npmjs.com/package/${pkg.name}`;
const registry = 'https://registry.modelcontextprotocol.io/?q=riscontro';
const record =
  'https://registry.modelcontextprotocol.io/v0.1/servers/io.github.Ponchia%2Friscontro/versions/latest';
const portfolio = 'https://zeno.observer/projects/riscontro/';
const release = `${pkg.name}@${published.version}`;
const bin = `npx -y ${release}`;
const demo = bin + ' demo --scenario evidence --serve';
const mcp = JSON.stringify(
  { mcpServers: { riscontro: { command: 'npx', args: ['-y', release, 'mcp', '--demo'] } } },
  null,
  2,
);
const out = new URL('../artifacts/riscontro/', import.meta.url);
const reports = await examples();
const esc = (s) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const arrow = '<span aria-hidden="true">↗</span>';
const code = (s) =>
  `<div class="snippet"><button type="button" class="copy" aria-live="polite" hidden>Copy</button><pre><code>${esc(s)}</code></pre></div>`;
const nav = [
  ['', 'Overview'],
  ['content/', 'Content'],
  ['cli/', 'CLI'],
  ['mcp/', 'MCP server'],
  ['release-review/', 'Release review'],
];
const logo = `<a class="brand" href="${base}"><img width="34" height="34" src="${base}mark.svg" alt="">Riscontro</a>`;
const guide = (topic, title, intro, body) =>
  `<article class="guide"><a class="back" href="${base}">← Overview</a><p class="eyebrow">${topic}</p><h1>${title}</h1><p class="lede">${intro}</p>${body}</article>`;
const posts = contentExample();
const home = `<section class="hero">
  <div class="intro">
  <p class="eyebrow">For consultants, teachers and others who publish to win work</p>
  <h1>See which posts <br><em>bring in clients.</em></h1>
  <p class="lede">You publish to win work. Riscontro compares each post with your own usual result, counts the bookings and enquiries that came through its link and suggests one thing to try each week.</p>
  <div class="actions"><a class="button" href="${base}content/">See how it works <span aria-hidden="true">→</span></a><a href="#open-source">I maintain a project <span aria-hidden="true">↓</span></a></div>
  <p class="meta">Private by default <span>·</span> No visitor tracking <span>·</span> Open source</p>
  </div>
  ${contentCard(posts, esc)}
</section>
<section class="audiences"><p class="eyebrow">Who it is for</p><h2>Made for experts. Useful to others.</h2>
<div>
<article><h3>Experts and creators</h3><p>Consultants, teachers, writers and podcasters. Find the posts that beat your usual result, and the ones that led to bookings or enquiries.</p><a href="${base}content/">Compare your posts →</a></article>
<article><h3>Small businesses</h3><p>Practices, studios and shops. Compare weekly visits with bookings, calls or orders. Make one change to the site and check the next full week.</p><a href="${repo}/blob/main/docs/hosted.md">Read the website guide ${arrow}</a></article>
<article><h3>Open-source projects</h3><p>Maintainers and small teams. See GitHub, npm and website activity around a release, with missing days left visible.</p><a href="${base}maintainers/">GitHub, npm and search in one place →</a></article>
</div></section>
<section class="release" id="open-source"><div class="intro"><p class="eyebrow">For maintainers</p><h2>What changed after you shipped?</h2>
<p>In this synthetic project, GitHub views rose from <strong>167 to 266</strong> in the week after a release. npm downloads climbed from <strong>1,483 to 2,155</strong>. Neither tells you how many people adopted the project.</p>
<p>Switch to <strong>Missing days</strong>. Three dates have no observations, so the change stays blank.</p>
<div class="actions"><a class="button" href="${base}cli/">Run the demo <span aria-hidden="true">→</span></a><a href="${base}maintainers/">What it reads and how to set it up <span aria-hidden="true">→</span></a></div></div>
${chart(reports)}</section>
<section class="routes"><p class="eyebrow">Use Riscontro</p><h2>Start with a question.</h2>
<a href="${base}content/"><small>01 / Content</small><span><strong>Which posts did better than usual?</strong>See what is compared, where the counts come from and what stays unknown.</span><span>↗</span></a>
<a href="${base}cli/#setup"><small>02 / Setup</small><span><strong>How do I connect a project?</strong>Build local commands for GitHub, npm, PyPI or Docker Hub.</span><span>↗</span></a>
<a href="${base}mcp/"><small>03 / MCP</small><span><strong>Can my assistant check a finding?</strong>Connect a read-only server and follow the evidence.</span><span>↗</span></a>
<a href="${base}release-review/"><small>04 / Method</small><span><strong>Are these weeks comparable?</strong>Check dates, missing days and source calendars.</span><span>↗</span></a>
<a href="${base}sources/"><small>05 / Sources</small><span><strong>Where did people find the project?</strong>Compare search results, listing views, package downloads and registry pulls.</span><span>↗</span></a>
<a href="${base}discussions/"><small>06 / Preview</small><span><strong>What happened after a social post?</strong>Compare a Bluesky post with a release, then investigate a LinkedIn referral.</span><span>↗</span></a>
</section>
<section class="faq"><p class="eyebrow">Questions</p>
<details open><summary>Can I sign up?</summary><p>Not openly yet. The browser workspace is an invited pilot that an operator runs. You can host it yourself or use the command line today. Both are free and open source.</p></details>
<details><summary>Where does the data live?</summary><p>The command line stores your history in SQLite on your machine. A hosted workspace keeps it on its operator’s server. You choose which accounts to read. Keys you add are encrypted. This public site runs without a visitor tracker.</p></details>
<details><summary>Can I use it for search and AI visibility?</summary><p>Riscontro can read configured Google Search Console and Bing Webmaster reports. Its <a href="${repo}/blob/main/docs/visibility.md">offline benchmark</a> scores answers you supply for mentions, links and citations. Search traffic, citations and visits measure different things.</p></details>
<details><summary>Is this the project formerly called Bronto Pulse?</summary><p>Yes. Zeno Trevisan maintains Riscontro under the MIT license. Switch to <code>@ponchia/riscontro</code> and keep your existing database and configuration. See the <a href="${base}cli/#upgrade">migration steps</a>.</p></details>
</section>`;
const listed = (withCounts) =>
  platformIds
    .filter((id) => platforms[id].counts.length > 0 === withCounts)
    .map((id) => platforms[id]);
const content = guide(
  'For experts and creators',
  'Find out what worked',
  'A post with 600 views can be your best newsletter or your weakest video. Riscontro compares each one with what is usual for you on that platform.',
  `
${contentCard(posts, esc)}
<h2>How a post is compared</h2>
<p>Take the sample above. A typical LinkedIn post by this consultant gets ${Math.round(posts.platforms.find((p) => p.platform === 'linkedin').usual).toLocaleString('en-US')} views. That is the median, so one viral post does not move it much. A post with twice that shows as 2×.</p>
<p>Counts keep growing after you publish. Posts younger than seven days are marked <strong>Too early</strong> and left out. A platform needs four older posts before anything is compared.</p>
<p>Topics and formats need at least three posts each. Here, pricing typically got ${posts.patterns.find((p) => p.name === 'pricing').multiple}× the usual result. That is a reason to write another one. It cannot tell you why people liked it.</p>
<h2>Where the counts come from</h2>
<dl>
${listed(true)
  .map(
    (p) =>
      `<div><dt>${p.label}</dt><dd>${p.counts.join(', ').replace(/^./, (c) => c.toUpperCase())}. Read once a day.</dd></div>`,
  )
  .join('\n')}
<div><dt>${listed(false)
    .map((p) => p.label)
    .join(
      ', ',
    )}</dt><dd>Titles and dates arrive automatically. These platforms do not publish counts, so add them by CSV.</dd></div>
<div><dt>LinkedIn, X, Instagram, newsletters and talks</dt><dd>Type a post in or import a CSV. Import it again later to update the counts.</dd></div>
</dl>
<p>No password is needed for public accounts. Riscontro never posts for you.</p>
<h2>Did it bring in work?</h2>
<p>Make a link for each post that points to your booking page, form or shop. Riscontro counts what arrives through it from Calendly, Cal.com, Typeform, Fillout or Polar. There is no script or cookie on your site, and nobody is followed. You see a number beside the name of the post, never who booked.</p>
<p>Many people never use the link. Ask how they found you, and add those answers as well. You can also enter one weekly total by hand. A busy week and a good post can coincide by chance, so the report never claims that one caused the other.</p>
<h2>One suggestion a week</h2>
<p>A short email brings your result and one thing to try. Answer <strong>Done</strong> or <strong>Not for me</strong> and it does not come back the next week. A topic is suggested only when its lead is too large to put down to luck.</p>
<p>Links, the email and the weekly number need the browser workspace, which you host yourself or join by invitation. The command line compares your posts.</p>
<h2>Try it</h2>
<p>You need Node.js 24.15 or newer. The sample report needs no account.</p>
${code(`npx -y ${release} content --demo`)}
<p>Then follow a public account. Your library stays in <code>.riscontro/content.db</code> on your machine.</p>
${code(`npx -y ${release} content add bluesky name.bsky.social
npx -y ${release} content`)}
<p><a href="${repo}/blob/main/docs/content.md">Accounts, CSV columns and limits ${arrow}</a></p>`,
);
const cli = guide(
  'Command line',
  'Run Riscontro locally',
  'Try the dashboard with synthetic data, then set up a project of your own.',
  `
<h2>1. Open a sample dashboard</h2>
<p>Use Node.js 24.15 or newer. In an empty directory, run the pinned public beta. The first run downloads the package and creates local demo files in <code>.riscontro/</code>.</p>
${code(demo)}
<p>Open the loopback address printed in the terminal and enter the one-session token there. Keep it private. Select <strong>Sense6</strong> to see why different providers report different pageview totals. Press Ctrl+C in the terminal to stop the server.</p>
<h2>2. Inspect a project from the terminal</h2>
<p>From the same directory, read the synthetic database. The example uses explicit paths so the command can’t select a production database by default.</p>
${code(bin + ' brief bronto-ui --days 28 --db .riscontro/demo-evidence.db --config .riscontro/demo-evidence.config.json')}
<p>Read one finding, then look for missing dates and the source calendar before interpreting a trend. <a href="${base}release-review/">See a worked comparison</a>.</p>
<h2 id="setup">3. Set up your own project</h2>
<section id="setup-builder" aria-labelledby="setup" data-install="npm install --save-exact ${release}" hidden>
  <p>Choose public sources to build a project locally in your browser. Enter only public identifiers and keep credentials out of these fields.</p>
  <div class="setup-sheet">
    <div class="setup-tools"><button type="button" data-fill="sample">Load example</button><button type="button" data-fill="clear">Clear</button></div>
    <label>Project ID<input id="project" data-example="riscontro" placeholder="my-library" required></label>
    <fieldset><legend>Add one or more sources</legend>
    <label>npm package<input id="package" data-example="@ponchia/riscontro" placeholder="@scope/package"></label>
    <label>GitHub repository<input id="repository" data-example="Ponchia/riscontro" placeholder="owner/repository"></label>
    <label>PyPI package<input id="pypi" placeholder="package-name"></label>
    <label>Docker Hub image<input id="dockerhub" placeholder="namespace/image"></label>
    </fieldset>
    <div role="status" aria-live="polite"></div>
    <div data-draft hidden>
      <strong data-summary></strong>
      <a data-download download="riscontro.config.json">Download configuration ↓</a>
    </div>
  </div>
  <div data-output hidden>
    <h3>Install and inspect</h3>
    <p>Start in an empty directory. If you downloaded <code>riscontro.config.json</code>, put it there and skip the <code>init</code> line. The file uses anonymous access and contains no credentials. Keep it out of version control.</p>
    <p>Run one line at a time and stop if a command fails. Installation downloads the pinned beta. Validation and planning work offline.</p>
    <div data-init>${code('')}</div>
    <h3>Collect and review</h3>
    <p>Check <code>riscontro.config.json</code> and the plan first. Running the following commands contacts the selected providers, saves observations locally and starts the dashboard.</p>
    <p data-github hidden>GitHub starts with repository counters and releases. Use a shell without <code>GITHUB_TOKEN</code> for public access. Private traffic statistics require separate permission.</p>
    <div data-collect>${code('')}</div>
  </div>
</section>
<div id="setup-example">
<p>In a separate empty directory, install the CLI and create a project for Riscontro itself. The first three CLI commands work offline. Inspect <code>riscontro.config.json</code> and the collection plan before proceeding.</p>
${code(`npm install --save-exact ${release}
npx riscontro init --project riscontro --package @ponchia/riscontro --config riscontro.config.json
npx riscontro validate --config riscontro.config.json
npx riscontro plan --config riscontro.config.json`)}
<p>When ready, fetch the package’s public download counts and read the local brief. A new package may have very little history.</p>
${code('npx riscontro sync --provider npm --config riscontro.config.json --db .riscontro/riscontro.db\nnpx riscontro brief riscontro --config riscontro.config.json --db .riscontro/riscontro.db')}
</div>
<h2 id="upgrade">Moving from Bronto Pulse</h2><p>Keep <code>.pulse/</code>, <code>pulse.config.json</code>, backups and <code>PULSE_*</code> variables. Replace the old package with <code>@ponchia/riscontro</code> and invoke <code>riscontro</code>. Keep separate analytics histories for different npm names.</p>
<p><a href="${repo}/blob/main/docs/quickstart.md">Configuration and permissions ${arrow}</a></p>`,
);
const assistant = guide(
  'Model Context Protocol',
  'Connect a read-only MCP server',
  'Start an in-memory demo over stdio. No account, API keys or existing database are needed.',
  `
<h2>Client configuration</h2>
<p>Install Node.js 24.15 or newer. In an MCP client that accepts <code>mcpServers</code>, merge this entry with your current configuration. Restart the client if needed.</p>
${code(mcp)}
<p>The first run downloads the pinned npm package. <code>mcp --demo</code> then runs locally with synthetic data. There is no public HTTP endpoint. Check the <a href="${registry}">official MCP Registry listing ${arrow}</a>.</p>
<h2>Try a question</h2>
<blockquote>Open the synthetic Bronto UI project. Find its release date. Compare seven days of GitHub views on each side, exclude release day and show the daily observations. What would you check before attributing the change to the release?</blockquote>
<p>The sample uses dates relative to startup. The <a href="${base}release-review/">worked example</a> freezes those dates so you can verify the arithmetic.</p>
<h2>Eight read-only tools</h2>
<dl>${Object.entries({
    list_projects: 'Find project identifiers and labels.',
    get_portfolio_review: 'Choose which project to investigate.',
    get_project_brief: 'Read findings and follow the linked observations.',
    get_release_review: 'Compare completed windows around a release date.',
    get_project_evidence: 'Inspect daily points and source coverage.',
    get_collection_health: 'Check stored outcomes, lag and missing inputs.',
    get_project_map: 'See the declared relationships between resources.',
    get_review_history: 'Reopen saved reviews and their frozen evidence.',
  })
    .map(([name, label]) => `<div><dt><code>${name}</code></dt><dd>${label}</dd></div>`)
    .join('')}</dl>
<h2>Connecting a real database</h2>
<p>Install Riscontro in your project and run this command with an existing database. It prints configuration with absolute paths without editing client settings.</p>
${code('npx riscontro mcp-config --db .riscontro/riscontro.db')}
<p>A connected assistant can read across the entire installation. Its model provider may receive results. Review the client’s data policy before sharing private history, and keep paths and provider credentials out of public configuration.</p>
<p><a href="${repo}/blob/main/docs/agent-review.md">Read the setup and privacy guide ${arrow}</a></p>`,
);
const method = guide(
  'Worked example',
  'Compare two release windows',
  'Use complete days from one source at a time. Leave out release day so a partial day cannot distort either window.',
  `
<h2>Which days count?</h2>
<p>Take a synthetic release on <strong>16 May 2026</strong>. For GitHub views, compare 9–15 May with 17–23 May in UTC. These are two seven-day windows with the same mix of weekdays. Select a metric and open Daily data to check each observation.</p>
${chart(reports)}
<h2>How much changed?</h2>
<p>GitHub views increased by 99. Divide 99 by the earlier total of 167 to get a 59.3% increase. npm downloads rose by 672, or 45.3%. Keep those results separate. A view and a download can come from the same person or from automation.</p>
<p>The <code>get_release_review</code> tool exposes the windows and evidence references. Ask <code>get_project_evidence</code> for the daily points using each reference and the matching series key.</p>
<h2>When is a comparison withheld?</h2>
<p>The missing-days example uses a different project and a comparison date of 27 May. Its first week has 134 GitHub views, but the second week is missing 29–31 May. Four observed dates cannot stand in for seven. A recorded zero would count as an observation.</p>
<p>Riscontro checks the source, scope, units, method and calendar. It withholds changes for unfinished windows or incomplete daily counts. If the earlier total is zero, the absolute change can still be useful, but a percentage change is undefined.</p>
<h2>Did the release cause the increase?</h2>
<p>These observations alone cannot tell you. Check for an announcement, referral spike or collection change on the same dates. Compare with another ordinary week before making a decision.</p>
<p><a href="${base}mcp/">Ask an assistant to check the evidence →</a></p>`,
);

const sources = guide(
  'Source guide',
  'What does a download count?',
  'A chart can appear in search, get a view on Artifact Hub, and be downloaded from GitHub. Each source answers a different question.',
  `
<h2>Trace a Helm chart</h2>
<p>Imagine a release with a chart archive, a signature and a command-line tool. A total across those files would exaggerate chart activity. Give Riscontro the exact chart name to label matching GitHub release assets, including prerelease versions. It keeps one cumulative counter per asset.</p>
<p>If a team instead pulls the chart from an OCI registry, the GitHub file counter misses that pull. Even a recorded download could come from a build pipeline. There is no reliable installation count in these signals.</p>
<h2>Follow each distribution channel</h2>
<dl>
<div><dt>GitHub</dt><dd>Compare daily views and clones, stars, notification subscribers and release files. Traffic requires repository access.</dd></div>
<div><dt>npm</dt><dd>Read daily package totals and a separate last-seven-day snapshot by version. The windows overlap, so adding them double-counts activity.</dd></div>
<div><dt>PyPI Stats</dt><dd>Inspect daily downloads excluding known mirrors. Automated downloads can still be present.</dd></div>
<div><dt>Docker Hub</dt><dd>Check repository pulls across tags and stars at the time of collection.</dd></div>
<div><dt>Artifact Hub</dt><dd>See listing views across versions and current stars for a specific package ID.</dd></div>
</dl>
<h2>Did search visibility change?</h2>
<p>Review clicks and impressions separately for Google Search Console and Bing Webmaster Tools. Google’s AI slice overlaps overall search. Bing crawl counts can help explain missing pages. A crawl, an impression and a click describe different events.</p>
<p>For website activity, connect Cloudflare, Matomo, Plausible or Umami. Match scope, timezone and quality before comparing providers. A separate Sense6 adapter reads project-specific events.</p>
<h2>Who needs a reply?</h2>
<p>Preview public discussions from Bluesky, mastodon.social, Hacker News, DEV Community and Stack Overflow. <a href="${base}discussions/">Explore a synthetic example</a>.</p>
<p>Save <a href="${repo}/blob/main/docs/discussions.md#save-public-posts-and-videos">public links from Reddit, X, YouTube and LinkedIn</a> in a private draft. Filter promotions and compare changes in engagement when you check again.</p>
<h2>Try a read-only review</h2>
<p>Use Node.js 24.15 or newer. The first run downloads the CLI. The example runs in memory with synthetic data.</p>
${code(bin + ' channels bronto-ui --demo')}
<p><a href="${repo}/blob/main/docs/connectors.md">Choose your sources and permissions ${arrow}</a></p>`,
);
const maintainers = guide(
  'For maintainers',
  'GitHub traffic, npm downloads and Search Console in one place',
  'Riscontro is a free, open-source tool that you host yourself. It keeps the daily figures from all three in one SQLite file, so you can see what changed around a release.',
  `
<h2>Why keep your own copy?</h2>
<p>GitHub shows views and clones for the last 14 days. After that they are gone. Riscontro saves each day it reads, so your history grows from the day you start. It cannot bring back GitHub days that were never saved.</p>
<p>The figures also live in three places with three calendars. GitHub and npm count in UTC. Search Console counts in Pacific time. Riscontro shows the calendar of each source and leaves missing days blank instead of drawing a zero.</p>
<h2>See a release in context</h2>
<p>This synthetic project shipped a release on 16 May 2026. The first two charts compare the seven days before with the seven days after. The third holds the comparison back, because days are missing.</p>
${chart(reports)}
<h2>What it reads</h2>
<dl>
<div><dt>GitHub</dt><dd>Stars, forks, watchers and release downloads of a public repository need no key. Daily views, clones and top referrers need a token with <strong>Administration: read</strong> on that repository.</dd></div>
<div><dt>npm</dt><dd>Daily downloads of any public package. No key.</dd></div>
<div><dt>Google Search Console</dt><dd>Daily clicks and impressions, with Google’s AI features as a separate figure. Needs a service account with read access to your property.</dd></div>
<div><dt>Bing Webmaster Tools</dt><dd>Clicks, impressions and crawl counts. Needs an API key.</dd></div>
<div><dt>More sources</dt><dd>PyPI, Docker Hub, Artifact Hub, Matomo, Plausible, Umami and Cloudflare. <a href="${base}sources/">See what each one counts</a>.</dd></div>
</dl>
<h2>Set it up</h2>
<p>You need Node.js 24.15 or newer. Replace the example names with your own. After the install, the commands work offline and only write a configuration file.</p>
${code(`npm install --save-exact ${release}
npx riscontro init --project my-library --package @example/lib --repository example/lib --gsc https://example.org/
npx riscontro validate
npx riscontro plan`)}
<p>Put the Google key in <code>GSC_SERVICE_ACCOUNT_JSON</code>. For views and clones, follow the <a href="${repo}/blob/main/docs/providers.md#github">GitHub permissions ${arrow}</a>. Then collect the sources that are ready and open the dashboard on your machine.</p>
${code('npx riscontro sync --ready-only\nnpx riscontro serve')}
<p>To run it on a server, use the <a href="${repo}/blob/main/docs/self-hosted-compose.md">Docker guide ${arrow}</a>. A coding assistant can read the same data through the <a href="${base}mcp/">read-only MCP server</a>.</p>
<h2>What the figures cannot tell you</h2>
<p>A download can come from a build server, and a view can come from you. Riscontro never adds the sources into one score and never calls them users. It adds no script to your website and follows no visitors.</p>
<p>If you only want GitHub views beyond 14 days, a smaller tool will do. Riscontro is for comparing several sources over the same dates.</p>
<p><a href="${base}release-review/">How two release windows are compared →</a></p>`,
);
const discussions = guide(
  'Source preview · Synthetic data',
  'What happened <em>after the post?</em>',
  'Switch between a Bluesky post and a release three days earlier. Then try a second project with an article and an unanswered question.',
  `<p><a href="#linkedin">Try the LinkedIn walkthrough ↓</a></p>
${await explorer(esc)}
<h2>What can you conclude?</h2>
<p>In the event comparison, each row compares the same source before and after the event. The bars scale separately for each row. A dash means the total is unavailable. The demo clock stops on 5 June 2026.</p>
<p>A rise in downloads can include automated installs. Pageviews and replies measure different activity. These counts cannot tell you which readers installed the package.</p>
<p><a href="${base}release-review/">Check the individual days around the release →</a></p>
<h2>Try it on your machine</h2>
<p>You need Node.js 24.15 or newer. In an empty directory, run the demo with synthetic data.</p>
${code(`npx -y ${release} demo --serve`)}
<p>Open <strong>Bronto UI → Public discussions → Compare activity</strong>. Try 28 days to see what happens when the history runs out. In <strong>Bronto Annotations</strong>, choose <strong>Show unanswered only</strong>.</p>
<p>For LinkedIn, open <strong>Discussions → Prepare posts for import</strong> in your private dashboard. <a href="${repo}/blob/main/docs/discussions.md#update-comment-and-reaction-counts">Compare a later manual check ${arrow}</a> with the saved counts. Riscontro reads a reviewed file and never signs in to LinkedIn.</p>
<p><a href="${repo}/blob/main/docs/discussions.md">Set up a private watchlist ${arrow}</a> for public tags, account mentions and links. Review the search terms first. Live searches send them to the provider.</p>`,
);
const pages = [
  [
    '',
    'Riscontro — See which posts bring in clients',
    'Compare each post with your usual result and count the bookings and enquiries that came through its link. No visitor tracking, open source and free to host yourself.',
    home,
  ],
  [
    'content/',
    'Which posts worked? Compare YouTube, LinkedIn and newsletters — Riscontro',
    'Compare every video, post, article and newsletter with your own usual result on the same platform. See which counts are public and which you add by CSV.',
    content,
  ],
  [
    'sources/',
    'Helm, npm, PyPI and Docker Hub metrics — Riscontro',
    'Understand GitHub release asset downloads, Artifact Hub views, npm version counts, PyPI Stats, Docker Hub pulls and search visibility.',
    sources,
  ],
  [
    'cli/',
    'Riscontro CLI — Install and run the local analytics demo',
    'Run Riscontro with Node.js, explore a synthetic project dashboard, collect public npm downloads and migrate from Bronto Pulse.',
    cli,
  ],
  [
    'mcp/',
    'Riscontro MCP server — Local setup and read-only tools',
    'Copy a working stdio configuration, try eight read-only analytics tools with synthetic data and learn what a connected MCP client can access.',
    assistant,
  ],
  [
    'release-review/',
    'How to compare GitHub views and npm downloads after a release — Riscontro',
    'Follow a seven-day release comparison, check the daily figures and see when missing data makes a percentage change unreliable.',
    method,
  ],
  [
    'maintainers/',
    'GitHub traffic, npm downloads and Search Console in one place — Riscontro',
    'Keep GitHub views and clones for longer than 14 days, next to npm downloads and Google Search Console clicks. Open source and self-hosted, with SQLite.',
    maintainers,
  ],
  [
    'discussions/',
    'Compare social posts and releases with project activity — Riscontro',
    'Explore synthetic GitHub, npm and website activity around a Bluesky post and a release. Find missing evidence and an unanswered Stack Overflow question.',
    discussions,
  ],
];
const software = {
  '@type': 'SoftwareApplication',
  '@id': root + '#software',
  name: 'Riscontro',
  alternateName: 'Bronto Pulse',
  url: root,
  description: pages[0][2],
  softwareVersion: published.version,
  operatingSystem: 'Cross-platform',
  runtimePlatform: 'Node.js >=24.15.0',
  applicationCategory: 'BusinessApplication',
  license: repo + '/blob/main/LICENSE',
  author: { '@id': 'https://zeno.observer/#person' },
  sameAs: [repo, npm, record],
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
};
const links = pages.map(([slug, title]) => `- [${title}](${root}${slug})`).join('\n');
function render([slug, title, description, content]) {
  const url = root + slug;
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Person',
        '@id': 'https://zeno.observer/#person',
        name: 'Zeno Trevisan',
        url: 'https://zeno.observer/',
        sameAs: ['https://github.com/Ponchia'],
      },
      { '@type': 'WebSite', '@id': root + '#website', url: root, name: 'Riscontro' },
      software,
      {
        '@type': 'WebPage',
        '@id': url + '#webpage',
        name: title,
        url,
        description,
        inLanguage: 'en',
        isPartOf: { '@id': root + '#website' },
        about: { '@id': software['@id'] },
      },
    ],
  };
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 ${slug === '' ? '<meta name="google-site-verification" content="K-8YGp9NUB6sXf1b_h5diuvu-4erVujloeH4wL1kGfg" /><meta name="msvalidate.01" content="EBC08C0B8715398795FFEDE55C8375CA">' : ''}
 <title>${esc(title)}</title><meta name="description" content="${esc(description)}"><link rel="canonical" href="${url}">
 <meta property="og:url" content="${url}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:type" content="website"><meta property="og:site_name" content="Riscontro">
 <meta property="og:image" content="${root}social.png"><meta property="og:image:alt" content="Riscontro — see which of your posts, pages and releases worked."><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">
 <link rel="icon" href="${base}mark.svg"><link rel="stylesheet" href="${base}style.css"><link rel="sitemap" href="${base}sitemap.xml" type="application/xml">
 <script type="application/ld+json">${JSON.stringify(schema).replaceAll('<', '\\u003c')}</script>
 <script defer src="${base}controls.js"></script>${slug === 'cli/' ? `<script type="module" src="${base}setup.js"></script>` : ''}</head><body>
 <a href="#content" class="skip">Skip to content</a>
 <header class="wrap">${logo}<nav aria-label="Main">${nav.map(([path, label]) => `<a ${path === slug ? 'aria-current="page" ' : ''}href="${base}${path}">${label}</a>`).join('')}</nav><a class="source" href="${repo}">GitHub ${arrow}</a></header>
 <main id="content" class="wrap">${content}</main>
 <footer class="wrap">${logo}<span>By <a href="${portfolio}">Zeno Trevisan</a> · <a href="${repo}/blob/main/LICENSE">MIT</a></span><nav aria-label="Resources"><a href="${npm}">npm</a><a href="${registry}">MCP Registry</a><a href="${repo}/tree/main/docs">Docs</a><a href="${repo}/issues">Issues</a></nav></footer>
 </body></html>`;
}
await rm(out, { recursive: true, force: true });
for (const page of pages) {
  await mkdir(new URL(page[0], out), { recursive: true });
  await writeFile(new URL(page[0] + 'index.html', out), render(page));
}
for (const name of ['style.css', 'mark.svg', 'social.png', 'controls.js', 'setup.js'])
  await copyFile(new URL(name, import.meta.url), new URL(name, out));
await writeFile(
  new URL('sitemap.xml', out),
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages.map(([slug]) => `<url><loc>${root}${slug}</loc></url>`).join('')}</urlset>`,
);
await writeFile(
  new URL('llms.txt', out),
  `# Riscontro

> ${pages[0][2]}

## Guides
${links}

## Sources
- [GitHub](${repo})
- [npm](${npm})
- [MCP Registry](${record})
- [Maintainer](${portfolio})

The public examples use synthetic data. No visitor counts or deployment credentials are published here.
`,
);
console.log(`Built ${pages.length} static Riscontro pages from synthetic SQLite evidence.`);
