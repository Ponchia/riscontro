# Hosted connections and workspace controls

Lifecycle: current

Use the [hosted pilot](hosted.md#operator-setup) from a source build.
All optional integrations start off. This guide describes a single Node
installation with SQLite. The public website runs none of these jobs.

## Connect your own accounts

Open **Sources**, then **Add your own account**. This appears when the
operator has set an encryption key. Riscontro tests the key once and stores
nothing if the service refuses it.

| Service              | What to create                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------- |
| Google Analytics     | Choose **Connect Google Analytics**, allow read access and pick the property for this website |
| Plausible            | Stats API key, the reporting time zone and an optional goal name. Website workspaces only.    |
| Umami Cloud          | API key and website ID. Website workspaces only.                                              |
| Stripe               | Restricted key with read access to balance transactions. Full secret keys are refused.        |
| Cal.com              | API key. New bookings by the day they were made.                                              |
| Calendly             | Personal access token with `users:read` and `scheduled_events:read`                           |
| Typeform             | Personal token with Responses: Read, and the form link                                        |
| Tally                | API key and the form link                                                                     |
| Gumroad              | Access token of your own application. Sales without refunds.                                  |
| Polar                | Organization access token with `orders:read`. New orders without renewals.                    |
| Acuity               | User ID and API key. New bookings by the day they were made.                                  |
| Jotform              | API key with Read Access, the form link and where the account is kept                         |
| Fillout              | API key, the form link and where the account is kept                                          |
| HubSpot              | Private app token with `crm.objects.contacts.read`. New contacts a day count as enquiries.    |
| Eventbrite           | Private token. New registrations count as signups.                                            |
| SavvyCal             | Personal access token. New bookings by the day they were made.                                |
| TidyCal              | Personal token. New bookings by the day they were made.                                       |
| Luma                 | API key of one calendar, needs Luma Plus. Approved registrations count as signups.            |
| Teachable            | API key, from the Growth plan. A sale paid in instalments counts once.                        |
| Open Collective      | Address of the public page, no key. New contributions count as orders.                        |
| Stripe Payment Links | Restricted key with read access to Checkout Sessions. Paid orders, refunds not taken off.     |
| Paddle               | API key with transaction read access. New orders without renewals, refunds not taken off.     |
| Ko-fi                | Verification token of its webhook. New payments from then on.                                 |
| Buy Me a Coffee      | Signing secret of a webhook. New payments from then on.                                       |
| Payhip               | API key, kept only as a fingerprint. New payments from then on.                               |
| Slack                | Incoming webhook for one channel. Notices go there instead of email.                          |

Newsletter and podcast tools are connected under
[Content](content.md#connect-a-newsletter-or-podcast-tool-with-your-own-key).

Bookings, form answers and sales are kept as daily counts for the last 28 days
and onwards. Names, answers and amounts are read past and never stored. When a
source counts the result you chose at setup, it fills weeks you left blank.
Weeks you typed in stay as they are, and **Sources** lists what is filled
automatically. A list too long to read completely is refused instead of
counted in part. All of them are tested with synthetic answers.
[Which integrations are tested](integrations.md) says what was checked with a
real account.

HubSpot is asked for creation dates only, and Open Collective for dates and
states only. Acuity and Jotform give dates without a
time zone, so those days follow the calendar of the service. The others use UTC.

Ko-fi, Buy Me a Coffee and Payhip cannot list past payments. They call the
webhook address shown under **Sources** once per payment, so the workspace must
be reachable from the internet. Without that,
[count from a file](hosted.md#count-from-a-sales-or-booking-file) instead. Tips, shop orders and
the first payment of a membership count as orders. Ko-fi renewals are counted
apart, while Payhip does not mark them. Refunds have their own count and are
not subtracted. A day without a call stays unknown, so these counts do not
fill weeks. Test payments are not counted.

Keys are encrypted for one workspace and never shown again. **Forget key**
deletes the stored copy and stops the checks. Saved readings stay. Revoke the
key at the service as well. Google Analytics and Search Console use separate
consent, but removing access in your Google account ends both.

**Stop all connections and sharing** deletes the keys and followed accounts
too. Workspace exports never contain keys.

Operators set `vaultKey` in the private services file, a random value of at
least 32 characters kept outside the database backup. `google.vaultKey` is
used when it is missing. Changing the value makes saved keys unreadable, and
owners must add them again. An optional `youtubeKey`, a free YouTube Data API
key limited to that API, lets owners enter a channel @name instead of its ID.
Google Analytics also needs the Analytics Data
API, the Analytics Admin API and the `analytics.readonly` scope enabled for
the same OAuth client.

## Start with one question

A practice wants to know whether a new booking button helped. In
**Import data**, download the daily template. Replace the example with
counts for the practice, including days when the count really was zero.

```csv
date,source,metric,count,tag
2026-10-05,cal,bookings,2,
2026-10-06,cal,bookings,0,
2026-10-06,forms,phone_taps,5,
```

Preview the corrections before saving. A second identical import changes
nothing. **Weekly review** shows coverage and lets you inspect monthly
totals and the last 50 corrections. Five taps do not establish five calls.
A dash means no reading. Keep names, message content, appointment details,
customer identifiers and private URLs out of uploads and campaign names.

- Accept up to 730 daily readings per file, 128 KiB before conversion
  and 64 imported or synchronized series per workspace. **Import data**
  shows the earliest accepted date. Daily totals cover today, the previous
  365 dates and any earlier days needed for 52 complete Monday–Sunday
  weeks. On Sunday the oldest Monday falls 370 days back. Use the
  template or a GA4 export reduced to
  `Date,Sessions,Key events`. Use whole counts without thousands separators.
  Each GA4 date produces two readings. Split larger files by date.
- With all seven dates present, review a value for a weekly check-in or
  choose a starting Monday to fill blanks automatically. GA4 sessions or
  Matomo visits can supply manual traffic. Use matching form counts,
  booking creations or a configured Plausible goal for outcomes. Choose
  a goal with the same meaning. Stopping a mapping preserves earlier weeks.
  Correct an already saved check-in separately.
- Under **Preferences**, choose four or eight weeks per comparison and
  enter closure Mondays. A missing or closed week blocks the comparison.
  Fewer than five outcomes in either period gets a low-volume warning.
  Website summaries and navigation support English, Italian, German,
  French, Spanish and Portuguese. Detailed controls, provider labels and source alerts use English.
- In **Campaigns**, generate a unique link on your site. Use a public path
  and a distinct lowercase ID for each placement, up to 24. Import
  `campaign,sessions` or `campaign,goals` using that ID as the tag.
  GA4 can also check one ID per day in rotation. Untagged pageviews do
  not become campaign clicks.
- A maintainer can add a website and project under **Workspaces**. Use
  **Compare** to bring the other workspace into the same weekly review.
  Compare release dates with observed totals. The reports stay separate.
  One release and a traffic spike in the same week cannot prove causality.

## Compare how people find you

Open **Acquisition** in a website or project workspace. Compare
campaign IDs, GA4 channels or business locations for 1, 4, 8, 13 or
26 completed weeks against the previous period of the same length.
Choose an ending Sunday and the measure to rank. The earlier period
appears first. Pin a measure to **Portfolio** or download the selected
comparison as CSV. Use **Trends** to review individual weeks.

For example, a workshop link brought 42 sessions and seven goal events
one week, then 56 sessions and seven events the next. That works out to
12.5 events per 100 sessions in the second week. Check whether the page
delivers what the invitation promised. The calculation uses whole-period
totals. It can exceed 100 when a session has several events. It cannot
tell you how many people booked. A campaign and a channel may include
the same sessions. Keep the two reports separate.

The workspace shows one weekly suggestion in English, Italian, German,
French, Spanish or Portuguese. It requires two complete weeks, at least ten in the first
week and a change of at least 30%. Declines come first, then larger
relative changes. A planned closure blocks the suggestion. Open it to
see the matching location, placement or channel. This adds no email,
scheduled jobs or external requests. Detailed controls use English.

### Bring historical reports

In **Import data**, download a channel, campaign or location template.
Keep one row per date and label, using the original reporting calendar.
Leave unavailable counts blank. A zero is an observed count. The daily
import limits above apply. Check the preview before saving. Changing a
reviewed date in another session requires a fresh preview.

Use the [GA4 session dimensions](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema)
with one breakdown at a time. Reduce the file to the four columns shown.
Keep whole counts only. Remove summary rows, custom groups, personal
details and unnamed campaigns. Use the same lowercase public campaign
ID as your link. The board also accepts historical IDs without a saved
link. A saved link shows the intended placement for its ID. Reusing an
ID for multiple placements makes them indistinguishable.

```csv
Date,Session default channel group,Sessions,Key events
20261005,Organic Search,29,2
20261005,Email,9,0
```

```csv
Date,Session campaign,Sessions,Key events
2026-10-05,workshop,6,1
```

For a local business, use a short stable location ID for each profile.
Keep phone button taps separate from answered calls, directions from
visits and website clicks from enquiries. A click can happen without
a booking.

```csv
Date,Location,Website clicks,Call clicks,Direction requests
2026-10-05,studio,11,0,3
2026-10-06,studio,10,,2
```

Alternatively, open **Google Business Profile history** and choose a
saved [daily metrics response](https://developers.google.com/my-business/reference/performance/rest/v1/locations/fetchMultiDailyMetricsTimeSeries)
up to 512 KiB from one location. Verify the location before assigning
its ID. Riscontro reads website clicks, call clicks and direction requests
without subgroups. The browser extracts just supported daily readings
and your location ID before sending them for preview. Select a shorter
date range if the file exceeds 730 readings. A dated point with an
omitted value [means zero in this format](https://developers.google.com/my-business/reference/performance/rest/v1/TimeSeries).
A date with no point stays unknown. This is a file import. It requires
no Google credentials in Riscontro.

## Review your portfolio

Open **Portfolio** to check all websites and projects you own. A guest
summary never grants access to the owner's board. **Needs attention**
filters for source problems, overdue GitHub replies, missed weekly targets,
incomplete reports, selected declines and provider waits. A decline needs
two comparable weeks, at least ten in the earlier week and a fall of at
least 30% in a supported count such as enquiries or downloads. These
flags are prompts to investigate. They do not send new notifications.

**Trends** shows up to 52 completed Monday–Sunday weeks. Choose a measure
and **Pin to portfolio** to keep the board focused on it. The board has
one week per side. In Trends, select a week ending and compare one, four,
eight, thirteen or twenty-six weeks with the preceding period. **Also show**
lets you check a second measure over the same dates. Each chart has its
own scale. Search, analytics and imported readings retain the source's
calendar dates, so a change in visits cannot be attributed to an individual
enquiry or download.

- A weekly check-in is one reading. A daily total needs seven observed dates.
  Incomplete weeks show the reported values but cannot establish a full
  period total. Provisional counts and planned closures also block comparisons.
- GitHub stars, forks and open issues (including PRs) use the latest
  snapshot in a week. Compare only observed Sunday endpoints. A change
  in stars is a net difference.
- **Add a milestone** marks an event in a completed week. Keep up to 52
  named milestones. Website changes and up to 104 recent release tags
  also appear on the timeline. **Compare around** excludes the event week
  and uses full periods before and after it. If there are too few weeks,
  try a shorter period. Other events could have affected the result.
- **Download 52 weeks** exports just the selected series with dates,
  recorded values, coverage and status. Missing values are blank. Use
  a separate export for a second measure. The board and charts read
  stored data on demand and never trigger a provider refresh.

## Fill missing dates

Open **Acquisition** or **Trends** and choose a measure and period.
An email channel might show 49 sessions in the previous week but only
six reported days in the selected week. Open **1 missing date** to
see which date needs a count. If your analytics report shows 14 sessions
for that date, enter 14. If it confirms zero, enter 0. Otherwise leave
the field blank.

1. For a longer gap, use **Use a CSV instead** and **Download missing dates**.
   The template includes the source, measure and tag. Edit only the
   count column. Keep one row per date and save a comma-separated UTF-8
   file up to 128 KiB. Choose the file and load the counts.
2. Select **Review missing readings**. Check the dates and counts. Editing
   any value clears the preview. Changing reports discards the draft.
3. Use **Save missing readings**. The report refreshes with the same
   comparison when those dates are still available. If another import
   or sync filled a date in the meantime, the entire submission stops.
   Reopen the report to see the remaining dates.

Only the selected comparison weeks are eligible. Planned closures and
the excluded week around a milestone stay out of the editor. Missing
days outside this period stay untouched. An incomplete week still
blocks a comparison. Existing readings, including zero, are protected.
To correct a recorded count, use the regular **Import data** preview.

This editor works on existing daily series. Use the original source
for snapshots, event deliveries, health checks and lifetime email
reports. Edit weekly check-ins separately. Package history has its
own import below. Widening the supported range cannot restore records
already removed by an earlier release.

## Recover package downloads

Open a project that tracks npm or PyPI. Under **Import data**, choose
**Recover package downloads**. Select the registry and download the
four-week daily CSV template, or choose **Provider JSON** for a saved
npm range or PyPI Stats overall report without mirrors. Use the exact
package and only daily download counts. Follow the
[history file formats](history-and-capacity.md#import-daily-files).

Preview a single file up to 96 KiB covering completed UTC dates on or
after the start date shown in **Import data**. The file is sent to your private installation. Never
include credentials or personal data. An explicit zero is a measurement.
A blank CSV count leaves a gap. Review missing dates and overlaps before
saving. One conflicting count blocks the file. If another check fills a
gap, preview again. Template, preview and save requests share a limit of
48 per workspace per UTC day.

The import uses the existing package history storage and adds only
unpublished dates. Later collection can replace those dates. In Trends,
file counts and live counts remain separate measures. Only completed
weeks appear, and the most recent npm day can still be provisional.
For older dates or larger archives use the operator workflow.

## Count verified Netlify enquiries

Use **Import data → Count verified Netlify enquiries** on a trusted device.
Download the [verified submissions CSV](https://docs.netlify.com/manage/forms/submissions/)
for a single contact form. The file may contain private messages. Keep
the original out of Git and remove it when finished.

1. Choose the CSV, the completed dates to count and your reporting time
   zone. Use the same form and time zone on every import. To preserve
   privacy, the workspace keeps one Netlify series per time zone.
2. Count on the device. Missing days stay unknown unless you confirm that
   the export covers the entire period. Only select that option if the file
   includes all verified enquiries for those days. For a period with no
   submissions at all, enter confirmed zeros in the daily template.
3. Download counts only, or preview the daily totals in Riscontro.
   The browser sends the series name, reporting zone, dates and counts for
   preview. Saving requires a separate confirmation. Reimporting corrects
   matching dates without adding duplicates. To remove an earlier positive
   count, explicitly include the corrected zero.
4. A complete week can fill a blank **Enquiries** check-in. Keep bookings
   separate. A confirmed contact submission cannot establish a booking.

Use a UTF-8 comma-separated file up to 4 MiB and 25,000 submissions.
Use one timestamp column named `created_at`, `Submitted At`,
`Submission Date` or `Date Created`, with ISO timestamps including seconds
and an offset or Z. Rename a different export header locally if necessary.
Quoted multiline messages are ignored. If an ID or Submission ID column
is present, duplicate IDs with identical timestamps count once. Conflicting
dates are rejected. Without IDs, each row counts once.

## Search Console

For self-service consent, put a private `services.json` beside
`invitations.json` with mode 0600. Set `google.clientId`, `google.clientSecret`
and a separate randomly generated `google.vaultKey` of at least 32 characters.
Use an OAuth web client with the exact HTTPS callback path
`/account/google-return`. Exclude callback query strings from proxy logs.
Protect the vault key separately from database backups. Changing it
requires reconnection. Complete any Google consent and access review
for your deployment before offering this option.

In **Connections**, authorize read-only Search Console access, preview
the matching HTTPS URL-prefix property and then start daily totals.
Authorization alone saves no search totals. The one-use state expires
after ten minutes. The refresh token is encrypted and bound to the workspace
and hostname. **Revoke Google access** asks Google to revoke the grant.
Stopping connections locally only forgets it. Existing operator grants
remain under operator control.

**Search pages** adds a separate [page report](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
over two complete Pacific weeks. It rejects responses above 2,500 rows
and ignores URLs with query strings. The review can suggest up to three
pages losing at least five clicks with complete dates, then follow a
selected page through the change. Missing rows remain unknown. Google
can omit pages. Never add these clicks to property totals.

## Other connections

Place operator grants in the original owner's invitation under `tools`.
Additional workspaces do not inherit them. Validate ownership and scope
before configuring a credential. Never put credentials into the browser.
Restart after changing private files. A scheduled provider needs an
explicit **Connect** in the matching workspace.

| Source                                                                                                                                                           | Setup and interpretation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [GA4](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema)                                                                            | Set `ga4.property` to the numeric property ID and provide `clientId`, `clientSecret` and `refreshToken` under `ga4` with analytics read access. Preview up to 28 completed days per request. Daily sync revisits 21 dates and a rotating campaign over 28 dates. Keep the property calendar. Sampled, thresholded, truncated or fractional results are refused.                                                                                                                                                                                                                                      |
| Plausible, Umami, Matomo, Bing                                                                                                                                   | Use up to four entries in `analytics`, each with one full Riscontro `config` containing one matching connection and resource, plus `token`. Use a matching project website for Umami, exact site ID for Plausible, unprefixed site traffic for Matomo and exact HTTPS prefix for Bing. An optional `goal` selects a [Plausible Cloud goal](https://plausible.io/docs/stats-api). Follow the [self-hosted setup](self-hosted-provider-adapters.md) for private endpoints. Preview up to 28 days, two for Matomo. Daily checks use 21 dates, one for Matomo. Provider retention can narrow the result. |
| GitHub response queue                                                                                                                                            | Connect a project with a public repository. Inspect up to four external threads among its ten oldest open issues and PRs. Examine up to 30 comments and 30 reviews per thread. Ignore bots and the opener's own replies. `githubRoles` defaults to OWNER, MEMBER and COLLABORATOR. Response times cover observed replies only.                                                                                                                                                                                                                                                                       |
| [Package dependents](https://docs.deps.dev/api/v3alpha/#getdependents)                                                                                           | Select an exact version. Check weekly for npm, or PyPI if there is no npm package. Direct and indirect counts may overlap. Missing versions stay unknown.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| [LinkedIn](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/organizations/organization-social-action-notifications?view=li-lms-2026-09) | Use an approved organization grant and one of the [Page notification modes](#linkedin-page-notifications). Review up to 20 links. No personal-feed search.                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [YouTube](https://developers.google.com/youtube/data/reference/rest/v3/search/list)                                                                              | Set `youtube.key` and `youtube.term`. Review up to ten recent video matches. Save or dismiss candidates for seven days. The same controls apply to LinkedIn. Disconnect to remove the source's candidates and decisions. Check provider terms and quota before enabling.                                                                                                                                                                                                                                                                                                                             |
| [Mailchimp](https://mailchimp.com/developer/marketing/api/reports/get)                                                                                           | Set `mailchimp.key`, `region` such as `us1` and `campaign` under `mailchimp`. Refresh sent, click and unsubscribe totals for that campaign by send date. These are lifetime campaign counts.                                                                                                                                                                                                                                                                                                                                                                                                         |
| [Stripe payments](https://docs.stripe.com/api/balance_transactions/list)                                                                                         | Set `tools.stripe` to a restricted read key for balance transactions. Check charges, refunds and associated fees in currency minor units over 14 completed UTC days. Refuse truncated reports above 100 rows. Keep currencies and refund dates separate. This grant cannot configure subscription billing.                                                                                                                                                                                                                                                                                           |
| Website health                                                                                                                                                   | Run the [bounded site audit](site-audit.md) separately, then import the JSON file for the exact HTTPS origin. Accept up to 50 findings from the last 30 days. The server stores codes, severities and public paths. A timeout does not verify a repair. No server-side crawl starts from this form.                                                                                                                                                                                                                                                                                                  |

## LinkedIn Page notifications

For ongoing collection, set `tools.linkedin` with `organization` as a
numeric string and `clientSecret` for the LinkedIn app. Enable the
connection before registering the HTTPS callback at `/hooks/linkedin/UUID`.
Use a dedicated app and a Page administrator with the required permissions.
The operator manages subscriptions, authorization and renewals outside
Riscontro. The endpoint answers the single-app
[validation challenge](https://learn.microsoft.com/en-us/linkedin/shared/api-guide/webhook-validation)
and verifies each signed batch. It accepts up to ten notifications per
batch and 250 distinct mentions per UTC day. Only mentions of the exact
organization with an activity link are shown. Post text and subscriber
details are discarded. Disconnect to stop accepting events.

For an initial import or recovery, use `organization`, `token` and a supported
YYYYMM `version` in place of the webhook configuration. Connect to request
one check, then use **Recover missed mentions** as needed. Limit setup
and recovery to four requests per day. There is no recurring polling.

## Signed deliveries

Get the workspace ID in **Preferences** under **Plan and account data**.
Choose separate random keys of 32–256 non-whitespace characters per
workspace and endpoint. Send HTTPS POSTs without cookies. Never log bodies.

- Set `tools.ingestKey` for `/hooks/totals`. The body is a UTF-8 JSON object
  such as `{"rows":[{"day":"2026-10-05","source":"forms","metric":"enquiries","count":3}]}`.
  Use `x-riscontro-workspace` for the workspace UUID, `x-riscontro-time`
  for Unix seconds and `x-riscontro-signature` for lowercase hexadecimal
  HMAC-SHA256 of `seconds + "." + uuid + "." + rawBody`. Use an 8 KiB
  maximum and five-minute tolerance. Deliver an absolute daily total.
  Use a later timestamp for corrections.
- Set `tools.calKey` for [Cal.com](https://cal.com/docs/api-reference/v2/webhooks/create-a-webhook) at
  `/hooks/cal/UUID`. Created, cancelled and rescheduled bookings have
  separate counts. Appointment-day rows regroup those events by planned
  date when available. They do not measure attendance or remaining slots.
- Set `tools.sponsorKey` for [GitHub sponsorship](https://docs.github.com/en/webhooks/webhook-events-and-payloads#sponsorship)
  deliveries at `/hooks/sponsors/UUID`. Starts and cancellations use
  delivery date. Earlier commitments and current recurring income are unknown.
- The latter two endpoints verify provider signatures on up to 64 KiB.
  Only aggregates and keyed deduplication references persist. The
  `events` tag is reserved. A day without a delivery has unknown coverage.

## Delivery and subscription limits

Optional daily notices compare waiting threads, source failures, health
errors and complete-week outcome declines of at least three and 30%.
Choose a UTC hour and waiting threshold in **Preferences**. Unchanged
counts are suppressed. Recovery can send another notice. Delivery uses
email or an operator-configured `tools.slack` incoming webhook. The connections queue can run up to four jobs per pass and apply up to
32 already available public reports. Connections shows the earliest
scheduled check. Provider delays and other due work can postpone it.

A GitHub response report can be reused for 24 hours for the same public
repository and staff roles. Package dependents can be reused for seven
days for the same registry, package and version. Only normalized public
summaries are shared. They retain the original observation time and expiry.
Workspace settings, private provider data and notifications stay separate.
Anonymous summaries may remain in the cache until expiry after a disconnect.

The GitHub response queue allows 36 HTTP attempts per rolling hour per
installation. Each new check requires room for nine attempts, even if it
only needs one. Comments, reviews and failures count. A provider pause
keeps the original order of waiting jobs. Cache hits and unrelated sources
can continue. The main public project collector has its own budget. Both
use the host's [anonymous GitHub allowance](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api),
so the queue limit does not guarantee a refresh time.

The default service accepts invitations and up to three workspaces per
account. Optional `services.json` settings are independent.

- `signupLimit` from 1 to 1,000 opens email registration with that cap.
  Removing the setting disables access for accounts admitted only by
  registration. Apply proxy rate limits and monitor mail usage.
- `billing` requires `apiKey`, `webhookSecret` and a recurring Stripe
  `price` ID. Configure Checkout, the customer portal and
  [subscription events](https://docs.stripe.com/billing/subscriptions/overview) for
  `customer.subscription.created`, `updated` and `deleted` at
  `/hooks/billing`. Test with Stripe test mode first. A verified delivery
  triggers a current subscription lookup. Only active or trialing
  subscriptions for the configured price receive higher limits.
- With billing enabled the standard limit is two workspaces and paid
  accounts get ten. Daily signed totals limits are 96 and 480 per workspace.
  Combined booking and sponsorship event limits are 250 and 2,000.
  Downgrading preserves existing workspaces and history. New workspace
  creation waits until the account is below its limit.
  These limits are implementation bounds, not a capacity or pricing promise.

## Account removal and restore

A workspace can share its name, week and first three summary lines with
up to five existing accounts. Revoke in **Workspaces**. Access is checked
again on the next request. Changing the sign-in address requires codes
at both addresses. The original invitation still identifies operator grants.

Export each workspace separately. A workspace archive supports up to
30,000 daily readings. Larger exports stop with an error so that a
partial file cannot be mistaken for a complete one.

Revoke provider access and cancel any
subscription before requesting removal. Email confirmation blocks sign-in
and stops jobs for all workspaces. The operator then removes invitation
grants, stops the service and inspects the exact deletion request.

```sh
node dist/hosted/removal.js "$ROOT"
node dist/hosted/removal.js "$ROOT" "$REQUEST_ID"
```

Only after verifying the preview, append `--apply` to the second command
to purge the selected account. Keep the current `.removed` directory
independent of older backups. Before starting a restore, place the
current ledger into the restored directory and keep outbound traffic
disabled. Startup blocks restored accounts in the ledger. Repeat the
offline purge before reconnecting. The service's own
[daily copies](hosted.md#recovery-and-limits) expire after seven days. Set and
enforce an expiry for copies elsewhere. External mail, provider accounts and backups are outside this
command's reach.
