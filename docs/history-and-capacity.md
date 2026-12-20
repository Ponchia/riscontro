# Recover older dates and run small private installations

Lifecycle: current

These commands require a checkout that includes them. Run `npm ci` and
`npm run build` first. Use a private working directory and absolute paths
for real files. The examples below use synthetic data.

## Choose a recovery path

| What you have                                                             | First step                                                                                        |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Saved daily GitHub traffic, npm or PyPI Stats JSON                        | Preview `import-history` against the intended local resource                                      |
| Daily counts in a spreadsheet                                             | [Fill a private CSV template](#move-daily-counts-from-a-spreadsheet)                              |
| Daily Plausible, Umami or Matomo aggregates                               | [Create a website history template](#import-website-history) and preview the prepared file        |
| A configured source that serves past dates                                | Use `plan` and [bounded backfill](operations.md#dry-runs-and-bounded-catch-up) for a specific gap |
| Repeated collection of older dates                                        | Configure [history](configuration.md#older-history) and preview `history-next`                    |
| A complete Riscontro backup                                               | Use [restore](operations.md) into a new empty database                                            |
| No archive and an expired provider window, or an old snapshot never taken | Preserve the gap and start collecting future observations                                         |

## Move daily counts from a spreadsheet

Use the source checkout for these commands. Start with a reviewed
configuration for the original source. Work locally in a private directory.
Keep the original export and a [restorable backup](operations.md) before
applying any changes. Templates can identify sites, repositories and hosts.
No provider credentials or file uploads are needed.

For example, generate three rows for an npm resource called `package`.
The output file must be new. Omit both dates to get a single placeholder
row to copy. For GitHub include `--group views` or `--group clones`.

```sh
node dist/cli.js history-template --resource package --format csv --from 2025-01-01 --to 2025-01-03 --out daily.csv
```

Match each count to its date and check the source. Keep the column order,
source and calendar on every row. Save as comma-separated UTF-8. Treat the
date column as text to keep `YYYY-MM-DD`. Use whole counts without formulas
or thousands separators. This example records zero downloads on January 1,
leaves January 2 unknown and records twelve downloads on January 3.

```csv
source,calendar,date,downloads
"npm:example-library","day:UTC",2025-01-01,0
"npm:example-library","day:UTC",2025-01-02,
"npm:example-library","day:UTC",2025-01-03,12
```

| Source     | Counts to copy for each completed day                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| npm        | Package downloads in UTC                                                                                                                   |
| PyPI Stats | Overall downloads without mirrors in UTC                                                                                                   |
| GitHub     | Views and unique viewers, or clones and unique cloners, in UTC. Keep the same numeric repository ID throughout if pinned or already known. |
| Plausible  | Native pageviews and visitors in the site calendar. Exclude imported traffic and filters.                                                  |
| Umami      | Pageviews and sessions in UTC                                                                                                              |
| Matomo     | Pageviews and visits in the configured site calendar and scope. Daily unique visitors may be empty.                                        |

Use one source and dataset per file. Keep a comma for each empty cell.
If a required count is missing, leave **all** counts blank on that date.
Include at least one measured day. The earliest and latest dates set the
preview window even when their counts are blank. File order can vary.
Every row, including blank-count days, must have a unique completed date.
The [daily file limits](#import-daily-files) include blank-count rows.

These are operator declarations. Riscontro checks the supplied identity
and columns but cannot verify that copied counts came from that source.
Use the original JSON workflow when provider query metadata is available.
Never paste individual events or personal identifiers.

```sh
node dist/cli.js import-history --resource package --input daily.csv --input-format csv --fail-on-conflict --json
```

Check `firstMissingRanges` for up to ten date ranges missing from the
file and `firstDifferences` for up to ten dates that disagree with stored
counts. Correct the file if needed. After reviewing the preview, apply
the same file with the same options.

```sh
node dist/cli.js import-history --resource package --input daily.csv --input-format csv --fail-on-conflict --apply
```

For CSV and JSON, `--fail-on-conflict` blocks the whole file if any supplied
day differs from a publication. Preview and apply both return exit code 2
and `blocked: true` in JSON. Apply checks again inside the transaction.
`newDays` counts candidates and `publishedDays` counts actual additions.
Without that flag the importer fills new days and skips all overlaps.
Omitting `--input-format` selects JSON regardless of the filename.

## Import daily files

Start with a [reviewed configuration](configuration.md) and a backup.
For a fresh, disposable example, create all three sources with
`node dist/cli.js init --project sample --package example-library --repository example/library --pypi example-lib`.
Before the first import, add `"views"` to the GitHub resource's `groups`
array in `riscontro.config.json`. The default setup selects only public
repository and release data. Keep the same configuration for all three files.
The example resource IDs are `package`, `repository` and `pypi`.
Run `node dist/cli.js validate`. No provider token is required for file imports.
If you later run a live sync, GitHub traffic requires its own access grant.

Check the resource ID and effective project dates. In this example the
resource ID is `package` and its npm package is `example-library`.

```json
{
  "package": "example-library",
  "start": "2025-01-01",
  "end": "2025-01-03",
  "downloads": [
    { "day": "2025-01-01", "downloads": 0 },
    { "day": "2025-01-03", "downloads": 12 }
  ]
}
```

```sh
node dist/cli.js import-history --resource package --input daily.json --json
node dist/cli.js import-history --resource package --input daily.json --apply
```

Both commands accept `--config FILE` and `--db FILE`. Preview reads an
existing installation without creating a database. Apply rechecks the
registered configuration and dataset under a SQLite write lock. It can
initialize a fresh database. It skips any day that already has a published
partition, even if the partition was empty. Existing publications win on
conflict. A retry of the same file adds no run. In the example, January 1
is a measured zero and January 2 stays unknown.

Preview and apply both report how many published dates have matching or
differing counts. Compare the first ten differences in `firstDifferences`
with your source before applying. The comparison checks the daily metrics,
dimensions, timezone and counts. A missing metric or previously published
empty day counts as a difference. Equal values do not prove equal origins.
Neither matching nor differing dates are overwritten. `missingDays` counts
absent dates in the file's range, independent of stored coverage. For
GitHub and PyPI the range spans the first and last supplied dates.

Supported files contain one dataset. Each file has a 1 MiB limit, a maximum
span of 3,660 days and at most the smaller of 3,660 or `settings.maxRows`
daily records. Split larger exports by completed source dates. Remove unrelated
fields, account details and headers. Check that the archive comes from the
intended source. Riscontro can check structure and identity fields but
cannot authenticate a historical file.

- [npm range](https://github.com/npm/registry/blob/main/docs/download-counts.md) accepts a single package response as above. Yesterday stays provisional.
- [PyPI Stats overall](https://pypistats.org/api/) accepts the single series returned with `mirrors=false`. The package name is normalized. For example, use the following shape.

```json
{
  "package": "example-lib",
  "type": "overall_downloads",
  "data": [{ "category": "without_mirrors", "date": "2025-01-01", "downloads": 14 }]
}
```

- [GitHub traffic](https://docs.github.com/en/rest/metrics/traffic) only serves a recent 14-day window. Older dates need saved daily responses. Add the source `repository` and `per` to the response because GitHub omits them. Include the numeric repository ID if pinned or already known to the installation. Use one of `views` or `clones`. Preserve the daily UTC timestamps. Weekly responses and top-ten summaries cannot supply daily counts. Only the daily rows are imported. Daily uniques stay non-additive.

```json
{
  "repository": "example/library",
  "repositoryId": 42,
  "per": "day",
  "views": [{ "timestamp": "2025-01-01T00:00:00Z", "count": 12, "uniques": 8 }]
}
```

Save each dataset as its own file and repeat preview and apply with the
matching resource ID. Check the example with
`node dist/cli.js report sample --from 2025-01-01 --to 2025-01-03 --json`.

The report labels file history with an `archive-` methodology. It stays
separate from live series, so a period crossing the boundary can show
partial coverage. Import time records when the file was read. An import
cannot clear a failed provider check, defer the next refresh or advance the
provider history cursor. A later successful live collection keeps its usual
authority over the dates it publishes. Keep the original file privately.

## Import website history

Use the reviewed resource for the original site, provider and reporting
timezone. Keep the configured connection reference. No secret value or
active provider account is needed for file import. These are aggregate
JSON files. Raw events, sessions, visitors, URLs, credentials and arbitrary
exports must stay out of the file.

Generate a private template for an existing resource. These commands use
the default local configuration and database. Substitute your resource ID
for `site`. Keep the template private because it identifies the measured
site and can name a self-hosted instance.

```sh
node dist/cli.js history-template --resource site
node dist/cli.js import-history --resource site --input /private/site.json --json
node dist/cli.js import-history --resource site --input /private/site.json --apply
```

Save the first command's output to a new private file. Fill in the real
inclusive dates and matching daily data, preview with the second command
and check the differences. Use the third command only after reviewing the
preview and taking a backup. The template alone has no importable counts.
Templates also support npm, PyPI Stats and GitHub. For GitHub add
`--group views` or `--group clones` and supply the numeric repository ID
when the installation has pinned it.

Keep the generated `source`, `timezone` and `unit` fields unchanged.
Confirm the data actually belongs to that source. The tool checks the
declaration against the configured identity, including host and port for
self-hosted sources. It cannot authenticate the file. The examples below
use synthetic counts.

### Plausible

Use a saved daily Stats v2 response as `data`. Retain the query, native
import exclusion, metric order and any returned pagination and row counts.
The query must describe the same site, unfiltered dates and native statistics.
Do not relabel traffic previously imported into Plausible. The configured
site calendar determines when a day is complete.

```json
{
  "source": "plausible:example.org:Europe/Zurich",
  "timezone": "Europe/Zurich",
  "unit": "day",
  "from": "2025-01-01",
  "to": "2025-01-02",
  "data": {
    "query": {
      "site_id": "example.org",
      "metrics": ["pageviews", "visitors"],
      "dimensions": ["time:day"],
      "date_range": ["2025-01-01", "2025-01-02"],
      "include": { "imports": false }
    },
    "results": [
      { "dimensions": ["2025-01-01"], "metrics": [8, 3] },
      { "dimensions": ["2025-01-02"], "metrics": [0, 0] }
    ]
  }
}
```

### Umami

Use UTC daily pageview and session counts. Replace only the template's
`data` with an object like this one and set both outer dates to
`2025-01-01` for this example. Each series must contain exactly the same
dates. Omit a day from both series if one count is unavailable. A missing
count cannot be inferred as zero.

```json
{
  "pageviews": [{ "x": "2025-01-01", "y": 17 }],
  "sessions": [{ "x": "2025-01-01", "y": 5 }]
}
```

### Matomo

Enable the `traffic` group. Prepare one row per local day using the daily
pageview and visits summaries for the configured site and scope. Use this
array as `data`. Omit `nb_uniq_visitors` when unavailable. Never add daily
unique counts or Umami sessions to estimate monthly people.

```json
[
  { "date": "2025-01-01", "nb_pageviews": 21, "nb_visits": 8, "nb_uniq_visitors": 6 },
  { "date": "2025-01-02", "nb_pageviews": 13, "nb_visits": 5 }
]
```

## Catch up one job at a time

Opt in per resource with a `history` start date. Run the normal sync first
so the installation has the reviewed configuration and a recent window.
The following commands target local SQLite. The first is a read-only
preview. The second can contact the provider.

```sh
node dist/cli.js history-next
node dist/cli.js history-next --apply --execution-profile free
```

Preview shows the current selection. Apply re-evaluates it, so do not run
a competing scheduler between preview and execution. For an exact immutable
selection use explicit dates and a single resource with `backfill`. One job
can make several requests. A null preview means no older job is ready.
Check initial coverage and disabled sources before assuming completion.
No schedule is installed. See the [provider contracts](providers.md) for
access and retention requirements.

## One reporting process for several installations

Use the [pilot directory layout](managed-pilot.md) on an operator-controlled
host. Keep provider credentials out of the reporting process. Restrict its
access to the reviewed folders. Only the operator may change these paths.
Do not use a customer-writable tree, untrusted database files or a public
upload endpoint. This job has read access to every listed installation.
It provides no tenant authentication or filesystem sandbox.

Create a private JSON file containing an ordered list such as
`["studio-a","studio-b"]`. Choose 1–100 distinct lowercase slugs, up to 63
characters each, using letters, digits and internal hyphens. The command
never discovers installations by scanning directories.

```sh
node dist/cli.js digest-batch weekly --root /srv/riscontro --input /private/owners.json --compact
node dist/cli.js digest-batch weekly --root /srv/riscontro --input /private/owners.json --compact --apply
```

Each installation must already contain a matching `riscontro.config.json`,
a readable `data/riscontro.db` and a private `digests/` directory. A read-only
mount may require the running dashboard to maintain SQLite WAL sidecars.
Preview computes the reviews without writing reports. Apply publishes each
file under its own installation with [archive retry rules](reporting.md#recurring-private-reviews).
One failure leaves other installations eligible. Inspect the zero-based
manifest index and error code. Exit status 2 means at least one installation
failed. Repair the underlying issue and retry. A batch has no global rollback.
Use `monthly` for the previous calendar month. Omit `--compact` for full reviews.

## Check storage across installations

From a source checkout, use the same operator-controlled installation root
as [shared collection](shared-collection.md). Choose either its collection
policy or a private JSON array of 1–1,000 different installation slugs.
All selected installations share the same trust boundary. Keep this file
and output private. The command identifies each owner by zero-based position.

```sh
node dist/cli.js compact-batch --root /srv/riscontro --input /private/pilot.collection.json --max-mib 4096
```

The default preview measures each database separately and leaves observations
unchanged. No dashboard tokens, provider grants or network access are needed.
The optional limit is a warning threshold for the selected databases combined.
Choose an integer number of MiB. The example warns at 4 GiB. It neither
reserves space nor stops collection.

| Field                   | How to use it                                                                                                                                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bytes`                 | Sum of database and SQLite sidecar file sizes sampled before opening each installation. Allow extra room for growth, backups, digests, the collection ledger and other host files. |
| `reusableBytes`         | Free SQLite pages already available inside the database. They still occupy disk space.                                                                                             |
| `active`                | Observations still selected by daily partition pointers. Missing days have no invented counts.                                                                                     |
| `eligible`              | Unreferenced observations from runs that finished over seven days ago. Recent and unfinished runs are protected.                                                                   |
| `planned` and `removed` | Rows within this pass's limits and rows actually deleted. All other totals describe the pre-cleanup sample.                                                                        |

After checking a [restorable backup](operations.md#backup-and-retention),
review the preview and obtain approval for cleanup. Only then add
`--apply`. A pass removes up to 1,000 rows per installation and 10,000
overall. It rechecks active leases, dates and references in the deletion
statement. It preserves current partitions, run records, saved reviews,
annotations, configuration and credentials. It does not repair interrupted
runs. Each database commits independently. Recover a previous physical
copy from backup if needed.

Check the exit status. Code 2 indicates a failed installation, a reached
threshold, a busy collector, changed eligibility or a pass limit. Treat
totals as partial if any installation failed. With a threshold set, a
partial result reports `overBudget` as `null` unless the measured files
already reach the limit. Investigate failures and
retry a preview after active work ends. For a large backlog, repeat
bounded passes during quiet periods. A preview counts observations across
each database and can take time on large histories. No timer is installed.

SQLite normally reuses freed pages for future writes. File sizes can stay
flat after successful cleanup. The command never runs `VACUUM`, prunes
active dates or changes a provider's refresh policy.

## Measure the host

Run `npm run bench:storage` for a 455-day historical replay of npm and PyPI
downloads plus GitHub and Docker Hub repository counters. Two temporary
installations receive the same synthetic daily responses. At day 365 one
installation reclaims obsolete observations in bounded passes. All replay
dates are already older than the seven-day cutoff on the host. The fixture
compares portable snapshots before and after cleanup, records growth over
the next 90 days, checks both reports and restores the maintained database
into an empty store. File sizes depend on page allocation and workload.
No live provider, credential, service or customer history is involved.

The [shared dashboard rehearsal](shared-dashboards.md#capacity-rehearsal)
also covers loopback TLS, cookies, corrections and recovery while serving.

Run `npm run bench:small` before sizing a deployment. The first fixture measures
seven warm reviews over 100 projects and 36,500 synthetic SQLite runs.
It also compares the scheduler's indexed registry lookups against the
calendar-aware scan and checks the selected runs for exact equality.
The second creates 100 temporary installations, each with 65 daily observations
and the same project ID. It checks access with the wrong credential and the
correct credential at up to eight in-flight pairs, then separately measures
sequential creation and replay of private reports. It verifies every owner
label and removes its fixtures.

Compare output fingerprints, database calls, statement counts, elapsed time,
CPU and peak resident memory on the same host. The V8 old-space budgets do
not limit total resident memory. These measurements exclude real collection,
network latency, TLS, backups and always-on dashboards. Size those separately
before setting customer limits or prices.
