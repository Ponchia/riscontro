# Serve private dashboards from one Node process

Lifecycle: current

This operator-managed pilot shares a reporting process across separate
SQLite installations. Each hostname has a distinct owner key, configuration
and database. The owner sees every project in that installation. The
process binds to IPv4 loopback only. These commands require a checkout
with the pilot features. Run `npm ci` and `npm run build` first.

## Trust boundary

Use a dedicated unprivileged service account and a trusted, operator-owned
filesystem. The service can read every selected dashboard key and database.
A process compromise could expose the whole set. Use
[separate installations](managed-pilot.md) when owners need stronger process
isolation. Keep the installation root outside any repository, build context
or web root. Customers must never be able to modify this tree, submit
databases or supply routes.

Use a separate collector account or container for provider access. Grant the
reporting service only the access it needs. Keep `collector.env` outside its
reach. SQLite may need access to WAL sidecars. With a read-only mount,
verify that the writer maintains the required sidecars before routing
requests. The pilot neither starts collectors nor accepts provisioning
requests over HTTP.

Use the [shared collector](shared-collection.md) for a bounded round of
public updates across these installations. It runs in a separate process.

## Prepare one owner

Use a private parent directory that already exists. Review the project and
resource mappings first. The first command is a preview.

```sh
node dist/cli.js pilot-init studio-a --root /srv/riscontro --config /private/reviewed.json
node dist/cli.js pilot-init studio-a --root /srv/riscontro --config /private/reviewed.json --apply
```

Apply exclusively creates the directory, writes the normalized config,
initializes and verifies an empty SQLite database, prepares `digests/`,
then writes a new random dashboard key to `dashboard.env`. An existing
directory blocks setup. Inspect any interrupted setup before retrying.
No credentials are printed. Deliver the key privately through an approved
secret channel. Avoid shell arguments, URLs, screenshots or logs.

An existing [pilot layout](managed-pilot.md#prepare-one-isolated-pilot)
can be used directly if its files meet the checks below. Each folder needs
a matching `riscontro.config.json` and `data/riscontro.db`. The owner-only
`dashboard.env` must contain one unquoted `RISCONTRO_API_TOKEN` assignment
with 32–256 ASCII letters, digits or the characters `._~-`. Use a fresh
random key per owner. The server ignores the process-wide token. The
directory and files must be ordinary paths with no symlinks or shared
hard-linked files.

Legacy files with a single `PULSE_API_TOKEN` assignment remain readable.
New installations and explicit key rotations write `RISCONTRO_API_TOKEN`.
Upgrade readers before rotating a key. No existing keys change on upgrade.

Use [history import](history-and-capacity.md#import-daily-files) with that
owner's explicit `--config` and `--db` paths. Obtain authorization before
any live sync. Preserve separate collection, backup and archive jobs per
owner. Never run two writers against the same dataset.

## Configure explicit origins

Save the following example as a private `pilot.routes.json`. Replace the
hostname with a dedicated DNS name you control.

```json
[{ "id": "studio-a", "origin": "https://studio-a.example.invalid" }]
```

Use 1–1,000 entries with unique IDs, keys and lowercase HTTPS origins on
the default port. No wildcard, path, trailing slash or port suffix is
accepted. Use only lowercase letters, digits and internal hyphens for IDs,
up to 63 characters. Each ID selects an existing directory beneath the root.
The manifest limit is 512 KiB.

```sh
node dist/cli.js serve-pilot --root /srv/riscontro --input /private/pilot.routes.json --check
node dist/cli.js serve-pilot --root /srv/riscontro --input /private/pilot.routes.json --port 4177
```

The check inspects all keys and opens each database read-only to compare
its schema and registered configuration. It exits without binding a socket.
Errors refer to zero-based manifest positions. At startup and reload the
server checks routing and keys. Requests defer opening databases until
authentication succeeds. A broken database affects that installation alone.
A successful public `/health` response proves liveness. Use the private
`/api/v1/projects` route to verify authenticated readiness for each owner.

Terminate TLS on a trusted proxy. Restrict its listeners to the approved
hostnames, preserve the exact Host header, disable response caching and
enforce request timeouts, rate limits and connection limits at the edge.
Never log credentials, cookies or request bodies. For a single Caddy route
the relevant configuration looks like this.

```caddyfile
studio-a.example.invalid {
    reverse_proxy 127.0.0.1:4177 {
        header_up Host studio-a.example.invalid
    }
}
```

Verify the actual certificate, hostname, isolation and secure cookie
behavior before adding a real owner. The listener ignores forwarded host
headers. Unknown hosts are refused. Sessions are host-only, HttpOnly,
Secure and SameSite Strict. The MCP endpoint requires that owner's bearer
credential. The web service never collects provider data. Collection health
shows stored outcomes and freshness. Verify provider access in the collector
environment.

## Change routes and revoke access

1. Edit a private copy of the manifest. Run `serve-pilot --check` against
   it. Replace the active file atomically after review.
2. On POSIX, send `SIGHUP` to the exact serving process to reload the route
   map. Other platforms can restart the service. A rejected reload preserves
   the previous map. Confirm success and test every changed hostname.
3. For a key change, use the commands below. Preview validates the existing
   key file. Apply replaces it using an exclusive temporary file. The old
   credential stops working on subsequent requests. Until reload the
   affected dashboard returns 503. Recheck the manifest, reload and verify
   the new login and rejection of the old session. Deliver the new key
   through the approved private channel. Never reuse a key after removal.
4. To remove an owner, close their proxy route first. Remove their manifest
   entry, reload and verify denial. To retire the final entry stop the pilot.
   Follow the [departure checklist](managed-pilot.md#recovery-and-departure)
   for grants, exports, archives and retained backups. Removal alone leaves
   stored data intact.

```sh
node dist/cli.js pilot-rotate studio-a --root /srv/riscontro
node dist/cli.js pilot-rotate studio-a --root /srv/riscontro --apply
```

If a change fails, revert to the prior reviewed routes with fresh valid
credentials or return traffic to separate dashboards. Do not restore a
revoked credential. A staged `dashboard.env.next` left after interruption
requires private operator review before another rotation.

## Capacity rehearsal

The process admits up to four concurrent database reads per installation
and sixteen overall. It returns 503 with a short retry interval when the
limit is reached. These are admission limits for private data requests,
not memory guarantees. Large queries share the Node event loop. There is
no cross-request report cache. The only shared cached content is the
fixed list of bundled web assets. Restart to pick up changed assets.

With Caddy and OpenSSL installed, run the disposable rehearsal below.
It creates synthetic installations, an ephemeral test certificate and a
loopback-only Caddy proxy. It uses no public provider, customer credential
or external DNS. Choose 2–1,000 installations.

```sh
npm run bench:pilot -- 100
```

Each journey logs in, checks that the cookie fails on a different origin
and checks its own project and metric. Every tenth journey also publishes
a correction, exports and restores a copy in memory, and checks the updated
report. The timer excludes fixture preparation. Memory includes the Node
client, server and fixtures, and excludes the separate proxy process. The
test uses at most eight concurrent journeys. Run sustained workload and
off-host recovery checks on the target infrastructure before setting a
customer limit or a price.

### Compare portfolio response sizes

Supply a second argument from 0 to 500 to add that many synthetic public
discussions to each project through the saved-file importer.

```sh
npm run bench:pilot -- 100 40
```

In this mode each journey also requests the full portfolio and its compact
card view. The runner compares metric values, project ownership and discussion
counts, checks that the overview omits post details, and verifies discussion
recovery during each restore. It reports mean JSON body sizes in bytes before
compression. Compare sizes within one run.

The same session also requests the discussion inbox on a different
installation, expects an access denial, then checks the first page on its
own installation against the full report. Every installation uses the same
project ID. The test verifies ownership, order, totals and demo link privacy.
`meanInboxPageBytes` measures the average first page before compression.
`p95InboxMs` measures the 95th percentile of authorized inbox reads over
loopback HTTPS. These journeys make seven requests each, compared with three
in the default run.
