# Which integrations are tested

Lifecycle: current

Every integration passes automated tests with made-up answers. That shows it
follows the service's published reference, not that a real account works. This
page says what has been seen with real data. Print the same list with
`node dist/cli.js integrations`, or add `--json`.

| State          | Meaning                                                                                 |
| -------------- | --------------------------------------------------------------------------------------- |
| Tested         | It read a real account or public source and the numbers arrived                         |
| Lightly tested | The service answered with real data, but one part we promise has not been seen          |
| Not tested     | Only made-up answers so far. Compare the first numbers with the service's own dashboard |

A hosted workspace shows the state beside a service before you connect it.

## States

### Public accounts

| Integration    | State          | Last real check | Note                                                 |
| -------------- | -------------- | --------------- | ---------------------------------------------------- |
| Website        | Tested         | 2026-12-22      |                                                      |
| YouTube        | Tested         | 2026-12-22      |                                                      |
| Bluesky        | Tested         | 2026-12-22      |                                                      |
| Mastodon       | Tested         | 2026-12-22      |                                                      |
| Substack       | Tested         | 2026-12-22      |                                                      |
| Medium         | Tested         | 2026-12-22      |                                                      |
| DEV            | Tested         | 2026-12-22      |                                                      |
| Podcast        | Tested         | 2026-12-22      |                                                      |
| Hacker News    | Tested         | 2026-12-22      |                                                      |
| Stack Overflow | Tested         | 2026-12-22      |                                                      |
| Vimeo          | Lightly tested | 2026-12-22      | Posts arrived. The account we read showed no counts. |
| Speaker Deck   | Tested         | 2026-12-22      |                                                      |
| WordPress      | Tested         | 2026-12-22      |                                                      |
| Ghost          | Tested         | 2026-12-22      |                                                      |
| Tumblr         | Tested         | 2026-12-22      |                                                      |
| Dailymotion    | Tested         | 2026-12-22      |                                                      |
| PeerTube       | Tested         | 2026-12-22      |                                                      |
| Mixcloud       | Tested         | 2026-12-22      |                                                      |
| Hugging Face   | Tested         | 2026-12-22      |                                                      |
| Lobsters       | Tested         | 2026-12-22      |                                                      |
| Qiita          | Tested         | 2026-12-22      |                                                      |

### Newsletters and podcasts, own key

| Integration  | State      | Last real check | Note                                                |
| ------------ | ---------- | --------------- | --------------------------------------------------- |
| beehiiv      | Not tested |                 | beehiiv creates a key only after an identity check. |
| Kit          | Not tested |                 |                                                     |
| Mailchimp    | Not tested |                 |                                                     |
| Brevo        | Not tested |                 |                                                     |
| MailerLite   | Not tested |                 | MailerLite limits API access on its free plan.      |
| Buzzsprout   | Tested     | 2026-12-22      |                                                     |
| Transistor   | Not tested |                 |                                                     |
| Buttondown   | Tested     | 2026-12-22      |                                                     |
| EmailOctopus | Not tested |                 |                                                     |
| GetResponse  | Not tested |                 | GetResponse includes its API in paid plans only.    |

### Downloaded files

| Integration         | State      | Last real check | Note |
| ------------------- | ---------- | --------------- | ---- |
| TikTok Studio       | Tested     | 2026-12-22      |      |
| LinkedIn            | Not tested |                 |      |
| X                   | Not tested |                 |      |
| YouTube Studio      | Not tested |                 |      |
| Meta Business Suite | Not tested |                 |      |

### Bookings, forms and sales, own key

| Integration          | State          | Last real check | Note                                                                                      |
| -------------------- | -------------- | --------------- | ----------------------------------------------------------------------------------------- |
| Cal.com              | Not tested     |                 |                                                                                           |
| Calendly             | Lightly tested | 2026-12-22      | A real key works. No booking has been counted yet.                                        |
| Typeform             | Not tested     |                 |                                                                                           |
| Tally                | Tested         | 2026-12-23      | Link names and test links were read too.                                                  |
| Gumroad              | Lightly tested | 2026-12-22      | A real key works. No sale has been counted yet.                                           |
| Acuity               | Not tested     |                 | Acuity includes its API in the Premium plan only.                                         |
| Jotform              | Not tested     |                 |                                                                                           |
| Fillout              | Not tested     |                 | New accounts open Zite, a newer product. We found no forms there to test.                 |
| HubSpot              | Not tested     |                 |                                                                                           |
| Eventbrite           | Not tested     |                 |                                                                                           |
| Polar                | Not tested     |                 |                                                                                           |
| SavvyCal             | Not tested     |                 |                                                                                           |
| TidyCal              | Not tested     |                 |                                                                                           |
| Luma                 | Not tested     |                 | Luma includes its API in Luma Plus only.                                                  |
| Teachable            | Not tested     |                 | Teachable includes its API from the Growth plan.                                          |
| Open Collective      | Tested         | 2026-12-23      |                                                                                           |
| Stripe Payment Links | Lightly tested | 2026-12-23      | Read from a Stripe test sandbox, link names and test links included. No live account yet. |
| Paddle               | Not tested     |                 |                                                                                           |

### Websites, search and packages

| Integration              | State      | Last real check | Note                                                        |
| ------------------------ | ---------- | --------------- | ----------------------------------------------------------- |
| GitHub                   | Tested     | 2026-12-22      |                                                             |
| npm                      | Tested     | 2026-12-22      |                                                             |
| Artifact Hub             | Tested     | 2026-12-22      |                                                             |
| Docker Hub               | Tested     | 2026-12-22      |                                                             |
| PyPI                     | Tested     | 2026-12-22      |                                                             |
| Cloudflare Web Analytics | Tested     | 2026-12-22      |                                                             |
| Google Search Console    | Tested     | 2026-12-22      |                                                             |
| Bing Webmaster Tools     | Tested     | 2026-12-22      |                                                             |
| Matomo                   | Tested     | 2026-12-21      | Read from one self-hosted installation.                     |
| Sense6                   | Tested     | 2026-12-22      |                                                             |
| Plausible                | Not tested |                 | Plausible includes its Stats API in the Business plan only. |
| Umami                    | Not tested |                 | Umami Cloud creates keys only on a paid plan.               |

### Hosted extras

| Integration                   | State      | Last real check | Note |
| ----------------------------- | ---------- | --------------- | ---- |
| Google Analytics              | Not tested |                 |      |
| Ko-fi                         | Not tested |                 |      |
| Buy Me a Coffee               | Not tested |                 |      |
| Payhip                        | Not tested |                 |      |
| Stripe                        | Not tested |                 |      |
| Slack                         | Not tested |                 |      |
| GitHub response times         | Tested     | 2026-12-22      |      |
| Package dependents (deps.dev) | Tested     | 2026-12-22      |      |
| YouTube mentions              | Not tested |                 |      |
| LinkedIn mentions             | Not tested |                 |      |

## Change a state

The list lives in `src/integrations.ts`. A new integration does not build until
its state is written there, and a test compares this page with it.

For a booking, form or sales service, build first and read it once with a real key:

```sh
printf '{"key":"%s"}' "$KEY" | node scripts/try-source.mjs calcom --recent
```

It prints daily counts and the shape of each answer: field names, kinds of values
and short states such as `paid`. Contents are not printed or saved, but a field
name can come from a form you made. Services with a form also need `"form"`, and
Acuity needs `"user"`. Add `--link NAME` to see whether a link name arrives, and
`--sandbox` for the free test environments of Polar and Paddle.

Move an entry to **Tested** only after it read a real account you may use, and
record the day. Never add the account's name, key or numbers. When a service
changes and a real read fails, move the entry back until it works again.
