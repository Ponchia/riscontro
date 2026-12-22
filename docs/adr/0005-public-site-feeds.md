# ADR 0005: Reading a public feed from an address the owner names

Lifecycle: current

Status: Accepted on 22 December 2026.

## Context

Many experts publish on their own domain. A fixed list of platforms cannot
reach their blog or podcast. The feed address comes from an account owner, so
a hosted server would connect to a host that somebody else chose. Without a
boundary that owner could aim it at internal services, a cloud metadata address
or a private network.

## Decision

1. One module, `src/content/site-fetch.ts`, may open a connection to a host
   outside the fixed lists. Only the Website platform uses it. The provider
   collectors, keyed services and [ADR 0004](0004-self-hosted-connector-egress.md)
   keep their own lists.
2. The request is a plain GET without a key, cookie, owner name or workspace
   identifier. An address with a password, a token parameter or a port is
   refused, because it is not a public feed.
3. Only `https` on port 443 is used, for a full domain name. Numeric addresses
   are refused before any lookup.
4. The name is looked up once, as an absolute name. Every returned address must
   be a public IPv4 address under the same classification as ADR 0004. The
   connection uses those checked addresses, so a second lookup cannot change
   the destination. The certificate must match the name.
5. Redirects are followed by hand. Each one passes the same checks again.
6. One check makes at most ten requests, shares a 20-second deadline and reads
   at most 3 MB from each answer, counted after decompression.
7. Only the title, link, date, first category and media type are kept. Article
   text and response details are not stored or logged.

## Consequences

- A site that offers only IPv6, plain `http` or a private address cannot be
  followed.
- A hosted deployment should also block private ranges in its network policy.
  The two controls are independent.
- An owner can make the server request a public page, within the daily check
  limits. The answer is parsed as a feed, never returned.

## Evidence

`tests/site-feed.test.ts` runs the transport against a local TLS server. It
covers private, shared, loopback and metadata addresses, mixed answers, numeric
hosts, a wrong certificate name, redirects and an oversized compressed answer.
