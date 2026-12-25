# Documentation

Lifecycle: current

Start with the first group that fits you. Every page says in its first lines
whether it is current.

## People who publish, and their first steps

| Document                                                | Purpose                                                            |
| ------------------------------------------------------- | ------------------------------------------------------------------ |
| [Quickstart](quickstart.md)                             | Try the post comparison demo or set up a private project           |
| [Compare what you publish](content.md)                  | Posts, videos and newsletters, and what each one led to            |
| [Hosted workspace](hosted.md)                           | A private workspace for a creator, business or software project    |
| [Connections and workspace controls](hosted-sources.md) | Booking, form, shop and other services, imports, access and limits |
| [Which integrations are tested](integrations.md)        | Every service we read, and which were checked with a real account  |

## Software projects

| Document                                      | Purpose                                                         |
| --------------------------------------------- | --------------------------------------------------------------- |
| [Project reviews](project-reviews.md)         | First review of a repository, package or site                   |
| [Impact and monitoring](growth.md)            | Campaigns, peers, engagement history, alerts and weekly reports |
| [Public discussions](discussions.md)          | Social mentions, developer articles and unanswered questions    |
| [Investigation leads](investigation-leads.md) | Reasons, next checks and the project resource map               |
| [Adoption quality](adoption-quality.md)       | What the signals can and cannot show                            |
| [AI visibility](visibility.md)                | Offline prompts and private evidence                            |
| [Public-site audit](site-audit.md)            | Free, bounded SEO checks without credentials or paid APIs       |
| [Evidence demo](evidence-demo.md)             | Compare website sources without credentials                     |

## Sources and settings

| Document                                                            | Purpose                                                       |
| ------------------------------------------------------------------- | ------------------------------------------------------------- |
| [Configuration](configuration.md)                                   | Connections, resources, scopes and changes over time          |
| [Providers](providers.md)                                           | API permissions, setup and limits                             |
| [Connectors](connectors.md)                                         | Source catalogue and the Plausible and Umami adapters         |
| [Self-hosted analytics sources](self-hosted-provider-adapters.md)   | Plausible CE and Umami instances: setup, limits, maturity     |
| [Website register, Bing and Matomo](website-register-and-search.md) | Website coverage, search dates and restricted audience totals |
| [Website identity and authority](website-authority.md)              | Which source counts for a site, and from when                 |
| [Source comparison](source-comparison.md)                           | Investigate website sources that overlap                      |
| [Coverage](coverage.md)                                             | Gaps, permissions and collection limits                       |
| [Scheduling](scheduling.md)                                         | Due times, intervals and retries                              |

## Reports and agents

| Document                        | Purpose                                               |
| ------------------------------- | ----------------------------------------------------- |
| [Reporting](reporting.md)       | Briefings, quality rules and private exports          |
| [Metric contracts](metrics.md)  | What each number means and how it may be added up     |
| [Agent review](agent-review.md) | Codex and Claude plugin, local and private hosted MCP |
| [MCP protocol](mcp-protocol.md) | Tool schemas, bounded evidence and private transports |
| [API](api.md)                   | Read-only endpoint and agent interface                |

## Running it

| Document                                                   | Purpose                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------- |
| [Deployment](deployment.md)                                | Local, container and Cloudflare Workers with D1               |
| [Large Worker configuration](worker-config-chunks.md)      | Split a configuration that is too large for one Worker secret |
| [Portable self-hosting](self-hosted-compose.md)            | Docker Compose, SQLite, TLS proxy and recovery                |
| [Operations](operations.md)                                | Repair, backup, restore, retention, rollback                  |
| [History and small installations](history-and-capacity.md) | Import archives, collect older dates and measure capacity     |
| [D1 to SQLite recovery](d1-to-sqlite-recovery.md)          | Restore a private D1 archive offline                          |
| [Shared dashboards](shared-dashboards.md)                  | Private onboarding, hostnames and key rotation                |
| [Shared collection](shared-collection.md)                  | Public source scheduling and daily request limits             |

## Pilots

| Document                                            | Purpose                                                 |
| --------------------------------------------------- | ------------------------------------------------------- |
| [Run a creator pilot](creator-pilot.md)             | Five people, four weeks, and how to read the result     |
| [Independent pilot evaluation](pilot-evaluation.md) | Checks of customer value, baseline and paid experiments |
| [Private pilot acceptance](pilot-acceptance.md)     | Checks with real sources and consent                    |
| [Managed pilot rehearsal](managed-pilot.md)         | Separate installations, access, recovery and departure  |

## Direction, design and maintenance

| Document                                                               | Purpose                                               |
| ---------------------------------------------------------------------- | ----------------------------------------------------- |
| [Product direction](product-strategy.md)                               | Who it is for and the staged plan (proposal)          |
| [Roadmap](roadmap.md)                                                  | Future work that is not built                         |
| [Public preview](public-preview.md)                                    | What is published, privacy limits and maturity        |
| [Architecture](architecture.md)                                        | Data flow, transactions and portable boundaries       |
| [Validation](validation.md)                                            | Evidence levels, tests and account checks             |
| [Upstream provider acceptance](upstream-provider-acceptance.md)        | Optional test against the official Umami runtime      |
| [Provider contract checks](provider-contract-verification.md)          | How provider formats were verified                    |
| [Releasing](releasing.md)                                              | Branches, release checks and trust in CI              |
| [ADR 0001](adr/0001-private-source-aware-history.md)                   | The durable product boundary                          |
| [ADR 0002](adr/0002-curated-connectors-and-provider-semantics.md)      | Fixed destinations and the providers' own metrics     |
| [ADR 0003](adr/0003-website-identities-and-date-scoped-authorities.md) | Which source counts for a website on which dates      |
| [ADR 0004](adr/0004-self-hosted-connector-egress.md)                   | Private networks, DNS and TLS for self-hosted sources |
| [ADR 0005](adr/0005-public-site-feeds.md)                              | Reading a public feed from an address the owner names |

Archived: [operator workflow refinement](validation-operator-refinement-2026-10-14.md)
and [validation of 14 October 2026](validation-2026-10-14.md).

`npm run docs:check` checks these pages. What the API can do follows from code
and tests, not from marketing claims. Evidence from private deployments stays
outside Git, and historical research is not a current contract.
