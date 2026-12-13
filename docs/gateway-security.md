# Gateway security notes

The gateway is the one component that serves other people's content under a domain we control, so
its failure modes are the interesting ones: serving attacker content under a trusted name,
becoming a proxy for the operator's own network, or forwarding a visitor somewhere they did not
mean to go.

This document states what the code does, where, and what is still open. It is defensive: it
describes controls and residual risk, not techniques.

## 1. What the gateway can reach

| Outbound | Destination | Chosen by |
| --- | --- | --- |
| JSON-RPC | `ARABIX_RPC_URL` | operator configuration |
| HTTP | `IPFS_GATEWAY_URL` (one or more) | operator configuration |
| nothing else | - | - |

No request input reaches an outbound URL. The label selects a *record*, and the record selects a
CID; both are validated before use. That is the structural reason SSRF is hard here, and it is
why the checks below are described as a second line rather than the first.

## 2. Controls

| Threat | Control | Where | Residual risk |
| --- | --- | --- | --- |
| Open redirect | the target comes from the chain, never from the request; https only; no credentials; no IP literals; no private or single-label hosts; no loop to the gateway or `.arabix` | `src/url.ts` | a name owner can still point their own name at a hostile-but-public https site. That is the product working as designed; the abuse process covers it |
| SSRF through IPFS | gateway list from configuration; private ranges refused unless explicitly allowed; redirects limited to the same origin and the same CID; no other outbound request exists | `src/ipfs.ts`, `src/config.ts`, `src/net.ts` | DNS rebinding of a configured gateway hostname. Mitigated by an egress firewall and a pinned allowlist, not by code |
| Path traversal | every segment validated: no `.`, no `..`, no `/`, `\`, `%` or NUL; 8 segments and 512 bytes at most; the CID is re-serialised | `src/ipfs.ts` | none known |
| Malformed or hostile CID | parsed with `multiformats`, length-capped, canonical form used in the URL | `src/ipfs.ts` | none known |
| Tampered content | a raw-block CID is re-hashed and must match; a directory CID is reported `unverifiable` instead of pretending | `src/ipfs.ts` | a path gateway is trusted for directory CIDs. Use a gateway you control, or a node, if that matters |
| Serving an expired name | the registry's own `isActive` gates every read, and the cache TTL is capped at the expiry | `src/resolve.ts` | none known; the integration test advances chain time to prove it |
| Untrusted HTML with privilege | user content on its own subdomain with `script-src 'self'` and `frame-ancestors 'none'`; on the apex `/n/` path it is served into a sandboxed opaque origin (`CSP sandbox`, no `allow-same-origin`); no cookies are ever set | `src/server.ts` | a subdomain still shares a cookie domain if the app sets `Domain=.arabix.com`. The DNS guide forbids that |
| Host header confusion | `Host` only; `trustProxy: false`; `X-Forwarded-Host` ignored; any host outside the base domain gets 421 | `src/server.ts`, `src/host.ts` | a proxy that rewrites `Host` breaks routing visibly rather than silently |
| Infrastructure host shadowing | reserved labels refused (404) before resolution | `src/labels.ts` | the durable fix is an on-chain reserved list, phase 5 |
| Resource exhaustion | request body cap, per-response byte cap read incrementally, upstream timeout, bounded resolution cache, per-client per-name rate limit, 8-segment path cap | `src/server.ts`, `src/ipfs.ts`, `src/cache.ts` | volumetric DoS at the network edge is out of scope for the process |
| Error-page injection | every interpolation escaped; the only values are a validated label, gateway-formatted dates, an enumerated problem code and the host | `src/pages.ts` | none known |
| Detail leakage in errors | problem codes are enumerated strings; upstream URLs, RPC messages and content source errors are logged, never rendered | `src/server.ts` | logs must be handled as operational data |
| Header passthrough from IPFS | only a filtered `content-type` and a computed `etag` are taken from the upstream response; `set-cookie` and everything else are dropped | `src/ipfs.ts`, `src/server.ts` | none known |

## 3. What the pages do not do

The gateway's own pages are static HTML with inline CSS. No script, no font download, no image,
no cookie, no analytics, no third-party request. `Content-Security-Policy: default-src 'none'` with
`style-src 'unsafe-inline'` is the whole budget.

## 4. Cookies and origins

The gateway sets no cookie and reads none. Two consequences worth stating explicitly:

- A name's page cannot read anything belonging to the gateway or the app, as long as the app does
  not set a cookie with `Domain=.arabix.com`. Use host-only cookies on the app host.
- The `/n/<label>` form is for deployments without wildcard DNS. It shares an origin with the
  gateway's own pages, so content there is served with `CSP sandbox` and no `allow-same-origin`:
  scripts run, storage and cookies do not resolve to the apex origin. Prefer the subdomain form.

## 5. Logging

Each request logs the label, the outcome and, for failures, an enumerated problem code. Upstream
URLs and RPC error text stay in the log line, never in the response. No header, cookie or body is
logged.

## 6. Open items

- **DNS rebinding.** The gateway validates the configured gateway hostname as a string. A
  hostname that resolves to a private address is a resolver-level problem. Mitigation belongs in
  the deployment: pin the IPFS gateway to a known address, and egress-firewall the service so it
  can reach the RPC, the IPFS gateway and nothing else.
- **Abuse.** Nothing here decides whether a name's content is acceptable. That needs a published
  policy, a reporting channel and a takedown path (phase 5). Until then the honest position is
  that the gateway is a technical component, not a moderated service.
- **Availability.** One process, one region, no circuit breaker. A name whose content is
  consistently unavailable costs one upstream attempt per request.
- **Certificate and DNS compromise.** Inherent to the design. CAA, registrar lock, DNSSEC where
  available, and certificate transparency monitoring are the controls; see
  [`gateway-dns.md`](gateway-dns.md).
- **Supply chain.** The gateway depends on `fastify`, `zod`, `pino`, `dotenv`, `multiformats` and
  the resolution SDK, all pinned in the lockfile and listed with licences in
  [`dependencies.md`](dependencies.md).
