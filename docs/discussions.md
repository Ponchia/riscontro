# Follow public discussions about a project

Lifecycle: current

Use a source checkout with Node.js 24.15 or newer, `npm ci` and
`npm run build`. These commands work with a registered local SQLite
installation. They do not create an installation, change a provider
schedule or require a social login.

## Try a review privately

[Compare four synthetic events in your browser](https://docs.zeno.observer/riscontro/discussions/)
or use the full dashboard from a source checkout.

Run `node dist/cli.js demo --serve`, sign in locally and choose **Bronto UI**.
Open **Public discussions** and select **Compare activity**. The synthetic
post sits three days after a release. Compare seven days on each side.
Downloads and views rose, but the release could also explain the change.
Check the release window separately before deciding whether to repeat
the promotion. Switch to 28 days to see how missing evidence is withheld.

The dashboard compares each source in its own calendar. It omits the UTC
post date by its date label in each calendar. These are whole days, not
elapsed hours since the post. The comparison can extend beyond the report
dates. The nearby release warning covers only annotations in the loaded
report. Expand the report dates when checking other events. The next check
uses comparable daily counts only. There is no cross-site user matching,
conversion attribution or estimate of unique people.

## Find a conversation

The examples use the project `sample` and its resource `repository`. Replace
them with the IDs in your installation. Add `--db FILE` for another local
database. An optional `--config FILE` must match the installed configuration.

**An explicit `--fetch` sends the public search term to the named provider**,
even during preview. Only use publicly disclosed project names, account IDs,
tags and links. Review any private repository or unpublished site first.
The local project ID, reporting data and provider credentials stay local.

```sh
node dist/cli.js mentions sample --resource repository --source bluesky --tag ExampleLib --fetch
node dist/cli.js mentions sample --resource repository --source bluesky --account did:plc:aaaaaaaaaaaaaaaaaaaaaaaa --fetch
node dist/cli.js mentions sample --resource repository --source bluesky --fetch
node dist/cli.js mentions sample --resource repository --source hacker-news --fetch
```

- **Bluesky tags** use up to 48 ASCII letters, digits or underscores,
  starting with a letter. Omit the hash. A match needs a tag facet or a
  record tag. Ordinary text containing the name is insufficient.
- **Bluesky account mentions** require the stable `did:plc` of the product
  account. The example is synthetic. A mention facet must name that DID.
- **Link searches** use the configured GitHub repository, npm package,
  PyPI project or Plausible site. Select an unscoped resource. Bluesky
  links must occur in a link facet or external card. Hacker News searches
  story URLs. Links must match the host and the project path or its
  descendants. A fork or similarly named repository is a different target.

Search is best effort. Each invocation requests one page of 50 candidates
through [Bluesky search](https://bsky.social/about/blog/05-31-2024-search)
or [Hacker News search](https://hn.algolia.com/api). Results can be sparse,
ranked, delayed, denied or incomplete. Bluesky post links currently require
a PLC author DID and a lowercase alphanumeric post key. No result is proof
of zero mentions. Keep using the source directly when search access is limited.

## Find social referrals

Open **Read project briefing** or use the Markdown and MCP project
briefs. **Social referrals** lists up to six host readings, starting with
networks that have no tracked posts in the report period. A network can
appear even without a post importer. Check your own campaigns and public
mentions before drawing conclusions. A referring host cannot identify
a post, author, person or conversion.

Riscontro reads the existing project breakdowns. No new searches run.
It recognizes selected exact hostnames for LinkedIn, Bluesky, Hacker
News, DEV, Stack Overflow, mastodon.social, Reddit, X and YouTube. It skips
unrecognized referrers and ambiguous duplicate rows.

- GitHub uses the latest returned top-ten list per repository. Choose at
  least 14 days so a whole rolling snapshot can fit inside the report.
- Cloudflare uses the latest returned day per host for observed
  pageviews. Sampled rows are excluded.
- Matomo shows the latest returned day of referrer visits in site time.
  The provider can limit this list.

Only positive supported readings appear. Counts from different hosts,
resources and dates stay separate. A missing row can reflect limited
coverage, the report detail cap or a stripped referrer. Post counts use
UTC publication days across the selected project window. Multiple rows
for one network share that count.

## Save public posts and videos

Use the source checkout. Start with a post you can verify is public.

1. In the private dashboard, open **Discussions** and expand **Prepare
   posts for import**. Choose one project and resource.
2. Paste a public post link, enter the original UTC publication day,
   select the type and confirm visibility. Choose **Add to draft**.
   Repeat for up to 100 posts within your configured row limit.
3. Choose **Download posts JSON** before filtering, refreshing or
   leaving the inbox. The draft stays in this view. The dashboard reads
   your catalog once on opening and never sends the links to a server.
4. Move `posts.json` into the ignored `.riscontro/` directory and preview
   with the command shown. Check the database path, especially for a
   custom installation. The draft contains no project or resource IDs.
   Import on the matching SQLite installation with the CLI.

The form detects the network from the pasted link. One file can mix
networks. Leave unknown counts blank. A zero is a measured value.

| Network  | Accepted links                          | Optional fields                        |
| -------- | --------------------------------------- | -------------------------------------- |
| LinkedIn | Feed update or public activity post     | `comments`, `reactions`                |
| Reddit   | Thread permalink or `redd.it` post link | `comments`                             |
| X        | Status on `x.com` or `twitter.com`      | `replies`, `likes`, `reposts`, `views` |
| YouTube  | Watch, Shorts, live or `youtu.be` link  | `comments`, `likes`, `views`           |

Use the thread URL for Reddit. Individual comment links and share links
that require a redirect are skipped by the form and refused by the CLI.
Riscontro keeps the platform ID and discards usernames, titles and tracking
parameters. The link can still reveal an author. Mark your own campaign
as a promotion to separate it from other mentions.

```sh
node dist/cli.js mentions sample --resource repository --source reviewed --input .riscontro/posts.json
```

Inspect the preview. Add `--only DISCUSSION_ID --apply` to save a single
match or `--apply` to save the batch. Use the same command with a later
[observation day](#update-comment-and-reaction-counts) to compare counts.
These reviewed imports use no provider requests, accounts or recurring
searches. Keep the files private and verify visibility yourself.

## Track LinkedIn posts

The [mixed draft](#save-public-posts-and-videos) accepts LinkedIn links.
The LinkedIn-only importer still accepts older files and saved Posts API
responses. You can also write a private JSON array as `linkedin.json`. Use
the original publication date in UTC. Mark your own campaign or another
promotional post as `promotion`. For other relevant posts use `mention`.
Comments and reactions are optional. Omit unknown counts.

```json
[
  {
    "visibility": "PUBLIC",
    "url": "https://www.linkedin.com/feed/update/urn:li:activity:7123456789123456789/",
    "date": "2026-03-05",
    "kind": "promotion",
    "comments": 3,
    "reactions": 18
  }
]
```

```sh
node dist/cli.js mentions sample --resource repository --source linkedin --input linkedin.json
```

Preview first. To keep one match, repeat with `--only DISCUSSION_ID --apply`.
Open **Public discussions** for dates that include the post and choose
**Compare activity**. Check nearby releases and first-party campaigns before
interpreting changes in downloads. A tagged promotion can be useful context
even if nobody replies.

Feed links can identify an activity, share or ugcPost. Public
`/posts/…-activity-ID-…` links are reduced to the activity ID. Tracking
parameters, slugs and fragments are discarded. Keep a consistent identifier
type across files. The same post may have a share ID and a different
activity ID. Riscontro cannot join them reliably.

### Update comment and reaction counts

For a single reviewed post, go to **Discussions** and use **Open original**.
Choose **Check counts** on the same row. This action appears on manually
tracked links once a new reading is possible. It is unavailable in demos
and for API results. Enter each previously recorded count again, including
zero. The form shows the saved value and the net change. A new counter
has no previous value to compare.

Confirm public visibility and download the update. Place it in
`.riscontro/` and preview with the command shown. Verify the project and
changes before adding `--apply`. The command selects only that discussion.
If the database has changed, rely on the fresh CLI preview.

### Check a batch

Open the public post again, check its visibility and record the counts
you can see. Keep its original publication date, link type, resource and
classification. In the draft, fill **Counts checked (UTC, optional)**
after adding all the posts. This extra date goes into the command only.
It resets when you add or remove a post. Leave it blank for an ordinary
import.

For example, to compare a file of counts reviewed on March 10, run

```sh
node dist/cli.js mentions sample --resource repository --source reviewed --input .riscontro/posts.json --observed-on 2026-03-10
```

Verify the preview. For one post, repeat with `--only DISCUSSION_ID --apply`.
The original publication day stays on the project timeline. A change such
as `Comments 2 → 5 (+3)` is a net difference. The latest count becomes
the new baseline. [Engagement history](growth.md#read-the-evidence)
retains up to 90 dated readings.

Use one observation day for the whole file, from the last publication
through today in UTC. Include at least one counter per post and all counts
previously saved for a post. Zero is valid. An identical replay leaves
the entry unchanged. Older observations, conflicting counts on the same
day and changes to an existing classification stop the batch before
writes. A first dated check can replace an undated reviewed link. Only
use a newer reading for that first comparison. This option is unavailable
for API responses and live searches.

### Match an organization or hashtag

If you already have authorized [LinkedIn Posts API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api)
data, save a post object, an `elements` response or a batch `results` response.
Choose one selector. These examples use synthetic identifiers.

```sh
node dist/cli.js mentions sample --resource repository --source linkedin --account urn:li:organization:1234 --input posts.json
node dist/cli.js mentions sample --resource repository --source linkedin --tag ExampleLib --input posts.json
```

Only public, published posts qualify. The account selector includes
posts authored by that Page and explicit organization mentions in other
posts. Review individually when one Page represents several products.
The tag selector matches the structured hashtag in the commentary. It
does not determine who owns the account. Plain words do not match.
The date comes from `publishedAt` in milliseconds. Post text, author
fields and organization identifiers are discarded. The stored link can
still identify an author. Original links may require a sign-in.

Briefs count Page posts and marked promotions as a subset of tracked
posts. This count does not classify spam or establish independent adoption.
Files are limited to 2 MiB and 100 records or the lower configured limit.
Reimporting without `--observed-on` leaves a tracked entry unchanged. An offline import
cannot verify the contents or later visibility changes. Keep inputs private.
LinkedIn uses saved input only. It cannot run in a watchlist or with
`--fetch`. Riscontro never signs in, scrapes a feed or posts a reply.

## Find a hashtag on mastodon.social

Use the [hashtag timeline](https://docs.joinmastodon.org/methods/timelines/#tag)
to check a project tag, or import an authorized JSON array of
[statuses](https://docs.joinmastodon.org/entities/Status/) from that timeline.
An offline import works without provider access.

```sh
node dist/cli.js mentions sample --resource repository --source mastodon --tag ExampleLib --input statuses.json
node dist/cli.js mentions sample --resource repository --source mastodon --tag ExampleLib --fetch
```

The live query requests up to 40 local posts from mastodon.social.
It covers only that server. Access can change. If anonymous searches
are unavailable, use authorized saved data. No result establishes that
a hashtag has gone unused.

Use the same tag syntax as Bluesky. Riscontro compares the structured tag
name without regard to ASCII case. It keeps public original posts with
a matching local account, post ID and permalink. It skips boosts, remote
accounts and non-public posts, including unlisted posts. Replies, favourites
and boosts are separate counters. The permalink identifies the account.
Review matches before adding `--apply`. A deleted or edited post may no
longer appear in future searches. Use `--forget` to remove its snapshot.

## Find articles and support questions

Choose **Bronto Annotations** in the source demo. Its synthetic discussion
panel shows a tagged DEV article and a Stack Overflow question. Select
**Show unanswered only** to isolate the question. Check the original for
a newer reply. Repeated questions can suggest improvements to the docs.

Choose a project-specific tag. A language or framework tag can match
unrelated projects. Preview first. Use `--only` to keep one match.

### DEV Community

```sh
node dist/cli.js mentions sample --resource repository --source devto --tag examplelib --fetch
node dist/cli.js mentions sample --resource repository --source devto --tag examplelib --input articles.json
```

[DEV article search](https://developers.forem.com/api/v1#tag/articles/operation/getArticles)
requests one page of published articles for one lowercase alphanumeric tag
up to 30 characters. Results can favor popular articles. Saved input is the
JSON array from this endpoint. Riscontro checks `tag_list`, article type and
the DEV permalink against the slug. It uses publication dates, comments
and public reactions where available. It discards off-site canonical URLs,
titles, article text and author profiles. A changed permalink can appear
as a new match.

### Stack Overflow

Read a saved [questions response](https://api.stackexchange.com/docs/questions)
with an `items` array or search anonymously. Choose a single lowercase tag
up to 35 characters. Quote shell arguments containing punctuation.

```sh
node dist/cli.js mentions sample --resource repository --source stack-overflow --tag examplelib --input questions.json
node dist/cli.js mentions sample --resource repository --source stack-overflow --tag examplelib --fetch --quota-root /private/quota
```

The live query requests up to 50 questions by recent activity. Riscontro
checks the exact tag and the Stack Overflow question ID against the link.
The dashboard uses creation dates, strips titles from links and shows view
counts when present. An open question with zero answers at the last check
gets a follow-up flag. A question with replies but no accepted answer does
not qualify. Closed, locked and migrated questions are excluded from the
flag. A live match refreshes its status. A question missing from the next
page retains the previous snapshot. Riscontro never posts a reply.

**Share one quota directory across installations behind the same public IP.**
Choose an existing private directory controlled by the operator on a local
filesystem with SQLite locking. Pass `--quota-root DIR` to live Stack Overflow
queries, including watchlists. Saved input and offline plans need no quota
directory. Multiple hosts with separate directories cannot coordinate
requests. Use one collector for the shared address.

Even an online preview records request limits in `.riscontro-stack.db` and
uses `.riscontro-stack-lock.db` inside that directory. The ledger contains
query hashes and wait deadlines. It keeps no response bodies or credentials.
It prevents concurrent requests and reserves a minute for each identical
query before dispatch. Wait before rerunning a preview with `--apply`.
The [provider's backoff](https://api.stackexchange.com/docs/throttle) can
pause all question searches for longer. Exhausting the reported shared quota
pauses them for 24 hours. Transport errors trigger at least a minute's pause.
Keep these files between runs.

## Keep selected matches

Preview returns a discussion ID for each match. Pass the same search with
`--only` and a copied ID to keep one match. A new search can return a different
page. If that ID is absent, nothing is saved. Omitting `--only` applies all
matches in the new response. Add `--json` for machine-readable output.

```sh
node dist/cli.js mentions sample --resource repository --source bluesky --tag ExampleLib --fetch --only DISCUSSION_ID --apply
node dist/cli.js mentions sample --json
```

For offline work, save an authorized search response privately. Replace
`--fetch` with `--input FILE`. Supply the original JSON object containing
`posts` for Bluesky or `hits` for Hacker News. A file can contain personal
data. Keep it outside the repository. Riscontro checks structure and match
evidence but cannot authenticate a file. Here is a minimal synthetic example
for a resource pointing at `example/library` on GitHub.

```json
{
  "hits": [
    {
      "objectID": "123",
      "_tags": ["story"],
      "url": "https://github.com/example/library",
      "created_at": "2025-01-03T11:00:00Z",
      "points": 17,
      "num_comments": 3
    }
  ]
}
```

```sh
node dist/cli.js mentions sample --resource repository --source hacker-news --input stories.json
node dist/cli.js mentions sample --resource repository --source hacker-news --input stories.json --apply
```

The example ID is illustrative. Open original links only for real matches.
Each response is limited to 2 MiB and the smaller of 100 records or
`settings.maxRows`. Each project can keep up to 500 discussions. Narrow
the result or use `--only` as you approach the limit.

## Revisit or remove a match

Run the search again with `--apply` to refresh counts for posts still in the
results. A post appears once per project even when several searches match.
Its first resource and original date remain fixed. A later live match on
that resource can refresh the summary. Saved files only fill new matches
unless you [explicitly date a manual review](#update-comment-and-reaction-counts).
An absent post stays recorded until removed. The inbox displays its
latest snapshot. **Impact timeline → Engagement** shows the last reading
per UTC day. Forgetting the post removes that local series.

### See what changed since the last check

Repeat a live search to compare each match with the snapshot already
stored for this project. A preview keeps the old baseline. Applying the
refresh replaces it. For example, `Replies 2 → 5 (+3)` means the visible
count grew by three. Replies may have been added and removed in between.
Only counters present in both snapshots can change. A missing counter,
a different match label or a newer check date alone gives no change.

The private JSON result includes `change` on affected posts. It gives the
previous check date or `Saved file`, the counters that moved and any
question status transition. A saved file may be undated. A closed or
restricted question has no comparable answer count. An answer can still
leave the problem unresolved. Review the thread before acting.

Changes are available in the command result for that run. Save the output
privately if you need to refer back to it. The dashboard continues to show
the latest saved counts.

Open the private project report for dates containing the post. **Open
original** leaves the dashboard for the public site. It sends no dashboard
referrer. The dashboard never loads the original automatically. Private
reports, backups and saved reviews can include the source permalink,
the date, the match label and public counts. Links can identify the
Bluesky, Mastodon or DEV account.
The collector discards post text, profiles, submitted links, images and
raw responses. Keep exported evidence private.

```sh
node dist/cli.js mentions sample --forget DISCUSSION_ID
node dist/cli.js mentions sample --forget DISCUSSION_ID --apply
```

Removing one entry changes the current timeline. It does not erase existing
backups or frozen reviews, suppress future matches or delete anything at
the source. Keep a [restorable backup](operations.md) before applying changes.

## Check several projects together

The [local monitor](growth.md#run-automatic-checks) can apply a reviewed
watchlist on an interval and archive new alerts and completed weeks.

Use a private watchlist to repeat the same searches in one SQLite
installation. Start with `mentions` to check the match quality of each
search. Watchlist apply tracks every matching post except ignored IDs. Use individual searches
and `--only` when you need to choose each result yourself.

### Build a watchlist in the dashboard

1. In **Discussions**, open **Build a search watchlist**. Choose a project
   and resource, then choose what to match. The builder offers enabled
   resources mapped today in UTC. Link searches require an unscoped GitHub,
   npm, PyPI or Plausible resource.
2. Check the displayed link or enter a tag or Bluesky DID. Choose **Add
   search**. Repeat for other projects. Identical provider queries across
   projects share a request. The file sets the request budget to exactly
   the number of distinct queries shown.
3. Review the search terms before confirming. A repository or site may be
   private even when its link is eligible. A live search sends the term to
   the public provider. Download **watch.json** before refreshing, filtering
   or leaving this view. The browser keeps your entries in this tab only.
4. Put the file in the private `.riscontro/` directory. Run the displayed
   command against the same SQLite installation to check the plan offline.
   The demo can plan searches but refuses live requests.

```sh
node dist/cli.js mentions-watch --input .riscontro/watch.json
```

The file contains project and resource IDs and any tags or account IDs
you entered. The CLI resolves links from the registered catalog at run
time. Check the current mapping before fetching.

To edit a saved file, choose **Open an existing watch.json** in an empty
builder. The browser validates the file locally against today's catalog.
It preserves the file's request limit unless you explicitly change
**Provider request limit**. Ignore IDs stay in the file. If a project has
ignored posts, add its replacement search before removing its last one.
An unsupported or stale file leaves the draft empty. Keep the original
until you have verified the new download with the CLI.

### Write a watchlist by hand

Save this example as `watch.json` in a private directory. Use resource
and project IDs from the installed catalog. This example looks for a
Bluesky tag and Hacker News links to one repository.

```json
{
  "maxRequests": 2,
  "searches": [
    { "project": "sample", "resource": "repository", "source": "bluesky", "tag": "ExampleLib" },
    { "project": "sample", "resource": "repository", "source": "hacker-news" }
  ]
}
```

Plan offline first. The plan reads the registered configuration, validates
all searches and prints the number of distinct requests. It sends nothing.

```sh
node dist/cli.js mentions-watch --input watch.json
```

Add `--fetch` to request public results and preview changes. The same
public query disclosure and provider limits as individual searches apply.
Review the counts. To keep the matches, run again with both flags.
Each online run requests fresh results, which can differ between runs.

```sh
node dist/cli.js mentions-watch --input watch.json --fetch
node dist/cli.js mentions-watch --input watch.json --fetch --apply
node dist/cli.js mentions sample
```

### Find the threads that need a reply

The default summary omits project identifiers and post details. Add
`--changes` to see private links and counter changes in the same pass.
Use it only where the output stays private. Avoid public CI logs.

```sh
node dist/cli.js mentions-watch --input watch.json --fetch --changes
```

Each successful project includes up to ten entries in `changes.items` and
the number left out in `changes.omitted`. Newly unanswered questions come
first, followed by questions that gained their first answer, higher reply
or comment counts, other question status changes, new posts and other
counter changes. Within a group the most recent publication day comes first.
The links can identify authors. Verify the current thread before replying.

The output uses the same provider responses as the summary. It makes no
extra requests. An online preview keeps the old baseline. Include
`--apply` to save the refreshed snapshots. A later pass will only show
new differences. A check date alone does not count as a change.

### Ignore repeat matches

Add an optional `ignore` array next to `searches`. Copy the discussion
`id` from private change output, a single-search preview or the inbox
page export. Replace this synthetic ID with one from the same project.

```json
{
  "maxRequests": 1,
  "searches": [
    { "project": "sample", "resource": "repository", "source": "bluesky", "tag": "ExampleLib" }
  ],
  "ignore": ["mention:sample:0000000000000000000000000000000000000000000000000000000000000000"]
}
```

Use at most 500 unique IDs. An ID covers all searches for that project
in this file. It cannot suppress the same post in another project.
The search still runs. `matches` includes the ignored results and
`ignored` counts them separately. They do not consume timeline space
or change any stored snapshot. Existing entries stay visible. To remove
one, use `mentions PROJECT --forget ID` and review before applying.
Remove the ID from the file to resume tracking. A different watchlist
or an individual search has its own scope.

### Request and publication limits

- Use a file up to 64 KiB with 1–100 searches and a per-invocation budget of
  1–20 provider requests. Plans exceeding the budget fail before any request.
  The command does not create a schedule or enforce a daily limit across runs.
- Use only the fields above. Bluesky can also use `account` instead of
  `tag`, or omit both to search for links. Mastodon, DEV and Stack Overflow require
  `tag`. Include `--quota-root DIR` when fetching a watchlist containing
  Stack Overflow. Identical searches across projects
  share one response. Repeating one search in the same project is an error.
  No results are reused across installations or later invocations.
- One failed search withholds all changes for that project. Other projects
  can commit independently. Rate limiting pauses the remaining requests to
  the affected source in this invocation. Check the provider before retrying.
- The result has one row per project. `index` is the zero-based position of
  its first search in the file. A search failure also gives `failedSearch`.
  `matches` counts distinct posts after mapping and deduplication.
  `adds` and `refreshes` describe the proposed changes. `published` counts
  committed entries. Without `--changes` the summary omits project identifiers and post details.
  Exit code 2 means one or more projects failed. Exit code 1 indicates an
  invalid command, plan or installation.
- If a post matches several searches, the first match in file order wins
  for a new entry. Existing posts retain their original resource. Changes
  to a catalog during collection stop publication under the old mapping.

### Read a watchlist update

Each successful preview or apply row includes an `activity` summary.
Start with `moreResponses` to decide which project to open. The numbers
count matching posts in that project. They overlap.

- `changed` counts previously tracked posts whose comparable counters
  or question status changed, including decreases.
- `moreResponses` counts posts with a higher reply, comment or answer count.
- `firstAnswers` counts previously unanswered questions that now have
  at least one answer. These also count toward `moreResponses`.

New matches are reported separately in `adds`. A refresh can update the
check date without any activity. To inspect individual differences, preview
the relevant single search before applying the batch. Each live search
spends a new request and remains subject to provider waits.

### Review the discussion inbox

Select **Discussions** to scan the selected publication dates across all
projects. Choose a project or source and select **Filter posts**. The four
counts show all matches, unanswered Stack Overflow questions, marked
promotions and LinkedIn Page posts, and the remaining matches. Select
**Hide promotions** to focus on other conversations. The filter cannot
identify unmarked advertising.

**Review in project** brings that entry to the top of the project discussion
list and focuses **Compare activity**. Browser Back returns to the inbox
with the same filters and dates. **Export this page** downloads private JSON
for up to 20 results. It can include identifying links. Keep it private.

Each entry must belong to a project on its original publication date.
Seeing the same post on two project timelines does not mean two people
posted. Refresh reads saved results. Recheck a question before replying.

### Find discussions in the portfolio

Open a project briefing to see how many tracked posts came from each
source. Riscontro suggests checking unanswered questions first, then any
overlapping release dates, then the replies. Choose the discussion shortcut
to visit the original project timeline for the same dates.

Project briefs in JSON, Markdown and MCP group discussion entries under
`discussions`. This keeps individual links, tags and counters out of the
summary and leaves room for releases in the annotation list. Read a full
project report for individual entries. A post counted today can have an
earlier publication date. Only the original publication date determines
which reporting period includes it.

Choose **Public discussions** on a project card or in the expanded owner
review. The shortcut keeps the current dates and moves keyboard focus to
the discussion panel. The latest post date refers to publication in UTC.
A release in the same period is a reason to check timing. It does not show
that a particular post concerns that release.

[Private digests](reporting.md#recurring-private-reviews) include tracked
post counts, the number of distinct posting dates, the latest date,
unanswered questions and whether there was a release during the period.
They omit social links,
tags and engagement counts from this summary. A missing section means
there are no tracked matches in the report window. Coverage can be incomplete.
Neither the dashboard nor digest refreshes the watchlist.

### Rehearse on a small system

Run `npm run bench:discussions` from the source checkout. The fixture shares
one synthetic repository across 100 projects with 50 matching stories.
It checks that one request per pass suffices, replay adds nothing, and a
third pass detects a higher comment count for all 5,000 entries. Each
project sees only its own timeline and three portfolio reviews keep original
links private.

The benchmark reads the first, middle and last inbox pages twice. It
starts with one resource per project, then adds 49 unrelated resources
ahead of the matching one and checks that every result is identical.
The output includes CPU time for each set of three pages, largest page
size, peak process memory and database size. Compare repeated runs on
the same machine. This is a shared-source workload in one installation. Unique searches,
concurrent installations and live providers have different costs.
