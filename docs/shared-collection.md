# Collect public data for several owners

Lifecycle: current

Use one short-lived Node process for a round of due work across
[private installations](shared-dashboards.md). Each owner keeps a separate
SQLite database. The command needs a source checkout with `collect-batch`.
Run `npm ci` and `npm run build` first. The published beta.6 CLI can read
the downloaded project configuration but lacks this batch command.

## Review and preview

1. An owner can [build a configuration](https://docs.zeno.observer/riscontro/cli/#setup)
   locally and review the public identifiers. The file contains no access
   grants. Confirm the intended source identities and project mappings
   before provisioning with [pilot-init](shared-dashboards.md#prepare-one-owner).
2. Keep the root and manifest on trusted local storage outside any repository,
   web root or build context. Restrict changes to the operator. Run collection
   separately from reporting. The collector needs write access to each selected
   database and its sidecars and to the root for coordination. Compromise of
   this account could affect all selected installations. Never accept uploaded
   databases, filesystem paths or a customer-supplied batch manifest.
3. Save a private `pilot.collection.json`. These illustrative daily limits
   apply to a single root. Adjust them for the actual source policies,
   other clients on the same address and the desired refresh intervals.

```json
{
  "owners": ["studio-a", "studio-b"],
  "maxJobs": 2,
  "requestsPerDay": 20,
  "requestsPerOwner": 10,
  "providers": { "npm": 6, "github": 8, "pypi": 4, "dockerhub": 2 }
}
```

Choose 1–1,000 distinct installation slugs, 1–1,000 jobs per round and
positive integer daily request limits up to 1,000,000. Only named providers
are eligible. The example admits all enabled public datasets from these
providers in the listed installations. Add `artifacthub` with its own limit
to include that registry. GitHub is restricted to public repository counters
and releases. Private traffic and credentialed sources stay on their separate
collectors. This process reads neither dashboard keys nor provider secrets.

```sh
node dist/cli.js collect-batch --root /srv/riscontro --input /private/pilot.collection.json
```

Preview reads existing installations and simulates one request per selected
job in memory. It makes no provider calls, writes no runs and reserves no
quota. Its remaining limits are estimates. An applied job can use additional
requests for pagination, identity checks and retries.

## Reuse identical public requests

If several owners follow the same public sources, add
`"sharePublicReads": true` to the top level of the policy. Omit it for
independent requests. Use this only within a trusted operator group. Even
without account names, timing and request counts can reveal that someone
else monitors the same public source.

An applied round can reuse the anonymous responses from a successfully
published job. Each recipient still takes its own lease, checks the exact
request sequence, parses fresh copies, verifies identity and limits, and
publishes into its own database. For example, two owners collecting the
same npm package and dates can use one request. A different npm date range
requires another request. A fixed PyPI feed can satisfy different local
windows because each collector selects its own dates.

- Only anonymous registry reads and public GitHub counters and releases
  qualify. Failed jobs, credentialed requests, cookies and responses marked
  private, no-cache or no-store are excluded. The process never stores the
  response bodies on disk.
- Reuse lasts for one pass, up to 60 seconds per entry. Shorter declared
  lifetimes apply. The pool holds up to 128 jobs and 4 MiB of request and
  body data, with a 512 KiB limit per job. Larger jobs still collect normally.
- `requests` counts actual attempts, including retries. `reusedRequests`
  counts responses read from memory, even if a recipient subsequently
  rejects its data. A replay uses a job slot and takes its turn. It can
  finish after the daily request allowance runs out, but it cannot dispatch
  a request. Provider pauses still apply. Preview assumes no reuse.

## Run one round

After reviewing the preview and obtaining authorization to collect, append
`--apply`. No recurring task is installed. A separate operator timer can
invoke the same bounded command. Choose a frequency that leaves room for
slow responses and enough turns to service each owner's datasets.

- One job at most per owner in a round. Owners served least recently get
  first choice. The oldest [due dataset](scheduling.md) with available
  budget goes first within that installation. Ties between new owners
  follow manifest order. A busy dataset or broken installation cannot
  spend another owner's allowance.
- Each actual request consumes one unit from the total, owner and provider
  limits before dispatch. One job can use at most eight requests, 4 MiB per
  response and 5,000 normalized rows. A lower configured row limit still
  applies. A quota error pauses that provider across the root for at least
  one hour and honors longer provider guidance. Other providers can proceed.
  These daily caps do not enforce upstream per-minute or per-IP limits.
- npm downloads start with the configured lookback (14 completed days by
  default). The next run requests new days plus the last two days of the
  previous regular success, capped by the lookback. An empty response or
  one that drops an existing count in the window fails before publication.
  Missing dates remain unknown. Use an explicit [history operation](history-and-capacity.md)
  for longer gaps and a dated sync to review older corrections. Fixed feeds
  and snapshots retain their existing provider windows.

Output identifies owners by zero-based manifest position. Check `unvisited`,
`remaining`, per-provider limits and any `retryAfter` before scheduling
another round. `current` means no job is due according to the policy.
`waiting` indicates an in-flight job or a delay after failure. `deferred`
indicates due work blocked by budget or provider pause. `excluded` means
there are no eligible datasets. Check coverage separately for missing dates.
Failed or skipped jobs produce exit code 2. A later failure leaves committed
owners intact.

## Recovery and capacity

Only one apply process may hold the SQLite writer lock on
`.collection-lock.db`. The operating system releases it on exit. Keep
`.collection.db` with the root. It stores daily usage, hashed installation
identifiers, turn order and provider pauses. The ledger uses SQLite's
write-ahead log with full synchronization for each charge. Back it up with
SQLite's online backup API or stop collection and close all connections
before copying the database and any remaining WAL file. Copying an active
database file alone can omit committed charges.
Never delete it to clear a lock. A crash can consume an unused request.
UTC midnight resets spending and retains provider pauses. A backwards day
change stops the pass. If restoring older counters, pause collection until
the remaining provider limits and waits are known. Check lease state and
preview again. Other roots, explicit syncs and Workers have separate budgets.

Use [the storage preview](history-and-capacity.md#check-storage-across-installations)
with this same manifest to check disk usage and estimate cleanup work.

Run `npm run bench:collection -- 100` or increase the count up to 1,000.
An optional second argument enables reuse and sets the number of distinct
packages. Compare `npm run bench:collection -- 1000 100` with
`npm run bench:collection -- 1000 1000`. The fixture groups matching
owners together and holds the simulated clock steady within a round.
Savings depend on source overlap, request order and expiry.
The fixture creates separate SQLite databases, simulates npm responses,
replays immediately, advances one day and verifies all retained and revised
counts for every owner. It reports calls, rows, uncompressed fixture bytes,
wall time, CPU and peak process memory. Host storage and filesystem sync
times matter. The old-space limit bounds only part of Node's memory.
Measure real provider latency, error rates, disk growth, dashboard traffic
and recovery separately before offering prices or service guarantees.
