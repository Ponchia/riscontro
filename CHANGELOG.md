# Changelog

## Unreleased

- Correct the folder in the command-line guide on the website. Its second command
  failed, because the demo has written to `.riscontro/` since beta.7.

## 0.2.0-beta.8 — Count what your posts bring in, from more services

Of the new services, Tally and Open Collective were tested with real data. Stripe
Payment Links were tested in a Stripe test account. The others have only seen
made-up answers so far. See [which integrations are tested](docs/integrations.md).

- See which posts led to SavvyCal bookings, Luma registrations, Tally and Jotform
  answers, and orders through Stripe Payment Links or Paddle.
- Count bookings from SavvyCal and TidyCal, registrations from Luma, course
  sales from Teachable and contributions from Open Collective. Open Collective
  needs only the address of the public page.
- Count new payments from Ko-fi, Buy Me a Coffee and Payhip when they happen.
  Renewals and refunds are counted apart. The workspace must be reachable from
  the internet for this.
- Count sales or bookings per week from a file you download from Ko-fi, Patreon,
  Etsy, Shopify, PayPal or a booking tool. Your browser reads the file and sends
  weekly totals only.
- Credit posts from that file too, when it holds the names of your links. Only
  those names and their daily counts are sent.
- See beside each post how many bookings, enquiries or orders came through its link.
  Riscontro recognises your links in posts whose text is public. For the others, you
  choose the post once.
- Count links you shared before, under the campaign name they already have. The
  link stays the same, and the results of the last four weeks appear in minutes.
- Test a link before you rely on it. Open its test link, book or answer once, and
  Riscontro tells you whether the name came back. The test is never counted.
- Say how many bookings, orders or enquiries came through a link, without one, or
  could not be checked. A link that was never checked shows a dash, not zero.
- After you choose **Done**, make the link for the next post in one step. Riscontro
  compares both links over the same number of days, once the new one is a week old.
- See which topics and formats brought results, not only which got the most views.
- Look back over 13 weeks on Home. Riscontro says when the difference to the 13
  weeks before is small enough to be chance.
- Copy or download a short review of your results and posts to send to somebody.
  You can change the text first.
- Get the weekly summary, its suggestions and the number page in Spanish or
  Portuguese too. Choose the language under **Settings**.
- Record AI answers in any language. Before, a question had to be in English,
  Italian or Spanish, and a name directly beside Japanese, Chinese, Korean or Thai
  text was not counted.
- Read how GitHub traffic, npm downloads and Search Console fit together, on a new
  website page for maintainers with the commands to set it up.
- Publish each beta directly as the npm version `latest`, so that the package page
  can show the README.
- Collect the activity counts of Illusioni, the new Sense6 experiment.
- Never give a new post the results of a deleted link with the same name.
- Show a clear message when the workspace cannot read the server's reply.
  If you were saving a change, check whether it went through before trying again.
- Return keyboard focus to the email address when you choose **Change email or
  resend** during sign-in.

## 0.2.0-beta.7 — Which posts bring in clients

- Get a shorter weekly email as an expert or creator: one result, one suggestion
  and one link. The link opens a page where you enter the week's number with
  one tap, without signing in. In English, Italian, German and French.
- Get one suggestion a week, and answer it with Done or Not for me. It does not
  come back the next week, and a week after Done you see how later posts did.
- Suggest a topic, format or weekday only when its lead is too large to put down
  to chance. Weaker ones are listed as such.
- See which posts led to bookings, orders or enquiries. Make a link for each
  post and count what arrives through it from Calendly, Cal.com, Typeform,
  Fillout or Polar, without a script on your site. Add what people say when you
  ask how they found you.
- Show Matomo visits from search engines, social networks and AI assistants, not
  only from other websites. Search keywords are never collected.
- Compare each post, video, article, episode or newsletter with your usual
  result on the same platform. Follow public YouTube, Bluesky, Mastodon, DEV,
  Hacker News, Substack, Medium and podcast accounts. Add LinkedIn,
  Instagram, newsletters and others by form or CSV. See
  [compare what you publish](docs/content.md).
- Publish an optional results page for clients and sponsors. Choose the
  platforms and numbers it shows, preview it, and turn it off at any time.
- Follow an account after importing its posts without storing them twice.
- Compare new posts by their first seven days, so older posts have no head
  start. From day two, show how a new post does against others at the same age.
- Read Buttondown opens and clicks for keys made with its current API version.
- Import a file correctly when a caption names a date or a version number. Such
  text could swap the day and month of every post, or refuse a clear file.
- Say which services create an API key only on a paid plan, before you connect them.
- Say for every integration whether it was tested with a real account, in the
  docs, in `riscontro integrations` and beside each service you connect.
- Name a strong weekday only when its posts span three different dates.
- Read the newest post of an RSS 1.0 feed. It was left out before.
- Read new YouTube channels before their own feed fills, and show a channel by
  its name.
- Read the posts file that TikTok Studio downloads, as a spreadsheet or CSV.
- Follow any website, blog or podcast that has a public feed. Enter its address
  and Riscontro finds the feed.
- Add an Expert or creator workspace that shows weekly enquiries, bookings
  or signups beside what you published.
- Start with less as an expert or creator. **Home** asks for last week's number,
  hides empty charts and tables, and leaves out pages about websites and packages.
  Choose the weekly email during setup.
- Let owners connect Google Analytics, Plausible, Umami Cloud, Stripe,
  Mailchimp and Slack themselves. Keys are tested once and stored encrypted.
- Run the hosted workspace in a container: choose its listening address and
  send mail through an authenticated TLS account.
- Run a pilot with experts and creators. An operator can turn on a record of the
  days people come back, which the workspace discloses, and read it with
  `node dist/hosted/pilot.js`. See [run a creator pilot](docs/creator-pilot.md).
- Group the hosted workspace into Home, Content, Sources and Settings, with
  page addresses that work with the browser's back button.
- Start `brief` and project pages with the numbers. Include a first snapshot
  taken after the reporting period, with its own date.
- Create GitHub configurations without a token and collect 30 days, so the
  first report has data. Add `riscontro help COMMAND` and spelling suggestions.
- Use one logo across the site, the dashboard and the hosted workspace.

- Keep all 52 completed reporting weeks available throughout the week.
  Show missing dates in Trends and Acquisition. Preview manual or CSV
  additions without replacing any saved reading.
- Read all mapped weeks with one query per measure. Extend workspace
  downloads beyond 25,000 readings and reject oversized archives before
  returning partial data.

- Compare campaign results, GA4 channels and Google Business Profile
  locations. Review a weekly suggestion in English, Italian, German or
  French, pin a measure and download a comparison with coverage.
- Import dated channel, campaign and location CSVs and saved Business
  Profile daily JSON. The browser sends only normalized readings. Daily
  import reviews now return smaller responses and check for conflicting
  changes inside the write transaction.

- Add an owner portfolio, pinned measures and weekly comparisons across
  up to 52 weeks. Show two series around releases, website changes and
  milestones. Export weekly readings with coverage and provisional status.
- Let hosted maintainers preview saved npm or PyPI downloads in the browser.
  Confirm only new dates and block conflicting files or stale previews.

- Count verified Netlify form enquiries in the browser. Download just the
  counts or review and import them by reporting day and time zone.
- Share public GitHub response and package dependent reports across
  matching workspaces. Count HTTP attempts, keep blocked jobs in order
  and show when connections can check again.

- Expand the hosted pilot with daily imports, goal tracking, page-level
  search recommendations, Google consent, analytics history, campaign
  links and reviewed website audits. Compare longer periods and read
  weekly website summaries in English, Italian, French or German.
- Pair projects with websites. Review GitHub response waits, package
  dependents, sponsorships, booking activity, newsletter results,
  payments and candidate LinkedIn and YouTube mentions.
- Add opt-in daily notices, account controls, guest summaries, workspace
  exports and a deletion workflow. Registration and subscription billing
  stay off until configured. See [hosted setup](docs/hosted-sources.md).

- Skip hourly checks for idle manual websites. Wake for search, a weekly
  review or a retry, and avoid rebuilding a review that was already sent.

- Let invited website owners turn on daily Search Console imports for
  their exact site. Fill gaps in the last 12 complete weeks while
  preserving saved counts. Compare traffic to up to three dedicated
  pages using the existing Cloudflare connection.

- Suggest website improvements from page views, search visibility, local
  listing clicks and business outcomes. Record one change at a time,
  review the first full week afterward and keep up to 12 completed results.
  Add search and listing counts through a check-in or a CSV.

- Add an optional hosted pilot with passwordless invitations, separate
  workspaces, public project collection, Cloudflare Web Analytics and
  opt-in email reviews. Website owners can compare visits and business
  results, record a change and download up to 52 weeks in a browser.
- Preview weekly or daily website CSVs, fill missing values without replacing
  saved totals and track a weekly target. Compare the latest four weeks with
  the preceding four in the dashboard and opt-in review email.

- Set up a workspace and public competitor in the dashboard. Use the Impact
  timeline for dated engagement, campaign comparisons, public benchmarks
  and evidence-based alerts. Private portable exports include saved
  campaigns and the latest 90 dated engagement readings per discussion.
- Run the opt-in SQLite monitor for recurring mention checks, due metric
  collection, private alerts and automatic weekly Markdown reviews.

- Build a private watchlist in Discussions. See which searches share
  requests across projects and edit a saved file with its ignore rules. The demo
  supports offline plans and still refuses live searches.

- Fix the shared dashboard rehearsal on new Riscontro installations.
  Its optional discussion workload verifies that another installation
  refuses the session and measures inbox response size and latency.

- Reduce the work needed to filter discussions on projects with many
  resources. One inbox request now shares its results between totals
  and pagination.

- Start a count check on a saved post in Discussions. See net changes
  and download a private update for that post without retyping the link.

- Save Reddit threads, X posts, YouTube videos and LinkedIn posts in one
  reviewed file. Use `mentions --source reviewed` to preview changes
  locally. The inbox filters promotions across all four networks.

- Compare LinkedIn comments and reactions with a later manual check.
  Supply `--observed-on` to preview a net change before applying it.
  Undated files retain their original import behavior.

- Use `RISCONTRO_API_TOKEN` for the dashboard and `RISCONTRO_*` path
  settings for the review plugin. Existing dashboard credentials and
  complete legacy plugin settings remain supported.

- Library errors use `RiscontroError`. The previous `PulseError` export
  points to the same constructor for existing `instanceof` checks.

- Fresh source installations use `riscontro.config.json` and
  `.riscontro/riscontro.db`. The starter project is now `riscontro`.
  Existing local files are detected in place. For older managed pilots,
  set `RISCONTRO_PILOT_LAYOUT=pulse` when upgrading the Compose template.

- Spot social referrals even without a tracked post. Project briefings
  show dated GitHub, Cloudflare and Matomo readings separately. The
  evidence demo includes a LinkedIn example.

- Prepare public LinkedIn posts in the private discussion inbox. Download
  cleaned links and optional counts, then preview the import with the CLI.

- Add `--changes` to an online watchlist check to see a private shortlist
  of new posts and changing conversations. Use project-specific `ignore`
  IDs to keep unwanted matches out of future updates.

- Review discussions across projects in one private inbox. Narrow the
  list by project, source, unanswered questions or LinkedIn promotions.
  Jump to a specific post to compare project activity around its date.

- Import public LinkedIn posts from reviewed links or authorized Posts API
  files. Compare activity around a post and see how many tracked LinkedIn
  entries are Page posts or promotions in project briefs.

- Group tracked posts by source in project briefings and MCP. Highlight
  questions that need an answer. Individual matches now appear in the
  project report instead of the brief’s annotation list.

- Load portfolio cards without transferring individual discussions or
  detailed evidence. Export a full report for the displayed dates on demand.

- Find public posts tagged on mastodon.social, compare replies, favourites
  and boosts on refresh, and include local hashtags in watchlists.

- Explore synthetic activity around a release, a Bluesky post, a DEV article
  and a Stack Overflow question on the public discussions page.

- Discover tagged DEV Community articles and Stack Overflow questions
  from saved responses or public searches. Filter questions with no
  answers in the dashboard and see their count in private reviews.

- Compare public discussion counts on refresh. See which posts gained
  replies and which questions went from zero answers to at least one.
  Watchlist summaries report counts without exposing links.

- Check a saved discussion watchlist within a fixed request limit. Share
  identical public searches inside one installation. Find active discussions
  from project cards, the owner review and weekly or monthly digests.

- Preview and track Bluesky mentions, hashtags and public project links
  alongside Hacker News stories with `mentions`. Compare activity around a
  post in the private dashboard and check for nearby releases.

- Prepare private dated CSV templates and import daily counts for six sources.
  Preview missing date ranges and use `--fail-on-conflict` to block the whole
  file when a published day differs. Stage large publications in smaller
  memory allocations.

- Reuse a project index when several reports read the same captured
  discussion timeline. Preserve the order of ordinary notes and releases.

- Preview and fill gaps from daily Plausible, Umami and Matomo aggregate
  files. Generate a private `history-template` and review matching and
  differing dates before import.
- Allow operators to reuse matching anonymous responses within a single
  collection round using `sharePublicReads`. Count provider calls and
  reused responses separately.

- Reduce local SQLite commits for small refreshes and keep request charges
  durable in a shared write-ahead log.
- Measure database space and preview bounded cleanup with `compact-batch`.
  Rehearse a year of mixed sources and another 90 days of growth with
  `npm run bench:storage`.

- Download an anonymous public project configuration from the setup guide.
- Preview and run public refreshes with `collect-batch`. Apply daily limits
  across owners and providers, respect provider pauses and fetch incremental
  npm dates. Rehearse with `npm run bench:collection -- 100`.

- Prepare private installations and serve multiple owner dashboards through
  one loopback process with explicit HTTPS origins and bounded read access.
  Reload routes and rotate an individual owner's dashboard key.
- Filter collection jobs by those needing attention, see provider retry
  times and read the complete status on a phone. Shared dashboards report
  external collector access as unknown.
- Exercise the local HTTPS path with `npm run bench:pilot -- 100`.

- Preview and fill unpublished days from saved GitHub traffic, npm and PyPI
  Stats files. Collect earlier dates one job at a time with `history-next`,
  including opted-in Plausible and Umami sources.
- Batch large portfolio reads and release detailed series as owner reviews
  progress. Use `digest-batch` to process up to 100 private installations
  sequentially. Measure the synthetic workloads with `npm run bench:small`.

- Generate setup commands for public sources in the browser.
- Select the last completed week or month in Owner review and create
  private Markdown reports with `digest weekly` or `digest monthly`.
  Add `--compact` for a shorter review with one next check per project.
- Add a separate Compose pilot template, an offline review job and
  synthetic installation isolation and recovery checks.

- Show which configured sources lack metrics for the selected dates. Open
  their collection health or plan directly from the project card. Empty
  projects now show unavailable coverage.

- Review a release in the private project dashboard. Compare observed daily
  counts, inspect the two periods, download a private text summary and
  set a calendar follow-up for unfinished windows.
- Keep missing periods from duplicating series in release reviews. Withhold
  comparisons when multiple calendar or mapping segments share a key.

- Compare completed periods with `channels --compare` and choose a historical
  cutoff with `--to YYYY-MM-DD`. The report explains withheld changes.
- Keep the last observed counters for other npm versions and GitHub release
  assets when only some counters refresh today.
- Read the documentation at <https://docs.zeno.observer/riscontro/>. Paths stay
  the same, and the old `ponchia.github.io` addresses redirect.

## 0.2.0-beta.6 — Matomo event reporting

- Accept archived Matomo event counts encoded as decimal strings while
  retaining the same range and integer checks.
- Include explicitly allowed Matomo event actions in project breakdowns
  when event collection is enabled.
- Update the MCP server dependency to 2.5.0.

## 0.2.0-beta.5 — Distribution and search

- Add Artifact Hub listing views and stars, Docker Hub pulls and stars, and
  daily PyPI Stats downloads excluding known mirrors.
- Show GitHub watchers separately from stars, label configured Helm archives
  and optionally collect npm downloads by version.
- Use `init` for Google Search Console, its optional AI scope, and Bing search
  and crawl statistics. Review observed days and current counters with `channels`.

- Compare complete before/after windows from the CLI with `release-review`.
  The in-memory demo needs no database file or provider credentials.
- Add the [public guides](https://ponchia.github.io/riscontro/), an interactive
  release example built from synthetic data, and updated package metadata.

## 0.2.0-beta.4 — Riscontro

- Install `@ponchia/riscontro` and use the `riscontro` command. The new
  package keeps existing configuration, SQLite data, backups, environment
  names and HTTP clients compatible. Previous releases of `@ponchia/pulse`
  remain separate packages.
- Start the synthetic MCP demo in memory, generate client settings for
  local data, or initialize a single project from npm and GitHub identifiers.
- Follow compact findings to exact evidence. Compare observed daily counts
  before and after a release with a separate reason for each withheld delta.
- Include the local plugin, client launcher, review skill and MCP Registry
  manifest. Verify the installed archive with an isolated MCP client.
- Read Matomo aggregates and Bing Webmaster reports alongside existing
  sources, keeping native reporting calendars separate.

- Add opt-in Google generative AI Search Console resources with separate source
  identities, finalized totals and page breakdowns. Preserve overall history,
  explicit zeros and missing data; omit unavailable position/query metrics and
  warn that AI performance is a subset of overall search.

- Add bounded read-only MCP tools for project reviews, exact evidence, collection
  health and resource relationships, with local stdio and authenticated hosted
  transports. Include a source plugin and review skill for Codex and Claude.
- Save explicit project conclusions with verified frozen evidence, optional action
  links and follow-up records. Read saved history and selected URL inspections in
  the dashboard; reopen frozen evidence through private saved-review links, with
  explicit navigation to preceding reviews or current evidence for the same dates.
  Include review records in bounded portable recovery archives.
- Report observed collection coverage against an explicit intended inventory,
  preserving missing datasets, independent source attempts, publication recency
  and source-data lag. The new CLI reads existing storage without changing it.
- Revisit configured Search Console datasets one source day per reconciliation
  trigger, with durable progress, fair dataset rotation and existing Free-profile
  publication limits. Add a bounded administrative D1 path for selected owner
  operations without exposing SQL or writes through the browser or agent API.
- Document first project reviews, private agent setup, independent pilot criteria
  and the proposed SaaS direction, keeping pricing and naming hypotheses explicit.

## 0.2.0-beta.3 — 2026-11-15

- Expand investigation leads in the dashboard, preserving keyboard focus, evidence
  limits and explicit truncation counts. Improve Back/Forward navigation, current
  view and period accessibility, and readable proxy-error states.
- Preserve Umami daily granularity through bounded date slices and check Plausible
  executed-query semantics before publication. Refuse mismatched dates, scope,
  metric ordering and page limits; retain prior observations when a slice fails.

- Reject ignored, repeated and incomplete CLI/API selectors before private-state
  access; expose the same bounded `days` report window through the API. Authentication
  still precedes query diagnostics, and no new collection endpoint is introduced.
- Preserve source dimensions, comparison baseline dates, synthetic/collected labels
  and report warnings in append-only CSV provenance columns.
- Read bounded private import JSON before creating a destination; the recovery
  script uses the archive configuration instead of a silently ignored override.

- Preserve very large provider waits without an early in-job retry, recognize
  GitHub HTTP-date quota waits, and apply configured per-job request/response
  budgets to self-hosted transports as well as hosted providers.

- Require the independent hostile-transport and evidence-browser acceptance
  suites in PR, main and release CI; regression tests reject optional or
  failure-suppressed execution.
- Parse zero-padded retry delays and GitHub reset timestamps by their numeric
  value rather than raw header length, avoiding accidental indefinite holds.

- Share strict daily-count evidence validation between website comparisons and
  preferred-source reporting, including contradictory coverage and numeric
  overflow rejection without changing underlying observations.
- Add deterministic investigation leads with source references, interpretation
  limits and bounded next checks to reports, briefs and the dashboard. Preserve
  original metric findings and never execute a suggested check automatically.
- Expose explicit resource relationships through `pulse graph PROJECT` and the
  private graph API, without inferring ownership or package-to-repository links.
  Add mobile and text-escaping acceptance tests and a private live-pilot runbook. See
  [investigation leads](docs/investigation-leads.md).
- Due-time scheduling accepts `refreshHoursByGroup`, a per-group minimum
  refresh gap that falls back to the resource's `refreshHours` and then to 24
  hours. A key that is not a group the resource collects is a configuration
  error. Configurations without it parse and schedule as before.
- Add an opt-in `lookbackDaysByGroup` for regular collection of high-cardinality
  daily datasets, such as Search Console queries. Implicit rotation and due-time
  windows use the selected group's source-local calendar; explicit dates and
  historical backfill remain unchanged. Unknown, disabled and non-daily groups
  are rejected, and the Free observation cap is never relaxed. Narrower windows
  require an operator decision about late provider corrections.
- A due-time run that hits a rate limit keeps the provider's stated wait
  (`Retry-After`, or GitHub's quota reset) for that dataset and never
  shortens it. It can only lengthen the fixed 60-minute delay, and it does
  not defer other datasets of the same provider. `pulse doctor` shows it as
  `retryNotBefore`; an explicit sync of the dataset lifts it. No schema
  change; rotation, history and explicit windows write nothing new.
  `pulse export` carries the wait with its failed run in a new optional
  archive field, checked on import.
- A `Retry-After` given as an HTTP date now ends the job like a numeric wait
  above ten seconds, instead of being retried inside it.
- Fix due-time selection for Search Console and Plausible: a newer explicit
  window ending one or two days back could hide the last regular run, so the
  dataset was collected again as if never collected. Selection now applies
  the exact source calendar over a bounded read and reports a dataset it
  cannot decide as skipped instead of collecting it.
  See [scheduling](docs/scheduling.md).
- Read a Plausible Community Edition or Umami instance you run yourself, in
  the Node and OCI runtime only. A connection declares the instance's exact
  hostname and the deployment environment pins its IPv4 address; Pulse
  connects to that address without DNS, verifies the certificate for the
  hostname, sends one fixed read and follows no redirect. Private addresses
  need exact admission in `PULSE_SELFHOSTED_PRIVATE_ADDRESSES`; loopback,
  metadata and link-local addresses are always refused. A Worker refuses
  these sources. The stored identity binds the instance label, hostname and
  port, so a source cannot move between instances under one resource ID.
  This is synthetic-tested and has not yet read a real installation. Hosted
  Plausible and Umami Cloud sources and existing configurations are
  unchanged. See [self-hosted analytics sources](docs/self-hosted-provider-adapters.md).
- The release workflow now owns the npm dist-tags. A separately approved
  `sync-dist-tags` job runs after registry verification, through the trusted
  publisher's new "Allow npm dist-tag" permission and the same audited
  publisher. While no stable version exists, `latest` follows the newest beta;
  `latest` never moves backwards; a `next`, `beta`, `rc`, `alpha` or `canary` tag
  below `latest` is removed. Rerunning the job reapplies the policy.

## 0.2.0-beta.2 — 2026-11-05

- Keep distribution, discovery, activity and interest distinct in reports,
  briefings, CSV and the dashboard. Independent adoption, human audience and
  automated share remain explicitly unmeasured. Add source-local concentration
  and referrer-review signals without deleting counts or classifying requests.
- Add `pulse coverage --input inventory.json`, an offline check of an explicit
  GitHub and npm inventory against the selected configuration. It reports
  missing, disabled, unbound and partially collected resources, naming the
  requested GitHub groups that are not collected, without a database,
  credentials or provider requests. Inventories are bounded to 500 resources
  and a 256 KiB read. See [coverage](docs/coverage.md).
- Update the runtime `jose` dependency to 6.2.14 and the development Wrangler
  and Workers types, and refresh the pinned Node 24.22.1 container base image.

## 0.2.0-beta.1 — 2026-10-30

- Run the installed `pulse` command. npm links it as `node_modules/.bin/pulse`, and
  the entry check compared that link's path with the module's real path, so in
  0.2.0-beta.0 the command exited successfully without doing anything. On
  0.2.0-beta.0, run `node node_modules/@ponchia/pulse/dist/cli.js` instead. The
  package check now runs the installed bin.

## 0.2.0-beta.0 — 2026-10-30

First npm prerelease. The maintainer bootstrapped it without provenance, because
npm trusts OIDC only for existing packages. It contains everything since 0.1.0.

### npm, Worker and collection

- Prepare npm distribution as `@ponchia/pulse` 0.2.0-beta.0: betas only, under the
  `beta` dist-tag, through a tag workflow that reruns CI, packs one checked
  archive and publishes it with npm OIDC, provenance and the source-locked npm
  publisher Bronto UI and Annotations use. CI audits that publisher on every push
  and pull request. `pulse --version` now reads the package manifest. The first
  registry version is bootstrapped by an owner.
- Collect older npm, Search Console and Sense6 history from a Worker: a resource's
  `history` start and a dedicated `PULSE_HISTORY_CRON` trigger publish one older
  chunk per invocation through the regular leases, budgets and publication path,
  without delaying the regular rotation.
- Keep per-group collection failures visible even after more than 100 subsequent
  runs in other groups; read only latest warning evidence and report model fields.
- Defer HTTP 429 in the Free execution profile after one request, preserving
  existing history and the portable CLI retry policy.
- Enforce the Free profile's 250 normalized-observation bound before staging,
  including provider rows that expand into several metrics.

- Use Zod's lightweight schema API for Worker configuration and normalized URL
  inspection validation while retaining identical generated configuration schema,
  defaults, strict object boundaries and semantic validation.

- Batch small-portfolio report reads into one request-scoped SQL snapshot,
  retaining the same coverage semantics and avoiding repeated D1 round trips.

- Add an explicit private D1 backup helper with bounded exports, verified SQLite
  restore, private gzip archives, safe retention and no off-box custody claims.

- Avoid duplicate catalog registration on cold scheduled collection and locale
  collation for fixed-format ISO report dates without changing data boundaries.
- Classify documented GitHub quota HTTP 403 responses as rate limits, avoid
  immediate quota retries and release response streams before long retry waits.

- Collect approved Sense6 daily counters through an explicitly pinned native D1
  binding, using the existing fixed aggregate-only query and row budgets. This
  avoids an account API token for same-account installations.

- Integrate bounded read-only Search Console URL inspection, service-account
  support and offline visibility benchmarks with Free-profile execution and
  owner-verified Access authentication. Require the additive inspection migration
  before starting a Free-profile Worker; no provider grant or model traffic is
  created by the source changes.
- Avoid repeated ICU initialization for UTC report and provider dates; cache a
  bounded set of non-UTC calendar formatters and enumerate date ranges once.

- Add explicit owner-only Cloudflare Access authentication with signed JWT
  verification, issuer/audience/hostname pinning and a bounded cached key set.
- Preserve token authentication by default; Access mode rejects spoofed identity
  headers and never falls back to bearer credentials or initializes private data
  for an unverified identity.

- Add an explicit bounded Free execution profile and ready-only collection rotation.
- Avoid rewriting unchanged catalogs, and publish release annotations in one
  fenced SQL statement rather than one statement per release.
- Keep missing private grants visible while public GitHub datasets refresh.

- Fix native Cloudflare Workers fetch receiver: wrap global fetch in a bare call
  rather than invoking its unbound reference as an HttpClient method. Add a
  runtime regression using a receiver-sensitive fetch implementation.

- Preserve bounded, secret-safe connection failure categories across retries so
  production Worker errors distinguish timeouts, runtime rejections and transport
  disconnections without persisting provider exception messages or URLs.

- Use Workers-compatible manual redirects and reject every provider 3xx response
  without following it, retrying it or exposing upstream URLs and response bodies.
- Reject scheduled invocations after failed collection jobs, while preserving
  successful independent jobs and releasing scheduler leases.
- Exercise the bundled scheduled handler, native Request and D1 inside workerd
  in CI, including failure preservation and a successful recovery collection.

- Authenticate Worker requests before initializing D1; serve login/static assets
  and liveness independently, retaining fail-closed private data access.
- Preserve redacted configuration failures and HEAD/security headers; keep failed
  initialization from clearing a newer cached context.

### Public source preview

- Public MIT repository with standard GitHub-hosted CI and pinned CodeQL analysis.
- Clear separation between public source, unpublished npm distribution and private deployments.
- Publication checks for tracked private artifacts, deployment defaults and secret-free workflows.
- Anonymous cloning, contributor guidance, private vulnerability reporting and public-release documentation.
- GitHub no-reply author metadata before publication; code history preserved.

### Added

- Deterministic project/portfolio briefings with traceable evidence and explicit omissions.
- Offline collection planning, dry-run sync and bounded date-chunk backfill.
- Private CSV and Markdown downloads, exclusive CLI output and formula-safe CSV text.
- Browser briefing/plan views, persistent view URLs, actionable health and stale-export protection.
- Clean-consumer package smoke checks, generated-schema consistency and repository quality gates.
- Configuration, reporting, quickstart and maintainer release guides; issue forms, CODEOWNERS and dependency-update configuration.

### Corrected

- Separate configured reporting secrets from generated local startup tokens; explicit tokens never enter the display path.
- Replace trailing-slash regexes with linear scanning, including direct library callers outside configuration size limits.

- Offline package verification now uses locked runtime tarballs rather than relying on a warmed registry metadata cache.

- Snapshot net-change baselines and suppression of misleading partial/estimated comparisons.
- Consistent completed-date defaults, effective-date boundary handling and weighted observation checks.
- Per-group capability probes, observed-data lag, interrupted-run health and historical run lookup.
- Lease release after run-creation failure and independently scoped rotation cursors.
- Bounded streaming login bodies, proper HEAD responses and isolated fork/public CI routing.

## 0.1.0 — initial implementation

- Portable project/resource config and effective path scopes.
- GitHub, npm, Cloudflare RUM, Google Search Console and Sense6 aggregate adapters.
- Fenced staged publication, coverage and safe failure states on SQLite/D1.
- Authenticated read-only API, CLI, private report export/import and demo UI.
- Metric arithmetic, privacy boundaries, provider contracts and browser checks.

This is the first implementation, not a claim of completed long-term production
validation or automatic credential/deployment provisioning.
