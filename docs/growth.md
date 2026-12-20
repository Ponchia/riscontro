# Impact timeline and monitoring

Lifecycle: current

Use the source checkout for these features. Run `npm ci` and `npm run build`
with Node.js 24.15 or newer. Keep configuration, exports and monitor output
private. The dashboard reads data and creates local downloads. Only the CLI
can apply changes.

## Try it with fictional data

```sh
node dist/cli.js demo --serve
```

Open the loopback address and enter the one-session token printed by the CLI.
Choose **Bronto UI → Impact timeline**. Pick **Package downloads** and turn
on **Only dates with events or alerts**. Switch to **Campaigns** to see two
campaigns and their baselines. Choose **Bronto Annotations** in **Benchmarks**.
The synthetic accounts do not contact providers.

For a separate in-memory example without a dashboard, run

```sh
node dist/cli.js impact bronto-ui --peer bronto-annotations --demo
```

## Set up your workspace

From the portfolio, choose **Set up a new workspace**. Enter a short project
ID and a public GitHub repository, npm package, PyPI package or Plausible
website. Add an optional public competitor with the same type of source.
Review the identifiers and download `riscontro.config.json`. These inputs
stay in the tab until download. No provider secret belongs in the form.

Use a new private directory. Keep an existing installation and its data
separate. Run the built CLI from the new directory, replacing the source
path below. If you have installed this build, use `riscontro` instead.

```sh
node /path/to/riscontro/dist/cli.js validate
node /path/to/riscontro/dist/cli.js plan
```

Check the plan and public identifiers. For Plausible, set
`PLAUSIBLE_API_KEY` in the collector environment and verify the site
timezone. The next two commands collect data and start the local dashboard.

```sh
node /path/to/riscontro/dist/cli.js sync --ready-only
node /path/to/riscontro/dist/cli.js serve
```

The starter collects public GitHub repository and release data. Traffic
and private repositories require separate [source access](providers.md).
For existing installations add competitors as separate projects with distinct
resources. Avoid replacing a configured portfolio with a starter file.

## Read the evidence

- **Timeline** places releases, notes, tracked posts, promotions, campaign
  boundaries and alerts alongside a daily series. UTC post dates and local
  reporting calendars can differ. The timeline shows observed closed days.
  A dash means no eligible reading. A snapshot such as stars is a total at
  collection time. A referral host cannot identify a specific post.
- **Engagement** compares successive checks of one discussion within the
  chosen dates, even if it was published earlier. A dated manual reading or
  applied live refresh with counts saves the last reading per UTC day, up
  to 90 days **with readings** per post. There is no interpolation. Older
  undated counts remain undated. Earlier overwritten checks cannot be
  reconstructed. Removing a post removes its local engagement series.
- **Benchmarks** compares public GitHub stars, forks and subscribers, or
  complete daily npm and PyPI downloads. Choose a different configured
  project. The gap is your count minus the peer count. Both sides need
  matching metric, method, unit and timezone. Snapshots need a reading on
  the exact final date. Allow a day after the first GitHub sync and keep
  collecting regularly. Authenticated resources, shared targets, ambiguous
  series and historical file methods are excluded. At most 50 pairs appear.
- **Alerts** flags the most recent daily rise or drop per eligible count
  series against the median of seven consecutive preceding observed days.
  It requires a change of at least ten units and at least half the median.
  A period alert requires a supported comparison, a baseline of at least
  ten, and both ten units and 30% change. Unanswered questions also merit
  review. The dashboard shows up to 20 alerts per project. Check suggested
  actions before making a decision. Alerts are rules, not forecasts.

Use **Download impact JSON** to retain the selected view and comparison.
The same private data is available through the [API](api.md) and CLI.

```sh
node dist/cli.js impact sample --days 30 --peer competitor
```

## Track a campaign

Open **Campaigns** and download a draft with a stable ID, name, channel and
1–31 consecutive dates. Move it to `.riscontro/campaign.json`. A hand-written
file has the same shape.

```json
{
  "id": "launch",
  "label": "Launch announcement",
  "channel": "Newsletter",
  "from": "2026-03-08",
  "to": "2026-03-14"
}
```

Preview the single-project change before saving it.

```sh
node dist/cli.js campaign sample --input .riscontro/campaign.json
node dist/cli.js campaign sample --input .riscontro/campaign.json --apply
node dist/cli.js impact sample --from 2026-03-01 --to 2026-03-14
```

Keep up to 24 campaigns per project. A different campaign cannot silently
replace an existing ID. Preview removal with `campaign sample --forget launch`
and add `--apply` to remove that campaign only. To change the label or
dates, keep the original file and review a replacement before removal.

Select both the campaign period and the immediately preceding period of
equal length. Only complete observed daily counts within one series support
a difference. Snapshot totals, unique visitors and ratios are excluded.
The dashboard lists overlapping campaigns and nearby releases as other
possible explanations. These are time comparisons, not attributed
conversions. Different campaign lengths can affect absolute differences.

## Run automatic checks

Run the monitor against an already registered local SQLite installation.
Use the same `--db` on all commands if you use a custom path. Each installation
needs its own private archive directory. First try an offline plan. Add
`--apply` to create the previous completed week's Markdown review, a private
file for new alerts when present, and local deduplication records.

```sh
node dist/cli.js monitor --archive .riscontro/reviews
node dist/cli.js monitor --archive .riscontro/reviews --apply
```

For discovery, [build a watchlist](discussions.md#check-several-projects-together)
and inspect the terms. A live run discloses each selected public search term
to its provider and applies matches locally. Stack Overflow also needs
`--quota-root DIR` shared by installations on the same public IP.
LinkedIn, Reddit, X and YouTube remain [reviewed imports](discussions.md#save-public-posts-and-videos).

```sh
node dist/cli.js monitor --archive .riscontro/reviews --input .riscontro/watch.json
node dist/cli.js monitor --archive .riscontro/reviews --input .riscontro/watch.json --fetch --apply --sync --interval-hours 6
```

- Omit `--interval-hours` for one run. A value from 1 to 168 keeps the
  foreground process alive, waiting that many hours after each pass. Stop
  with Ctrl+C. Restart after changing the watchlist or catalog. A local
  lease prevents concurrent passes and expires after one hour following
  an interruption. No external scheduler, email or webhook is installed.
- Omit `--sync` to leave source metrics alone. With it, each pass attempts up
  to 12 due, ready jobs in addition to the watchlist's own request budget.
  Provider failures are reported. A failed project search retains its prior
  data. A partial failure defers the weekly archive until a successful pass.
- A successful pass writes the last complete Monday–Sunday review once
  after the week closes in all source calendars. It does not backfill weeks
  missed while stopped. The first 12 follow-ups put unanswered questions and
  campaigns active that week first. The detailed review includes up to three
  alerts per project, evidence limits and next checks. Existing reports are
  never overwritten.
- Alert files summarize new matches, increased responses and new signals
  from the latest 14 completed UTC dates. They omit discussion URLs,
  search terms and individual engagement counts. Files and CLI summaries
  still contain private project information. Apply your own retention policy.
- Demo databases support offline monitoring with `--db .riscontro/demo.db`
  and a separate output directory. Live searches and synchronization are
  refused on synthetic data.

Campaigns and dated readings travel with the private portable export.
The impact record budget for that export is 16 MiB. Use a protected SQLite
backup for larger installations. Archive files and the per-directory
monitor delivery markers are separate from portable project data.
Use a fresh output directory for a restored installation.
