# Hosted workspace pilot

Lifecycle: current

This optional Node service lets an invited owner start from a browser. It
runs separately from the local CLI, shared hostname pilot, Worker and public
website. Use a current source build. No DNS, mail service or accounts are
created by installing Riscontro. See [hosted connections and workspace
controls](hosted-sources.md) for daily imports, multiple workspaces,
guest reports, account removal and optional registration and billing.

## Find your way around

| Section  | What you do there                                                         |
| -------- | ------------------------------------------------------------------------- |
| Home     | Weekly results and check-in, plus Trends, Acquisition and Portfolio       |
| Content  | Compare what you publish, follow accounts and add posts                   |
| Sources  | Connect services, import CSV files and past weeks, and tag campaign links |
| Settings | Email, language, more workspaces, sharing and account data                |

## For an expert or creator

Choose **Expert or creator**, enter a name and pick one result, such as
enquiries. Add a public account or leave it for later. See
[compare what you publish](content.md) for platforms, CSV columns and the
comparison rules. A creator workspace has no website visits. Add your site as
a second workspace if you want both.

## For a website owner

1. Open the private address your operator gives you. Enter the invited
   email and paste the code from your inbox. The first successful sign-in
   creates your account. A new sign-in replaces the previous session.
2. Choose **Business website**, enter the hostname and pick one outcome.
   For a practice, try **Bookings**. Choose calls, enquiries, orders or
   signups if those make more sense. Each website has a fixed goal so
   earlier weeks stay comparable. Add another site or project in **Workspaces**.
3. You can start with a weekly check-in. If the operator has connected
   Cloudflare for this exact site, you can choose automatic collection
   during setup. Your own analytics account is optional and can be added
   later under **Sources**.
4. Pick a completed Monday–Sunday week. Enter weekly totals, including zero
   when you know nothing happened. Leave unknown fields blank. Updating a
   week replaces the entire entry. Keep the definition consistent, for
   example all confirmed bookings. Never enter names or individual records.
5. Record a change such as a simpler booking form. The following week's
   review compares your totals and suggests an action. Choose 12, 26 or 52
   weeks under **History shown** and download those rows as a CSV. The two
   columns use independent bar scales.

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

## Choose one change to try

Open **Growth actions** in the website workspace. Expand a suggestion to
see the figures and the next step. For example, a services page that
dropped from 140 to 70 views might be worth checking on a phone. Try
opening it from the main menu. Look for an outdated link or an unclear
label. Riscontro does not change your website or business listing.

Use **Add search or listing counts** to enter totals for a completed
week. To add the preceding week, select its Monday in **Weekly check-in**.
You can also use the CSV templates below. Compare the same search report,
filters and business listing each week. The hosted pilot reads page views
from an approved Cloudflare connection. Listing clicks come from the
owner. Search totals can also come from a connected Search Console property.

These are rules for deciding what to check. They cannot establish why
something changed. The first matching check appears first in this order.

| What to check     | When the suggestion appears                                                                                                                                                                | Measure for follow-up           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| Links to a page   | Largest qualifying loss of at least 10 views and 25% on one path. Requires 14 complete, unsampled daily readings on the connected host.                                                    | Views of that path              |
| Search visibility | Impressions fell by at least 50 and 25%.                                                                                                                                                   | Search impressions              |
| Search title      | At least 100 impressions with no clicks, or a relative click-rate drop of at least 25% with five fewer clicks and at least 100 impressions each week. A visibility alert takes precedence. | Search clicks                   |
| Local listing     | Website clicks fell by at least three and 30% from at least five previously.                                                                                                               | Website clicks from the listing |
| Customer journey  | Visits rose without more outcomes, or the latest outcome total is zero or below target. Requires visits above zero.                                                                        | The selected business outcome   |

Once you have made a change, select **I made this change** in the same
week. Riscontro keeps the last completed week's reading. It excludes the
week in which you recorded the change and compares the first full
Monday–Sunday week afterward. An unknown reading stays unknown. If a
manual total is missing, choose **Add missing total**. A page needs all
seven unsampled daily readings in the follow-up week. The review week
must still be within the 52-week history.

Only one change can be tracked at a time. **Save result** keeps a snapshot
in **Past results**, including the page path for a page check. It retains
the 12 most recent completed reviews. Changing a weekly total later does
not rewrite the snapshot. **Stop tracking** closes an unfinished review
without saving it. Neither option changes weekly totals. The opt-in weekly
email includes the first suggested check or the tracked result. It leaves
page paths and referring hosts out.

## Connect Search Console

For personal Google consent, open **Connections** and follow the
[Google setup](hosted-sources.md#search-console). The operator can also
offer a preconfigured grant.

If your operator has enabled this option, open **Manage automatic search
counts** under **Growth actions**. Check your website address and choose
**Connect search**. Select **Refresh status** to see how far the first
check has progressed. Refreshing this page does not call Google.
This works with or without a Cloudflare connection.

Once a day Riscontro checks the preceding 12 full Monday–Sunday weeks.
It requests [final web search totals by date](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
for the exact HTTPS URL-prefix property, including the final slash.
Search days follow Pacific time. The rest of the review uses UTC.
We keep each source's original calendar dates. Search data may arrive
later than your weekly email. Open the dashboard again when it does.

A week needs seven distinct days. Missing dates stay unknown. If either
search count disagrees with a saved value, both saved fields stay as
they were for that week. Otherwise the check fills blanks, including
blanks in weeks you entered yourself. To retain an empty field, choose
**Disconnect search** before clearing it. A failed check keeps your
history and reports a retry. **Pause background checks** pauses search
too. Disconnecting stops future imports and keeps saved figures.
The operator can remove the grant separately.

## Follow pages you share

With automatic Cloudflare visits, open **Where you share your pages**.
Choose **Track a dedicated page**, pick a channel and enter the exact
path of a page already on your site. For example, use `/local` for a
business listing and `/workshop` for LinkedIn. Each channel and each
path can appear once, up to three at a time. Use letters, digits,
hyphens, underscores and slashes. Leave out personal information,
query strings and fragments. The final slash matters.

Riscontro reads existing page history for both completed weeks. It does
not create pages, visit the links or ask a social platform for data.
Anyone may open a page. These are pageviews from all sources. Keep them
separate from clicks reported by the listing or platform. Only complete,
unsampled daily readings count. A partial week shows the observed sum and
its day count. Only two full weeks get a comparison. **Stop tracking page**
removes the comparison and leaves the original analytics intact.

## Bring in previous weeks

Open **Import past weeks** and download a weekly or daily template. Fill
it in with aggregate counts from your records. You can also use a previous
Riscontro website export for the same outcome. The browser accepts plain
UTF-8 CSV with commas or semicolons, up to 64 KiB and 366 data rows.

- Use `week_start` for Mondays or `date` for daily records, in YYYY-MM-DD
  format. Use each date only once. The import covers the last 52
  completed Monday–Sunday weeks. The preview reports out-of-range rows.
- Include at least one measure such as `visits`, the selected outcome
  (for example `bookings`), `impressions`, `clicks` or `listing_clicks`.
  The last three refer to search impressions, search clicks and website
  clicks from your local business listing. Weekly files also support a
  `change` from the check-in menu. Leave
  unknown counts blank. A zero is a reading. Counts must be whole numbers
  without thousands separators, from zero to one billion per week.
- Daily rows contribute a weekly total only with seven separate readings
  for that measure. Choose additive counts in the same calendar. Never
  add daily unique visitors to estimate weekly visitors. Automatic
  Cloudflare sites ignore imported visits and can still import outcomes.
- A dates-only search export can use the header
  `Date,Clicks,Impressions,CTR,Position`. CTR and Position are discarded
  in the browser. Weekly click rates use the totals for that week. Omit
  queries, visitor details and page URLs. Dates are used as supplied.
  Avoid comparing partial weeks or mixing calendars from different sources.
- Select **Preview import**. Parsing happens in the browser. The service
  receives only validated week dates, counts and predefined changes. The
  preview does not save anything. Check the workspace name before applying.
  The file does not establish which website the figures came from.
- Select **Import ready weeks** to add new weeks and fill blank fields.
  If any saved value disagrees, the whole week is skipped. Use the
  check-in to correct it intentionally. A stale preview must be run again
  if a selected week changed. Importing the same file twice adds nothing.

### Count from a sales or booking file

Ko-fi, Patreon, Etsy, Shopify, PayPal and most booking tools let you download
your payments, orders or bookings. Under **Import past weeks**, choose that CSV
or Excel file. Your browser reads it and shows what it found before counting.

- Choose the date of the sale or booking, not the date of the appointment.
- Leave refunds, cancellations, fees and payouts unticked. Rows with a negative
  amount are left out.
- An order with several lines counts once when the file has an order number.
- Say from when until when the file is complete. A full week without rows
  inside those dates counts as zero. A week cut off at either end is skipped.

Weekly totals leave your browser. Names of people, addresses, messages and amounts
do not. If you made [links for your posts](content.md#see-what-a-post-led-to) and the
file repeats their names, it also sends how often each link was used on each day.
Any other campaign name stays in your browser. A number you saved before is kept. The reader works from the columns
and was tried with made-up files, so compare the first totals with the service.

## Check progress against a target

Set a positive number under **Weekly target**. The report measures the
last four weeks against your current target. Changing the target updates
the comparison without changing the saved counts. **Remove target** hides
it again. The four-week review compares each total against the previous
four completed weeks. A gap prevents comparison for that measure only.
Select any of the eight week buttons to open its check-in.

With a few results a month, one week says little. Once 11 of the last 13 weeks
have a number, the review also gives the total of those 13 weeks, compares it with
the 13 before and says when the difference is small enough to be chance. That is a
rule of thumb: counts are expected to vary by about their square root. Weeks
without a number are named and taken into account.

Opt-in weekly emails include the target gap when known and the four-week
outcome comparison when complete. Updates appear in the next scheduled
review. Saving a target or importing history does not send an extra email.

## For a project maintainer

Choose **Open-source project** and add a name and at least one public
GitHub repository, npm package or PyPI package. Review spellings first.
Saving starts collection. This discloses the public identifiers to the
providers. Use **Check progress** and **Open dashboard** for the full
read-only reporting tools. **My workspace** returns to the settings page.

## Reports and email

Review and alert email start off. Enable them under **Stay up to date**.
The first weekly email covers the most recently completed week. Manual
workspaces can also opt into daily checks in **Preferences**. Connected sources can also send
up to three [growth alerts](growth.md) in one message, with at least six
hours between alert messages. Email goes only to the sign-in address.
Weekly emails can contain private totals. In a creator workspace they also
carry [a link that saves one number](content.md#the-weekly-email). Alert emails include metric
summaries. Email does not contain customer records or provider keys.

Pause stops future checks and review emails. An in-flight job can finish.
Sign-in mail remains available. A failed report handoff is retried in a
later round. A local mail queue accepting a message does not guarantee
inbox delivery. A crash between handoff and recording the receipt can
produce a duplicate. Keep the queue and workspaces private.

## Operator setup

Use a dedicated unprivileged user, one Node 24.15+ process, a new empty
private directory outside the web root and repository, an HTTPS reverse
proxy and a way to send mail (see below).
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

For mail, either configure a local `/usr/sbin/sendmail` that supports
`-i -t`, or add a submission account to the private `services.json`:

```json
{
  "mail": {
    "host": "mail.example.org",
    "username": "reports@example.org",
    "password": "from your secret store"
  }
}
```

To learn whether people come back during a [pilot](creator-pilot.md), add
`"pilot": true` to the same file. Riscontro then notes the days on which an
account opened its workspace or answered the weekly email, keeps them for 180
days and says so under **Settings**. It records nothing by default.

Riscontro connects over TLS on port 465 and checks the certificate. Set
`port` if yours differs. STARTTLS is not supported. The sender address must
be one this account may use.

Use lowercase addresses, one per owner. The list admits up to 1,000
addresses. This is an input bound, not a tested hosting capacity.
For automatic website collection, add a `cloudflare` object to the
appropriate invitation before setup. Its fields are `host`, `accountId`,
`siteTag` and `token`. Use the exact measured hostname, the account and
RUM site identifiers and a dedicated read credential from the operator's
secret store. The public beacon token cannot authorize collection.
Treat this file and backups as sensitive. Never commit or distribute them.

To offer optional search imports, add a `search` object to the invitation
with `host`, `clientId`, `clientSecret` and `refreshToken`. Use a separate
owner-authorized [offline OAuth grant](https://developers.google.com/identity/protocols/oauth2/web-server#offline)
with the `https://www.googleapis.com/auth/webmasters.readonly` scope and
permission on the exact `https://HOST/` property. The operator obtains
the grant outside Riscontro. Use the same hostname as Cloudflare if
configured. Restart the service after updating the private file.
Owners must turn on collection in their workspace. The browser never
receives Google credentials. Never reassign an invitation across sites.

Each enabled site reserves one daily check before contacting Google,
with at most two HTTP attempts including the token exchange, an eight
second timeout per attempt and a 128 KiB response limit. Longer provider
waits take precedence. Only weekly totals enter the check-in history.
This totals job requests no query text or page details. The separate
**Search pages** option requests page data. The pilot uses synthetic
tests. Validate your own grant and data handling before inviting clients.
There is no scheduled Google Business Profile integration. Its
[API policies](https://developers.google.com/my-business/content/policies)
restrict third-party access and storage of aggregated data.

```sh
node dist/hosted.js /srv/riscontro-private https://analytics.example.org reports@example.org 4180
```

In a container, add `0.0.0.0` after the port, and let only the reverse
proxy reach it. Requests for any other hostname are refused either way.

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
- Up to 16 due workspaces enter the main queue per pass. The separate
  connections queue serves up to four additional jobs and 32 cached public reports per pass. Public projects
  share the [public collection budget](shared-collection.md) and validated
  public responses within a pass. The daily limits are 24 requests per
  public owner and 2,000 overall, with 600 for GitHub, 1,000 for npm and
  400 for PyPI. Each pass tries one public dataset per owner.
- A manual website without search or email work uses no scheduled slots
  after setup. Turning on weekly reviews queues the first review. Once
  sent, the next one is due on Monday at 00:00 UTC. With search connected,
  the earlier of the search and email deadlines wins. Mail failures keep
  their 15-minute retry. A busy queue can delay the start of a check.
- Cloudflare uses the site's dedicated credential outside the public
  budget. It checks up to three due datasets per site for a rolling
  21-day window. Older weeks fill in as the service runs. Failed checks
  preserve previous history and defer reviews. The initial week may be
  incomplete. Dashboard health tools have no collector credentials.
- Owners cannot provide arbitrary source URLs, SQL, database paths,
  credentials or unverified sign-in addresses. The service process itself can read
  all selected data. Use a separate deployment if process-level separation
  is required.

## Recovery and limits

Once a day the service copies every database into `.backups/YYYY-MM-DD` inside
the private directory. SQLite makes each copy, so it is complete even while
people are working. The day's folder appears only after every copy passed a
check, and the latest seven days are kept. After a failure the older copies
stay, the log shows a warning, and the service tries again an hour later.

These copies are on the same disk, so also send the private directory to
another machine. A file-level copy of a running service is safe to take when
it includes `.backups`: use the databases from there, and the settings,
invitations and `.removed` ledger from the copied directory itself.

To restore:

1. Copy the private directory into an empty owner-only directory without
   `.accounts.db`, any other `*.db` file, or files ending in `-wal` or `-shm`.
2. Copy the content of the chosen `.backups` day over it.
3. Keep the newest `.removed` directory you have, then start the matching build.

Protect backups like live data.
Before reconnecting ingress or outbound traffic, verify permissions,
invitations, site identities and session expiry. A stale backup may contain
previously revoked grants or older delivery receipts. Restore with outbound
mail and provider access disabled until they have been reviewed.

Use the dashboard export for connected project data and the website CSV
for recent check-ins. Neither is a replacement for the account registry.
Keep incomplete setup directories for operator inspection. Reusing an
existing directory during provisioning is refused. Preserve the current
[deletion ledger](hosted-sources.md#account-removal-and-restore)
independently of every backup and reapply it during recovery.
A removed account stays in the daily copies until they expire after seven days.
Plan the expiry of copies on other machines before admitting real users.
