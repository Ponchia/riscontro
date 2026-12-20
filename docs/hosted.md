# Hosted workspace pilot

Lifecycle: current

This optional Node service lets an invited owner start from a browser. It
runs separately from the local CLI, shared hostname pilot, Worker and public
website. Use a current source build. No DNS, mail service or accounts are
created by installing Riscontro.

## For a website owner

1. Open the private address your operator gives you. Enter the invited
   email and paste the code from your inbox. The first successful sign-in
   creates your account. A new sign-in replaces the previous session.
2. Choose **Business website**, enter the hostname and pick one outcome.
   For a practice, try **Bookings**. Choose calls, enquiries, orders or
   signups if those make more sense. This pilot gives each account one
   workspace and a fixed goal so earlier weeks stay comparable.
3. You can start with a weekly check-in. If the operator has connected
   Cloudflare for this exact site, you can choose automatic collection
   during setup. You never need to paste an analytics key into a form.
4. Pick a completed Monday–Sunday week. Enter weekly totals, including zero
   when you know nothing happened. Leave unknown fields blank. Updating a
   week replaces the entire entry. Keep the definition consistent, for
   example all confirmed bookings. Never enter names or individual records.
5. Record a change such as a simpler booking form. The following week's
   review compares your totals and suggests an action. Download the visible
   twelve weeks as a CSV. The two columns use independent bar scales.

Weeks use UTC. In manual mode use the same reporting calendar and source
each week. With automatic collection the app shows visits only for weeks
with seven complete, unsampled daily counts. It ranks up to three paths
and referring hosts by observed pageviews, skipping sampled rows and
withholding rankings if detail was capped. Sites may have no named
referrer. Visits can repeat. Bookings may also come from offline channels.
The comparison cannot establish that a specific change led to a booking.

If visits rose from 80 to 110 while bookings stayed at four, try the
booking process on a phone from a popular page. Make one change, record it
and check back next week. This is a practical test, not a growth forecast.

## For a project maintainer

Choose **Open-source project** and add a name and at least one public
GitHub repository, npm package or PyPI package. Review spellings first.
Saving starts collection. This discloses the public identifiers to the
providers. Use **Check progress** and **Open dashboard** for the full
read-only reporting tools. **My workspace** returns to the settings page.

## Reports and email

Review and alert email start off. Enable them under **Stay up to date**.
The first weekly email covers the most recently completed week. Manual
workspaces receive weekly reviews only. Connected sources can also send
up to three [growth alerts](growth.md) in one message, with at least six
hours between alert messages. Email goes only to the sign-in address.
Weekly emails can contain private totals. Alert emails include metric
summaries. Email does not contain customer records or provider keys.

Pause stops future checks and review emails. An in-flight job can finish.
Sign-in mail remains available. A failed report handoff is retried in a
later round. A local mail queue accepting a message does not guarantee
inbox delivery. A crash between handoff and recording the receipt can
produce a duplicate. Keep the queue and workspaces private.

## Operator setup

Use a dedicated unprivileged user, one Node 24.15+ process, a new empty
private directory outside the web root and repository, an HTTPS reverse
proxy and a configured local `/usr/sbin/sendmail` supporting `-i -t`.
Set up an approved sender address and check mail delivery before inviting
anyone. Use a dedicated origin. Preserve the exact Host header, proxy only
to loopback, enforce TLS, limit request rates and never log cookies,
request bodies or sign-in codes. The app ignores forwarding headers.

Run `npm ci` and `npm run build` in the checkout. Create a directory with
mode 0700 owned by the service user. In that directory put
`invitations.json` with mode 0600. A minimal file looks like this.

```json
[{ "email": "owner@example.org" }]
```

Use lowercase addresses, one per owner. The list admits up to 1,000
addresses. This is an input bound, not a tested hosting capacity.
For automatic website collection, add a `cloudflare` object to the
appropriate invitation before setup. Its fields are `host`, `accountId`,
`siteTag` and `token`. Use the exact measured hostname, the account and
RUM site identifiers and a dedicated read credential from the operator's
secret store. The public beacon token cannot authorize collection.
Treat this file and backups as sensitive. Never commit or distribute them.

```sh
node dist/hosted.js /srv/riscontro-private https://analytics.example.org reports@example.org 4180
```

A successful start binds IPv4 loopback, starts a background pass and
checks for due work each minute. It does not install a daemon. The
`/health` route checks HTTP availability only. Stop with SIGTERM and
allow in-flight jobs to finish. Restart after changing invitations or
rotating a credential. Never transfer an existing address or installation
to a different owner. Removing an invitation and restarting disables
access and future work. It retains the account and history.

- Codes expire after ten minutes or five attempts and work once. There is
  a one-minute resend delay and a limit of 12 per address per UTC day.
  Sessions expire after 24 hours. Use **Sign out** to end one sooner.
- Each owner receives a server-generated directory and separate local
  files. An account registry holds email, session digests, preferences,
  schedule and delivery markers. Verified sessions select the directory.
  The reporting API stays read-only. Hosted mode excludes MCP access.
- Up to 16 due workspaces enter each non-overlapping pass. Public projects
  share the [public collection budget](shared-collection.md) and validated
  public responses within a pass. The daily limits are 24 requests per
  public owner and 2,000 overall, with 600 for GitHub, 1,000 for npm and
  400 for PyPI. Each pass tries one public dataset per owner.
- Cloudflare uses the site's dedicated credential outside the public
  budget. It checks up to three due datasets per site for a rolling
  21-day window. Older weeks fill in as the service runs. Failed checks
  preserve previous history and defer reviews. The initial week may be
  incomplete. Dashboard health tools have no collector credentials.
- Owners cannot provide arbitrary source URLs, SQL, database paths,
  credentials or email destinations. The service process itself can read
  all selected data. Use a separate deployment if process-level separation
  is required.

## Recovery and limits

Stop the service before copying the entire private directory, including
hidden files, sidecars and the invitation list. Protect backups like live
data. Restore into an empty owner-only directory with the matching build.
Before reconnecting ingress or outbound traffic, verify permissions,
invitations, site identities and session expiry. A stale backup may contain
previously revoked grants or older delivery receipts. Restore with outbound
mail and provider access disabled until they have been reviewed.

Use the dashboard export for connected project data and the website CSV
for recent check-ins. Neither is a replacement for the account registry.
Keep incomplete setup directories for operator inspection. Reusing an
existing directory during provisioning is refused. The pilot has no
public signup, team sharing, billing, self-service deletion, address
changes or automatic switching between manual and connected sites.
Plan retention, owner removal and backup expiry before admitting real users.
