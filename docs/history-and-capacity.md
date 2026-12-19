# Recover older dates and run small private installations

Lifecycle: current

These commands require a checkout that includes them. Run `npm ci` and
`npm run build` first. Use a private working directory and absolute paths
for real files. The examples below use synthetic data.

## Choose a recovery path

| What you have                                                             | First step                                                                                        |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Saved daily GitHub traffic, npm or PyPI Stats JSON                        | Preview `import-history` against the intended local resource                                      |
| A configured source that serves past dates                                | Use `plan` and [bounded backfill](operations.md#dry-runs-and-bounded-catch-up) for a specific gap |
| Repeated collection of older dates                                        | Configure [history](configuration.md#older-history) and preview `history-next`                    |
| A complete Riscontro backup                                               | Use [restore](operations.md) into a new empty database                                            |
| No archive and an expired provider window, or an old snapshot never taken | Preserve the gap and start collecting future observations                                         |

## Import daily files

Start with a [reviewed configuration](configuration.md) and a backup.
For a fresh, disposable example, create all three sources with
`node dist/cli.js init --project sample --package example-library --repository example/library --pypi example-lib`.
Before the first import, add `"views"` to the GitHub resource's `groups`
array in `pulse.config.json`. The default setup selects only public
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

Supported files contain one dataset. Each file has a 1 MiB limit, a maximum
span of 3,660 days and at most the smaller of 3,660 or `settings.maxRows`
daily records. Split larger exports by completed UTC dates. Remove unrelated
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

Each installation must already contain a matching `pulse.config.json`,
a readable `data/pulse.db` and a private `digests/` directory. A read-only
mount may require the running dashboard to maintain SQLite WAL sidecars.
Preview computes the reviews without writing reports. Apply publishes each
file under its own installation with [archive retry rules](reporting.md#recurring-private-reviews).
One failure leaves other installations eligible. Inspect the zero-based
manifest index and error code. Exit status 2 means at least one installation
failed. Repair the underlying issue and retry. A batch has no global rollback.
Use `monthly` for the previous calendar month. Omit `--compact` for full reviews.

## Measure the host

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
