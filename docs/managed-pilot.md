# Rehearse a managed private installation

Lifecycle: proposal

Use one project directory, Compose project, public origin, loopback port,
dashboard credential, provider grant set and backup destination per owner.
The owner can read every project in that installation. This template has
no per-project roles or customer signup. Keep it separate from
[single-host Compose](self-hosted-compose.md).

For several trusted installations on a small host, see
[shared dashboards](shared-dashboards.md). The shared listener provides
one process for multiple origins and a different process isolation model.

## What to check before inviting an owner

From a reviewed checkout, run `npm ci` and the following checks.

| Command                      | Evidence                                                                                                                                                                                                                                      | Still to verify                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `npm run test:pilot`         | Synthetic installations reuse project IDs with different counts. Sessions stay separate. Key rotation invalidates an old session. A restore retains the original report. Removing the temporary files leaves the other installation readable. | Independent infrastructure, backup custody and deletion from retained copies |
| `npm run test:pilot:compose` | Docker Compose renders two synthetic projects with different directories, environment files, ports and network-free review jobs.                                                                                                              | Actual orchestration, host permissions and TLS                               |
| `npm run test:oci`           | Rootless Podman runs a synthetic dashboard, restarts it and checks a network-free digest against the open SQLite volume twice.                                                                                                                | Real data, provider permissions and scheduled operation                      |

The first test runs in the standard suite. The other two are opt-in local
checks. They need no live installation or provider accounts.

## Prepare one isolated pilot

Use [compose.pilot.yaml](../compose.pilot.yaml) on its own. The following
values illustrate the non-secret settings for a private Compose environment
file. Replace them with reviewed values. Choose a unique lowercase slug
containing only letters, digits and internal hyphens.

```dotenv
RISCONTRO_PILOT_ID=studio-a
RISCONTRO_PILOTS=/srv/riscontro
RISCONTRO_IMAGE=riscontro:reviewed-local-build
RISCONTRO_PORT=14821
RISCONTRO_ORIGIN=https://studio-a.example.invalid
RISCONTRO_CADENCE=weekly
```

New pilots use `riscontro.config.json` and `data/riscontro.db`.
When upgrading a pilot with `pulse.config.json` and `data/pulse.db`,
set `RISCONTRO_PILOT_LAYOUT=pulse` in the Compose settings file before
rendering this template. Use the dashboard and collector image built
from the same checkout as the template. The shared dashboard and batch
collector detect an existing pair automatically. Do not mix the layouts.

Use an image built from this checkout that includes `digest`. Record the
image digest and source revision. The previously released beta.6 predates
these commands. Keep the installation tree outside Git and any build context.
For the example above, provision these entries under `/srv/riscontro/studio-a`.

| Path                    | Purpose                                                         |
| ----------------------- | --------------------------------------------------------------- |
| `riscontro.config.json` | Reviewed resource IDs, credential references and mappings       |
| `dashboard.env`         | Only a fresh strong `RISCONTRO_API_TOKEN` for this installation |
| `collector.env`         | Only the intended provider credentials and collection limits    |
| `data/`                 | Private SQLite volume on a local filesystem                     |
| `digests/`              | Private Markdown output on a filesystem with hard links         |

Restrict directories to their owner and files to owner read/write. The
container uses UID/GID 1000. Check host namespace mapping before mounting.
Compose must be able to read both env files. The dashboard and collector
share the database within one installation. The digest has no credential
file and mounts the database read-only. Keep the dashboard running so the
SQLite WAL sidecar files are available to that reader.

Validate without printing resolved secrets. Run from a clean operator shell
with no ambient Compose overrides. Confirm the project, directory, image,
origin and port are distinct before starting any service.

```sh
docker compose --env-file /private/studio-a.settings -f compose.pilot.yaml config --quiet
```

The dashboard is the only default service. Its port binds to IPv4 loopback.
Follow the [TLS and proxy instructions](self-hosted-compose.md) for a separate
HTTPS origin. The dashboard health page describes credentials in its own
process. Check provider access in the collector environment. Never copy
provider secrets to the dashboard to clear a warning.

The `collect` profile enables ongoing collection. Use it only after the
owner approves the exact sources, grants and cadence. Start with the
[bounded collection checks](pilot-acceptance.md#bounded-first-collection).
Once authorized, confirm repeated source dates, failed-job visibility and
costs. Keep only one writer schedule for a given installation.

To run a single private review with the dashboard already open, use the
following command. Set `RISCONTRO_CADENCE` to `weekly` or `monthly` in the
settings file. This command installs no scheduler and sends no messages.

```sh
docker compose --env-file /private/studio-a.settings -f compose.pilot.yaml --profile review run --rm --no-deps digest
```

## Recovery and departure

1. Pause the collector and any digest jobs. Export to private storage. Keep
   an encrypted copy and checksum outside the installation.
2. Follow the [independent restore procedure](pilot-acceptance.md#recovery-and-repeatability)
   using a new root, empty database and fresh access key. Compare fixed
   reports and verify that the old session cannot read the restored service.
3. Before any cutover, keep the old instance available for rollback with
   collection paused. Verify the hostname and session on the new instance.
4. On departure, offer export, revoke provider grants, rotate the dashboard
   credential, remove the route and shut down that installation. Inventory
   SQLite sidecars, archives, reports and retained backups. Apply the agreed
   deletion policy to that owner alone and record the result. Verify an
   unrelated installation still operates.

Use [pilot evaluation](pilot-evaluation.md) to record actual outcomes and
support costs. No synthetic test establishes paid demand.
