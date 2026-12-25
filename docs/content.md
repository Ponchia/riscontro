# Compare what you publish

Lifecycle: current

Riscontro compares each video, post, article, episode or newsletter with your
own usual result on the same platform. Use it in a [hosted workspace](hosted.md)
or from the command line, starting with npm version 0.2.0-beta.7.

## Start on the command line

[Install the package](quickstart.md), try the synthetic report, then follow one
public account.

```sh
npx riscontro content --demo
npx riscontro content add https://bsky.app/profile/name.bsky.social
npx riscontro content
```

`content sync` reads every followed account again. Run it daily if you want a
record of how counts grow. `content remove PLATFORM ACCOUNT` stops following an
account and keeps its history. Add `--json` for structured output and `--days`
for a period of up to 3650 days. The library is a separate private file,
`.riscontro/content.db`. Use `--db` to choose another one.

## Start in a workspace

Choose **Expert or creator** during setup. Enter a name, pick the result your
work should lead to and add one account. The **Content** page opens with what
it found. You can also open **Content** from a website or project workspace.

Enter enquiries, bookings, signups, orders or calls once a week under **Home**.
The comparison over eight weeks appears once you have entered four. **Weekly review**
and **Trends** appear when you connect a service under **Sources**.
You can do the same from the weekly email, with one tap.
Choose English, Italian, German, French, Spanish or Portuguese for that email
under **Settings**.
The menu follows it. Other pages stay in English.

## The weekly email

Turn on **Email my weekly review** under **Settings**. Each email has your result for
the week, how much you published, one suggestion and one link. It names the date and
platform of a post, never its title or topic.

The link opens a page for that week without signing in. Tap the number of
enquiries, or whichever result you chose, and answer the suggestion.

- Anyone with the link can see and change that one number and answer that one
  suggestion. They cannot reach anything else, so treat a forwarded email with
  that in mind.
- It works for 14 days, and the next email replaces it. Riscontro stores only a
  digest of it.
- Opening the link saves nothing, because mail programs open links on their own.

## Accounts you can follow

Paste the link of your public profile. Riscontro finds the platform from it. You
can also choose the platform and enter the name as shown here.

| Platform       | What to enter                                                                                                          | Public counts                                       |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Website        | Address of your site, blog or podcast feed, for example `yourname.com`                                                 | None                                                |
| YouTube        | Channel ID starting with `UC`. On the channel page open More, then Share channel and Copy channel ID.                  | Views and likes                                     |
| Bluesky        | `name.bsky.social`                                                                                                     | Likes, comments, reposts                            |
| Mastodon       | `name@mastodon.social`. Also mastodon.online, mstdn.social, mas.to, hachyderm.io, fosstodon.org and infosec.exchange.  | Likes, comments, boosts                             |
| DEV            | Username                                                                                                               | Reactions and comments                              |
| Hacker News    | Username. Stories only.                                                                                                | Points and comments                                 |
| Substack       | Publication name, for example `letters` for letters.substack.com. Follow a publication on its own domain as a website. | None                                                |
| Medium         | Username                                                                                                               | None                                                |
| Stack Overflow | Profile link or user number. Answers only.                                                                             | Score as likes, comments                            |
| Vimeo          | Username                                                                                                               | Plays, likes and comments when the owner shows them |
| Speaker Deck   | Username                                                                                                               | None                                                |
| WordPress      | Blog address on wordpress.com, or your own domain when the site is connected through Jetpack and public                | Likes and comments                                  |
| Ghost          | Publication name, for example `letters` for letters.ghost.io                                                           | None                                                |
| Tumblr         | Blog name                                                                                                              | None                                                |
| Dailymotion    | Username                                                                                                               | Views and likes                                     |
| PeerTube       | `name@tilvids.com`. Also framatube.org, makertube.net and peertube.tv.                                                 | Views, likes and comments                           |
| Mixcloud       | Username                                                                                                               | Plays, likes and comments when the owner shows them |
| Hugging Face   | Username. Models, datasets and apps.                                                                                   | Likes                                               |
| Lobsters       | Username. Stories only.                                                                                                | Score as likes, comments                            |
| Qiita          | Username                                                                                                               | Likes and comments                                  |
| Podcast        | Apple Podcasts link or number                                                                                          | None                                                |

Riscontro reads these without a password or key. Each check covers the latest
posts the platform returns, up to 50. YouTube returns 15, Vimeo and Qiita 20 and
Lobsters 25. Stack Overflow and Qiita answer few requests without a key, so one
server checks at most 250 and 600 of their accounts a day. Older posts already
in your library stay there, but their counts stop updating once they leave
that list. Replies and reposts of other people are left out.

A website needs an RSS or Atom feed, which most blogs and every podcast have.
Enter the front page and Riscontro looks for the feed. If it finds none, paste
the link of the feed itself. This also works for a newsletter on its own domain
and for Mastodon servers outside the list. Links with a password or token, such
as paid podcast feeds, are refused.

When the operator has set `youtubeKey`, a workspace also accepts a YouTube
@name or channel link. The name is looked up once and only the channel ID is
kept.

## Connect a newsletter or podcast tool with your own key

These services share your counts when you give them a key. In a workspace open
**Content**, then **Connect a newsletter or podcast tool**. This appears when
the operator has set an encryption key.

| Service      | What is read                                                                  | Key                                        |
| ------------ | ----------------------------------------------------------------------------- | ------------------------------------------ |
| beehiiv      | Unique email opens and clicks                                                 | Can be limited to reading. Needs ID check  |
| Kit          | Opens and clicks on the Pro plan, otherwise titles only                       | Can be limited to viewing emails           |
| Mailchimp    | Unique opens and clicks for the last year                                     | Full access. Create one only for Riscontro |
| Brevo        | Unique opens and clicks of campaigns from the last 150 days                   | Full access. Create one only for Riscontro |
| MailerLite   | Unique opens and clicks for the last year                                     | Full access. Create one only for Riscontro |
| Buzzsprout   | Total downloads of public episodes                                            | Full access                                |
| Transistor   | Downloads of episodes published in the last year                              | Full access                                |
| Buttondown   | Opens and clicks for the last year, when tracking is on                       | Emails set to Read                         |
| EmailOctopus | Unique opens and clicks of the latest 25 campaigns                            | Full access. Create one only for Riscontro |
| GetResponse  | Unique opens and clicks of the latest 25 newsletters, without automatic opens | Full access. Create one only for Riscontro |

Opens and downloads appear as views, and each service is compared only with
itself. Mail programs that load images by themselves inflate opens, so clicks
are the safer sign of interest. Subscriber names and addresses are not requested.

The key is tested first and saved only if the service accepts it. It is sent to
that service's own address, encrypted for one workspace, never shown again and
deleted when you remove the account. Revoke it at the service too.

On the command line the key stays in your environment and is never saved:

```sh
export BEEHIIV_API_KEY='...'
npx riscontro content add beehiiv
```

The other names follow the same pattern, for example `KIT_API_KEY`. Most of
these readers have only seen made-up answers so far. See
[which integrations are tested](integrations.md) before you rely on one.
beehiiv creates a key only after an identity check with a document.

## Add LinkedIn, X, Instagram, newsletters and other posts

These platforms share no usable public counts, but they let you download your
own. Choose the downloaded file as it is. Your browser reads it and shows what
it found before anything is saved.

| Export                                                        | What is read                                                                                            |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| LinkedIn, Analytics, Posts, Export (`.xlsx`)                  | Link, date, impressions and interactions of the strongest posts, up to 50 in each of two lists          |
| LinkedIn, one post's analytics, Export (`.xlsx`)              | Impressions, reactions, comments, reposts, link clicks and interactions                                 |
| X, Analytics, Content (`.csv`)                                | Impressions, likes, replies, reposts, link clicks and interactions. Your replies to others are left out |
| YouTube Studio, Advanced mode, Export (`.zip` or `.csv`)      | Views, and likes, comments and shares when those columns are included. Include Video publish time       |
| TikTok Studio, Analytics, Content, Download data (`.zip`)     | Total views, likes, comments and shares. Choose the longest period                                      |
| Meta Business Suite, Content, Export lifetime totals (`.csv`) | Views, likes, comments and shares for Instagram or Facebook                                             |

TikTok, Instagram and Facebook posts are titled by the caption up to its first
hashtag, which becomes the topic. TikTok writes dates without a year. Riscontro takes the year from the number in
the video's link, which holds the time it was made.

LinkedIn's account export has no post text. A post gets its title from the
link when the link contains one. Otherwise it shows its date, and you can name
it under **Edit**. A post that is missing from one of LinkedIn's two lists
keeps that count unknown.

Platforms change these files without notice, and column names follow your
language. When a file is not recognized, you match its columns yourself. This
also works for Substack and other tools. On the command
line, name the columns:

```sh
npx riscontro content import --input letters.csv \
  --platform newsletter --columns "date=Sent at,title=Subject,views=Opens"
```

A date such as 3/4/2026 can mean March or April. Riscontro uses the other
dates in the file to decide, and refuses the file when none of them can.

You can also type in one post, or write your own list. `date`, `platform` and
`title` are required.

```csv
date,platform,title,url,format,topic,views,likes,comments,shares,clicks
2026-10-05,linkedin,Three pricing mistakes,,post,pricing,1840,42,9,3,
2026-10-12,newsletter,October letter,,issue,pricing,612,,4,,58
```

Use linkedin, x, instagram, tiktok, facebook, threads, newsletter, talk,
course, blog, reddit or other. In your own list, write counts as whole numbers
without separators. Leave unknown counts blank. A zero is a reading.

**Download all posts (CSV)** and `riscontro content export` write the whole
library in this same layout, whatever period is on screen.

Import a post again to update its counts. It is matched by link, or by
platform, date and title when there is no link. A post from an account you
follow is updated rather than added twice.

## See what a post led to

Under **What led to enquiries**, or the result you chose, open **Make a link
for a post**. Name the post, choose where you will share it and paste the
address of your booking page, form or shop. Use the link you get in that post.
Everybody who books through it is counted beside its name.

The link carries the name you gave it as `utm_campaign`. The service you connected
under **Sources** repeats that name, so nothing runs on your website and no
visitor is followed.

| Service  | What to set up first                                                           |
| -------- | ------------------------------------------------------------------------------ |
| Calendly | Nothing                                                                        |
| SavvyCal | Nothing                                                                        |
| Luma     | Nothing. Use the link of the event                                             |
| Polar    | Nothing. Use the link of a checkout                                            |
| Stripe   | Nothing. Use a Payment Link. The name travels as `client_reference_id`         |
| Fillout  | A URL parameter called `utm_campaign` in the form                              |
| Typeform | A hidden field called `utm_campaign` in the form                               |
| Tally    | A hidden field called `utm_campaign` in the form                               |
| Jotform  | A hidden box with the unique name `utm_campaign`. Share the form’s own link    |
| Paddle   | `utm_campaign` in the custom data that your page passes to the checkout        |
| Cal.com  | A hidden booking question with the identifier `utm_campaign` in the event type |

Did you share links with a `utm_campaign` name of your own before? Open **Count a
link you already shared** and paste the whole link. It stays as it is, and the
results of the last four weeks follow within minutes. Older ones can come from a
[file](hosted.md#count-from-a-sales-or-booking-file). Upper and lower case count as
different names. Posts that share one name are counted together, and such a link has
no comparison with the next one, because its first days were not counted.

The other services give totals only. If their downloaded file has a column with the
link name, often called `utm_campaign`, choose that column under **Name of the link
they used** when you [count the file](hosted.md#count-from-a-sales-or-booking-file).

- Only names of links that are listed here leave the browser.
- A week that keeps an earlier number of yours gets no link names from the file.
- On days when a connected service tells us which link was used, the file is left out,
  so the same sale never counts twice. A sale that is only in the file is then not
  credited to a post.

### See the result beside the post

Riscontro shows what came through a link beside the post that carries it, here and
under **What worked lately** on Home. You can also sort your posts by it. When the
post with the most reach is not the one that brought the most, the page says so.

Once two topics or two formats have at least two posts each with a counted link, the
page adds up what each of them brought. A link that is in posts about different
topics is left out there.

How it knows which post carries a link, in this order:

1. You choose the post under **Link**, then **Which post has this link?**
2. The link is in the text of the post. This works for websites and newsletters with
   a full feed, Substack, Medium, Ghost, Tumblr, YouTube descriptions, Bluesky,
   Mastodon, podcast episodes, Vimeo and Qiita. Posts are checked once a day.
3. One post on the same platform has the same title as the link.

LinkedIn, X, Instagram and the others share no text, so choose the post there. A
link that is in several posts shows its result beside each of them and says that
they share it. The text of a post is read for your own links only and not stored.
A short link hides the name, so share the full one.

### Compare two posts

After **Done**, open **Make the link for your next post** under **Content**. The new
link leads to the same address as the first one, so both posts make the same offer.
Once it is a week old, Home and Content show the results of both links over the same
number of days, counted from the day each link was made. The comparison grows until
28 days.

- Nothing is shown before a full week, and no winner is named. With a few bookings,
  one more or less changes the picture.
- If your service was not read on all the days needed, for example because you
  connected it later, Riscontro says that it cannot compare the two.
- The offer stays for 28 days after **Done**. A suggestion about a post finds its
  link when the link has the same name and platform as the post.

### Test a link once

A form inside a page, or a missing hidden field, can drop the name. You would only
notice after weeks without results. So test each address once:

1. Open **Link** under the name of the post, then **Open test link**.
2. Book, answer or buy once. A purchase is a real one, so choose a free or cheap
   product and refund it.
3. Choose **Look for my test**. Riscontro asks the connected service and tells you
   whether the name came back.

The test link leads to the same address but carries the name `riscontro-test-` and
eight characters. Results with such a name are left out of every daily count, also
when you do not cancel them. Do not share this link. The test covers every post
that leads to the same address. Test again after you change the form or the page.

Two cases still count a test. Calendly names cannot be read above 100 bookings in
28 days, so cancel the test there. A Cal.com webhook that your operator set up
counts events as they happen.

- Counts cover the last 28 days at each daily check, up to yesterday, and stay
  after that. A cancelled booking is taken off again.
- For each service you see how many results came through one of these links, how
  many came without one, and how many could not be checked. A link shows a
  dash instead of a zero until the service has been checked after you made it.
- A deleted link still opens for people who have it. Its name is not used again,
  so a new post never gets the results of an old one.
- Only names of links that are listed here are kept. Other campaign names, guests and answers
  are read past.
- Somebody can read a post today and book next month without the link. The page
  says how many came without one, and a low number does not mean a post failed.
- Calendly needs one request for each booking. Above 100 bookings in 28 days it
  keeps the total and stops updating the links.
- You can keep 50 links. Deleting one removes its counts. The link itself still
  opens for people who have it.

Many people never use the link. Ask **How did you hear about me?** in your form
or first call, then enter the numbers for each week under **Somebody told you how they
found you**. They are shown separately, because the same person may also have
used a link.

## Send somebody a short review

Open **Send somebody a short review** under the results of your links. Riscontro
writes a short text for the period on screen: your weekly totals, the links that
brought results, what could not be counted, your best post and the next suggestion.
Change it, then copy or download it. Nothing is sent or published, and no link to
your workspace is included.

The text holds titles of your posts and links. It never holds names of people who
booked, bought or wrote. Weeks without a number are counted as missing, not as zero.

## Followers and subscribers

Bluesky, Mastodon, WordPress, Dailymotion, Kit and Mailchimp also share how many
people follow you.
Riscontro keeps one reading a day from the day you connect and shows the change
within the chosen period. Earlier days cannot be recovered. When a platform
withholds the number, your posts are still read and nothing is shown.

## How the comparison works

- **Usual** is the median of your settled posts on one platform in the chosen
  period. A post with twice that number shows as 2×.
- A post is settled once it was read at least seven days after publication.
  Younger posts say **Too early** and are not ranked.
- Old posts had longer to collect counts. Riscontro notes the counts of a new
  post on each day it checks during the first week. Once four posts on a platform
  were followed that long, they are compared by their **first week** only. Day
  six or eight stands in when the check on day seven was missed. Posts from
  before you connected keep the comparison of their counts so far.
- From day two a new post is also compared with the others at the same age, for
  example 1.4× **after 3 days**. This needs four other posts read at that age.
  At 2× or more it becomes the suggestion on top.
- A platform needs four settled posts. Before that you see counts only.
- Each platform uses the one count most of its posts have, starting with views.
  Views on one platform are never added to or ranked against views on another.
- Topics and formats need three settled posts. A topic comes from the
  platform's first tag. Change it under **Edit**. Your choice is kept.
- A topic, format or weekday becomes a suggestion only when it reached at least
  1.3× your usual result and chance is an unlikely reason. A rank test compares
  it with your other posts, so one viral post is not enough, and it gets
  stricter the more groups you have. Topics and formats that miss this are still
  listed, marked **could be chance**.
- A weekday is named only when it passes the same test with five settled posts
  on three different dates and another weekday has as many. Days are UTC.
- **Home** compares your weekly results in weeks with and without a new post.
  It needs four known weeks of each. Weeks before the oldest post we know of
  an account are left out, because we cannot tell whether they were quiet.

**Worth sharing again** lists up to three posts older than 120 days that got at
least twice the usual result of your whole library on that platform. A post you
already repeated under the same title is left out, and so are answers,
repositories and link votes.

A result above your usual is a reason to try something similar. It cannot tell
you why a post did well, who read it or whether it brought in work.

## One suggestion a week

**Home** and **Content** show the same suggestion, and it stays until Monday. A new
post that takes off is the only thing that replaces it earlier.

- Choose **Done** when you did it. After a week you see how your later posts
  compared with your usual result. Other things may explain a difference.
- When the suggestion is about a post with a link, **Done** also offers to make the
  link for your next post. See [compare two posts](#compare-two-posts).
- Choose **Not for me** to get another one. It does not return for 26 weeks.
- A finished suggestion rests for 12 weeks and one you left unanswered for 8.
- Two or more bookings or enquiries through one [link](#see-what-a-post-led-to)
  come before views.

When nothing new stands out, Riscontro says so. The command line has no memory
of your answers and shows the strongest suggestion each time.

## Share your results on a public page

Clients and sponsors often ask what your audience looks like. In a workspace
open **Content**, then **Share your results**. The page can show your followers,
the typical result on each platform and your best posts, with a short
introduction and one way to reach you.

- It is off until you publish it. **Preview first** shows it to you alone.
- Public platforms start ticked. Numbers you typed, imported or connected with a
  key start unticked, because only you can see those now.
- Enquiries, bookings, sales and your sign-in address are never shown.
- The page says which numbers were read from a platform and which you entered.
- Anyone with the link can open the page. The link cannot be guessed, and search
  engines are asked not to list it.
- **Turn page off** retires the link at once. Publishing again creates a new one.
  Stopping all connections in **Settings** also turns the page off.

A page on a server inside a private network opens only from that network.

## Limits

A workspace follows up to 10 accounts and keeps up to 2,000 posts. Hosted
accounts are checked once a day. **Check now** works up to 24 times a day. A
failed check keeps the saved history and shows the reason beside the account.

Requests for a platform go only to its fixed address, and redirects are refused.
Your own website is the exception. Riscontro reads it over `https` from public
addresses only and sends no key or cookie. See
[ADR 0005](adr/0005-public-site-feeds.md). Public data can change without notice.
