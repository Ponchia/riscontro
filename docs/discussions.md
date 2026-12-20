# Follow public discussions about a project

Lifecycle: current

Use a source checkout with Node.js 24.15 or newer, `npm ci` and
`npm run build`. These commands work with a registered local SQLite
installation. They do not create an installation, change a provider
schedule or require a social login.

## Try a review privately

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
that resource can refresh the summary. Saved files only fill new matches.
An absent post stays recorded until removed. The current record is a
snapshot, not an engagement time series.

Open the private project report for dates containing the post. **Open
original** leaves the dashboard for the public site. It sends no dashboard
referrer. The dashboard never loads the original automatically. Private
reports, backups and saved reviews can include the source permalink, which
identifies the Bluesky account, the date, the match label and public counts.
The collector discards post text, profiles, submitted links, images and
raw responses. Keep exported evidence private.

```sh
node dist/cli.js mentions sample --forget DISCUSSION_ID
node dist/cli.js mentions sample --forget DISCUSSION_ID --apply
```

Removing one entry changes the current timeline. It does not erase existing
backups or frozen reviews, suppress future matches or delete anything at
the source. Keep a [restorable backup](operations.md) before applying changes.
