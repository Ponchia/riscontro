# Run a creator pilot

Lifecycle: proposal

A four-week test with five people who publish to win clients. It answers two
questions. Do they come back without being asked, and would they pay? No pilot
has run yet. Nothing here authorizes an invitation, a public address or a
charge. The operator decides each of those.

For developers and their projects, use
[independent project-review pilots](pilot-evaluation.md) instead.

## Who to ask

Consultants, coaches, teachers and trainers who work alone or in a very small team,
publish at least twice a month, and get enquiries or bookings from it. At least three
should not be friends of the maintainer. Leave out people who sell advertising or
only want more followers, because Riscontro does not answer their question.

## Before the first invitation

| Needed                                          | Why                                                                                                         |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| An address that opens outside a private network | Participants use their own phone                                                                            |
| Mail that reaches outside addresses             | Sign-in codes and the weekly email both need it. See [mail](hosted.md#operator-setup)                       |
| One real test of each service they use          | Most booking and form services were [never tested with a real account](integrations.md)                     |
| A backup and a tested restore                   | Their history cannot be read again later                                                                    |
| `"pilot": true` in `services.json`              | Counts return visits. Without it nothing is recorded                                                        |
| Consent, in writing                             | Say what is stored, who can see it, that it is a test and how to [delete it](hosted.md#recovery-and-limits) |

Google sign-ins last seven days while the Google app is in testing mode. Leave Google
Search Console and Analytics out of the pilot.

## Invitation

> I am testing Riscontro, a small tool for people who publish to win clients. It shows
> which of your posts did better than usual and which ones led to enquiries or
> bookings. It does not track your visitors. Would you try it for four weeks? It takes
> 20 minutes to set up together, then one minute a week. It is free during the test. I will
> ask what you think at the end, and you can delete everything at any time.

## Week 0, together

Take 20 minutes, on their phone. Watch and stay quiet unless they are stuck. Write down
each place where they stop.

1. Before showing anything, ask how they decide what to publish next, and when they
   last connected a client to a post.
2. They create the workspace, add one account and turn on the weekly email.
3. They connect the service that receives bookings or enquiries, or enter last week's
   number.
4. They make one link and put it in their next post.

Setup works when they finish in 15 minutes and can say in their own words what the
first suggestion means.

## Weeks 1 to 4, apart

Send no reminders. The weekly email is part of the product, and a message from you is not.
Answer questions, and note each one with the time it took.

## Read the result

On the server, run this from the installed version.

```sh
node dist/hosted/pilot.js /path/to/installation
```

It lists the start of each workspace ID with the weeks they opened it, the weeks they
only used the email, the numbers they entered and the links they made. It prints no names
or addresses. Add `--json` for a file. Rows go back 180 days.

Then ask each person, in 15 minutes:

1. What did you do differently because of it? Ask for the post or the change.
2. Which number did you not believe?
3. If it stopped tomorrow, what would you do instead?
4. It would cost CHF 9 a month. Shall I set that up for you now?

The price is a guess to test. Count a yes only when they agree to pay, not when they say that
it sounds fair.

## Decide

| Result                                                | Next step                                                                         |
| ----------------------------------------------------- | --------------------------------------------------------------------------------- |
| Three or more came back and two or more agreed to pay | Open it to twenty people and build what these five asked for most                 |
| Three or more came back and fewer than two would pay  | Keep it free and self-hosted. Test another offer, such as reports for clients     |
| Fewer than three came back                            | Stop adding features. Ask those who left why, and change one thing before a rerun |

**Came back** means at least three of the four weeks after the first, by workspace or
email. A person who made a link and never saw a result has not tested the main
promise yet. Extend their test instead of counting them as lost.
