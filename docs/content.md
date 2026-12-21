# Compare what you publish

Lifecycle: current

Riscontro compares each video, post, article, episode or newsletter with your
own usual result on the same platform. Use it in a [hosted workspace](hosted.md)
or from the command line. This feature needs a source build. The published
npm beta.6 package does not include it.

## Start on the command line

Try the synthetic report, then follow one public account.

```sh
node dist/cli.js content --demo
node dist/cli.js content add bluesky name.bsky.social
node dist/cli.js content
```

`content sync` reads every followed account again. Run it daily if you want a
record of how counts grow. `content remove PLATFORM ACCOUNT` stops following an
account and keeps its history. Add `--json` for structured output and `--days`
for a period of up to 366 days. The library is a separate private file,
`.riscontro/content.db`. Use `--db` to choose another one.

## Start in a workspace

Choose **Expert or creator** during setup. Enter a name, pick the result your
work should lead to and add one account. The **Content** page opens with what
it found. You can also open **Content** from a website or project workspace.

Enter enquiries, bookings, signups, orders or calls once a week under **Home**.
The weekly email carries counts and leaves out post titles.

## Accounts you can follow

| Platform    | What to enter                                                                                                                       | Public counts            |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| YouTube     | Channel ID starting with `UC`. On the channel page open More, then Share channel and Copy channel ID.                               | Views and likes          |
| Bluesky     | `name.bsky.social`                                                                                                                  | Likes, comments, reposts |
| Mastodon    | `name@mastodon.social`. Also mastodon.online, mstdn.social, mas.to, hachyderm.io, fosstodon.org and infosec.exchange.               | Likes, comments, boosts  |
| DEV         | Username                                                                                                                            | Reactions and comments   |
| Hacker News | Username. Stories only.                                                                                                             | Points and comments      |
| Substack    | Publication name, for example `letters` for letters.substack.com. A publication on its own domain redirects and cannot be followed. | None                     |
| Medium      | Username                                                                                                                            | None                     |
| Podcast     | Apple Podcasts link or number                                                                                                       | None                     |

Riscontro reads these without a password or key. Each check covers the latest
posts the platform returns, up to 50. YouTube returns 15. Older posts already
in your library stay there, but their counts stop updating once they leave
that list. Replies and reposts of other people are left out.

## Add LinkedIn, newsletters and other posts

These platforms share no usable public counts. Type a post into the form, or
import a CSV of up to 200 rows.

```csv
date,platform,title,url,format,topic,views,likes,comments,shares,clicks
2026-10-05,linkedin,Three pricing mistakes,,post,pricing,1840,42,9,3,
2026-10-12,newsletter,October letter,,issue,pricing,612,,4,,58
```

`date`, `platform` and `title` are required. Use linkedin, x, instagram,
tiktok, facebook, threads, newsletter, talk, course, blog, reddit or other.
Write counts as whole numbers without separators. Leave unknown counts blank.
A zero is a reading. Common column names such as Impressions, Opens and
Reactions also work.

Import a post again to update its counts. It is matched by link, or by
platform, date and title when there is no link.

## How the comparison works

- **Usual** is the median of your settled posts on one platform in the chosen
  period. A post with twice that number shows as 2×.
- A post is settled once it was read at least seven days after publication.
  Younger posts say **Too early** and are not ranked.
- A platform needs four settled posts. Before that you see counts only.
- Each platform uses the one count most of its posts have, starting with views.
  Views on one platform are never added to or ranked against views on another.
- Topics and formats need three settled posts. A topic comes from the
  platform's first tag. Change it under **Edit**. Your choice is kept.

A result above your usual is a reason to try something similar. It cannot tell
you why a post did well, who read it or whether it brought in work.

## Limits

A workspace follows up to 10 accounts and keeps up to 2,000 posts. Hosted
accounts are checked once a day. **Check now** works up to 24 times a day. A
failed check keeps the saved history and shows the reason beside the account.

Requests go only to fixed platform addresses. An account name cannot select
another host, and redirects are refused. Arbitrary feed addresses are not
supported for that reason. Public platform data can change without notice.
