# Web2 resolution gateway

`doctor.arabix` is not a name public DNS can answer. The gateway is how an ordinary browser
reaches it: one conventional domain we control, with each name served on its own subdomain.

```
https://doctor.arabix.com        ->  the IPFS site recorded for doctor.arabix
https://arabix.com/n/doctor      ->  the same site, for a deployment without wildcard DNS
https://shop.arabix.com          ->  302 to the conventional URL recorded for shop.arabix
```

`.arabix` remains a proprietary namespace. This service does not make it a top-level domain,
does not touch the root zone, and does not configure any resolver to believe otherwise. What it
does is publish one ordinary domain whose wildcard subdomains map onto names.

## Status

| Item | State |
| --- | --- |
| Code | implemented in `services/gateway` |
| Unit tests | 114, no chain, no network |
| Integration test | 10, real `anvil` chain, the six real contracts, real IPFS bytes over HTTP |
| Deployment | **none**. No domain is owned, no DNS record is published, no certificate is issued |
| Hosting | not chosen; the deployment notes cover the shape, not a provider |

Nothing in this repository points a public name at this service. Doing that is a separate,
deliberate step with a domain you control; see [`gateway-dns.md`](gateway-dns.md).

## Request flow

```
                       Host: doctor.arabix.com
                                 |
                                 v
   +-------------------------------------------------------------+
   | method guard            GET/HEAD only -> else 405           |
   | host routing            *.base domain only -> else 421      |
   | label rules             same rules as the registry -> 400   |
   | reserved labels         www, app, api ... -> 404            |
   | rate limit              per (client, label) -> 429          |
   | resolution              registry + resolver read -> cache   |
   | content                 IPFS fetch, validated -> 200        |
   | forwarding              validated https target -> 302       |
   +-------------------------------------------------------------+
                                 |
                    +------------+------------+
                    |                         |
              IPFS gateway              name's own site
             (allowlisted)              (browser leaves)
```

## Routing

The Host header decides which name is served, and it is read from `request.headers.host`
only. `trustProxy` is off, so `X-Forwarded-Host` cannot choose a name; a deployment behind a
proxy must terminate TLS and pass the original `Host` through.

| Host | Result |
| --- | --- |
| `arabix.com` | the gateway's own pages: landing at `/`, names at `/n/<label>` |
| `doctor.arabix.com` | the name `doctor.arabix` |
| `pay.doctor.arabix.com` | 404, subdomains are not part of this protocol version |
| `evil.example` | 421, this gateway does not serve that host |
| `arabix.com:notaport` | 421 |

Labels are validated with the resolution SDK's `normalizeLabel`, the same function the app uses
and the mirror of `NameUtils.normalize` in the contracts, so the gateway accepts exactly the
labels the registry would. ASCII case is folded because DNS host labels are case-insensitive and
the registry folds the same bytes. `xn--` labels are refused: the protocol has no IDN policy, so
a punycode name is a homograph rather than a name this gateway should serve.

`www`, `app`, `api`, `admin`, `gateway`, `docs`, `status` and a short list of similar labels are
reserved. They are how a deployment addresses its own services, and the wildcard record would
otherwise let a registered name shadow them. This is a gateway-side guard, not the durable fix:
the registry has no reserved list yet ([roadmap](roadmap.md), phase 5).

## Resolution: the chain answers, the cache only remembers

`ArabixClient.resolve()` reads the registry (`isActive`, `record`) and then the resolver. The
contracts already refuse to serve records for a name that is not active, so the gateway inherits
the chain's own answer to "is this live" instead of recomputing it from a timestamp.

The earlier skeleton read a PostgreSQL table that an indexer fills. That cannot answer either
question that matters: whether the name is live *now*, and whether its records may be served
*now*. A row says what was true when the indexer last ran. The indexer and its schema are still
there for history and for the app, but they are not in the serving path.

| State | Cached for | Cache header on the response |
| --- | --- | --- |
| live | `min(GATEWAY_RESOLUTION_TTL_SECONDS, time left on the name)` | content: `max-age=min(content ttl, time left)` |
| expired | `GATEWAY_EXPIRED_TTL_SECONDS` (30s) | `max-age=30` |
| unregistered | `GATEWAY_NEGATIVE_TTL_SECONDS` (10s) | `max-age=10` |
| chain error | not cached | `no-store` |

The first row is the important one. A cached live answer expires no later than the name itself,
so the cache can never outlive the name it describes. A burst of requests for one cold name
produces one chain read (single flight), and the cache is bounded, so a hostile set of names
cannot grow it without limit.

## Content

The gateway does not run an IPFS node. It asks one of the operator-configured HTTP gateways for
`<base>/<cid>/<path>`.

- The CID is parsed and re-serialised, so only canonical form reaches the URL.
- Path segments are validated: no `.`, no `..`, no separator, no `%`, 8 segments and 512 bytes
  at most.
- Redirects are not followed blindly. A hop is allowed only to the same origin and only while the
  path stays under the same CID, and at most twice. That is what lets a path gateway's
  `/<cid>` to `/<cid>/` redirect work without opening a general redirect follower.
- The body is capped while it is read (`GATEWAY_CONTENT_MAX_BYTES`, 5 MiB by default), not after.
- The content type is filtered to a known list; anything else is served as
  `application/octet-stream`.
- A raw-block CID is re-hashed and must match, or the content is refused. A directory CID served
  through a path gateway cannot be re-hashed, because the gateway returns the directory's index
  file rather than the directory block; the response says `x-arabix-content-verified:
  unverifiable` rather than claiming a check that did not happen.

## Forwarding, not proxying

When a name has a `url` text record and no content hash, the gateway answers `302` to that URL.
It does not fetch the page and re-serve it. That is a security choice: content on the owner's own
site stays on the owner's own origin, so the gateway never becomes a proxy for arbitrary HTML and
has no SSRF surface at all on this path.

The target comes from the chain, so no request input can choose a destination - that is what
makes an open redirect structurally impossible here. The record itself is still checked: https
only, no credentials in the authority, no IP literals, no private or internal hosts, no
single-label hosts, and nothing under the gateway's own domain or `.arabix` (which would loop).

## Pages the gateway authors

Every page below is written by the gateway, with `default-src 'none'` and inline styles only: no
script, no font download, no image, no cookie, no analytics. Arabic first with an English line.

| Status | Kind | When |
| --- | --- | --- |
| 200 | landing | the apex domain |
| 200 | site | a live name with content |
| 302 | forward | a live name with a `url` record |
| 400 | `invalid-label` | a label the registry would refuse |
| 400 | `bad-path` | a path that cannot be passed on |
| 404 | `unknown-name` | never registered |
| 404 | `no-content` | live, but nothing to show |
| 404 | `reserved` | an infrastructure label |
| 404 | `unknown-subdomain` | `a.b.<base domain>` |
| 405 | `method-not-allowed` | anything that is not GET or HEAD |
| 409 | `unsafe-target` | the `url` record failed validation |
| 409 | `unsupported-content` | a content hash codec this gateway does not serve |
| 410 | `expired` | past expiry, with the expiry date and a renewal link when configured |
| 421 | `wrong-host` | a Host outside the base domain |
| 429 | `rate-limited` | per-client, per-name limit |
| 502 | `content-unavailable` | no gateway had the content, or it failed verification |
| 503 | `chain-unavailable` | the registry could not be read |
| 503 | `not-configured` | no IPFS gateway configured |
| 500 | `internal` | an unexpected failure |

The pages never echo request data. The only values they show are the label (already validated),
dates the gateway formatted, an enumerated problem code, and the host for a misdirected request.

## Configuration

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `ARABIX_RPC_URL` | yes | - | chain endpoint |
| `ARABIX_CHAIN_ID` | no | 84532 | expected chain |
| `ARABIX_REGISTRY` | yes | - | `ArabixRegistry` address |
| `ARABIX_RESOLVER` | no | - | fallback resolver when a record has no pointer |
| `GATEWAY_BASE_DOMAIN` | yes | - | the conventional domain, e.g. `arabix.com` |
| `GATEWAY_PORT` | no | 8080 | listen port |
| `GATEWAY_PUBLIC_SCHEME` | no | `https` | scheme used in links and HSTS |
| `GATEWAY_APP_URL` | no | - | registrar app, for the renewal link on a 410 |
| `GATEWAY_TLS_CERT_PATH` / `GATEWAY_TLS_KEY_PATH` | no | - | in-process TLS instead of a terminating proxy |
| `IPFS_GATEWAY_URL` | no | - | one or more comma-separated gateways, tried in order |
| `GATEWAY_ALLOW_PRIVATE_UPSTREAMS` | no | `false` | allow a loopback IPFS gateway, for local development only |
| `GATEWAY_CONTENT_MAX_BYTES` | no | 5 MiB | per-response cap |
| `GATEWAY_CONTENT_TIMEOUT_MS` | no | 10000 | per-request timeout |
| `GATEWAY_CONTENT_CACHE_SECONDS` | no | 60 | content `max-age`, still capped by the name's expiry |
| `GATEWAY_RESOLUTION_TTL_SECONDS` | no | 60 | live resolution cache |
| `GATEWAY_NEGATIVE_TTL_SECONDS` | no | 10 | unregistered cache |
| `GATEWAY_EXPIRED_TTL_SECONDS` | no | 30 | expired cache |
| `GATEWAY_CACHE_MAX_ENTRIES` | no | 5000 | resolution cache ceiling |
| `GATEWAY_RATE_LIMIT_PER_MINUTE` | no | 120 | per client per name |
| `GATEWAY_RESERVED_LABELS` | no | - | extra labels to reserve, comma-separated |

Boolean flags are parsed strictly: the string `false` is false, because `Boolean("false")` is
`true` and a coercion would silently enable every switch in a `.env` file.

The service refuses to start on an invalid configuration. A gateway that started with the wrong
chain, the wrong base domain, or an IPFS gateway that points back at itself would serve wrong
content under a trusted name.

## Running it locally

```bash
# 1. a chain with the real contracts and a real IPFS fixture
node --import tsx services/gateway/scripts/preview.mts --port 8099
# prints the base URL and the names it seeded, then serves until interrupted
```

`scripts/preview.mts` starts `anvil`, deploys the contracts through the same harness the
integration tests use, registers `doctor.arabix` (IPFS site plus a URL) and `shop.arabix` (URL
only), and runs the gateway against them. It also captures screenshots when Chrome is available.
It is a development tool: not part of the service, not run in CI.

## What is not implemented

- **No deployment and no DNS.** The domain in the examples is an example.
- **No CDN or WAF in front.** The cache headers are designed for one, but nothing is wired.
- **No per-label circuit breaker.** Rate limiting is per client and per name; a name whose
  content is consistently unavailable is retried on the next request, not short-circuited.
- **No abuse pipeline.** Reporting, takedown and a published response time are phase 5.
- **No reorg handling of its own.** It does not need any: it reads current state per request
  rather than a block log.
- **No IPv6-literal or DNS-rebinding defence beyond configuration checks.** See
  [`gateway-security.md`](gateway-security.md), residual risks.
- **No IDN, no subdomains, no per-name certificates.** One wildcard certificate for the base
  domain.

## Tests

| Suite | Count | What it proves |
| --- | --- | --- |
| `test/unit/host.test.ts` | 6 | host routing, foreign hosts, ports, subdomains, lookalike suffixes |
| `test/unit/labels.test.ts` | 6 | the registry's label rules, punycode refusal, reserved labels |
| `test/unit/net.test.ts` | 4 | private, loopback, link-local and metadata ranges |
| `test/unit/url.test.ts` | 9 | every forwarding target rule, including script URLs and credentials |
| `test/unit/ipfs.test.ts` | 19 | CID and path validation, redirect policy, caps, verification, failover |
| `test/unit/cache.test.ts` | 6 | TTL, expiry cap, LRU ceiling, single flight |
| `test/unit/resolve.test.ts` | 10 | state mapping and the expiry-bounded cache |
| `test/unit/config.test.ts` | 12 | strict flags, domain and gateway validation, TLS pairing |
| `test/unit/pages.test.ts` | 8 | escaping, no script, no external resource, renewal link |
| `test/unit/server.test.ts` | 26 | routing, states, headers, CSP, 304, traversal, 405, 429, 503 |
| `test/integration/gateway.test.ts` | 10 | real chain and real IPFS: serving, forwarding, expiry |

The integration test advances chain time and the wall clock together, which is what lets it prove
the property the cache exists for: a name cached while live stops being served once its term ends,
even though its bytes are still retrievable.
