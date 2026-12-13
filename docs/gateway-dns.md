# DNS and TLS guide for the gateway

This is the configuration a deployment needs **when you own a domain**. Nothing here has been
done in this repository: no record is published, no certificate is issued, and no account is
created.

Two rules come before any record:

1. **`.arabix` is not delegated.** Do not add `NS` records for `arabix`, do not ask a registrar
   or a root operator to add it, and do not configure a resolver to believe it exists. It is not
   a TLD and this project does not claim it is.
2. **The conventional domain is the only DNS surface.** Everything below is ordinary DNS for a
   domain you already own, e.g. `arabix.com`.

## The records

Assume the gateway is deployed at `edge.example.net` and the base domain is `arabix.com`.

```zonefile
; 1. the apex: the gateway's own pages (landing, /n/<label>, /healthz)
arabix.com.            300 IN A     203.0.113.10
arabix.com.            300 IN AAAA  2001:db8::10

; 2. the wildcard: every name under it is one .arabix name
*.arabix.com.          300 IN CNAME edge.example.net.

; 3. optional: pin the infrastructure hosts so the wildcard cannot answer for them
www.arabix.com.        300 IN CNAME edge.example.net.   ; or your marketing site
app.arabix.com.        300 IN CNAME app-host.example.net.

; 4. certificate authority authorization
arabix.com.            300 IN CAA 0 issue "letsencrypt.org"
arabix.com.            300 IN CAA 0 iodef "mailto:security@arabix.com"
```

Why each one:

- **The wildcard does not cover the apex.** `*.arabix.com` matches `doctor.arabix.com` and not
  `arabix.com`, so the apex needs its own record if you want the landing page and `/n/` paths.
- **A wildcard `CNAME` is fine at a name that is not the zone apex.** Some providers require it
  to be expressed as an `ALIAS`/`ANAME`; the effect is the same.
- **Explicit records beat the wildcard.** That is the cheapest way to keep `www`, `app` and `api`
  pointed at their real hosts. The gateway also refuses those labels itself (404, reserved), so a
  missing explicit record fails closed rather than shadowing a service.
- **CAA restricts who may issue.** Add your own CA if you do not use Let's Encrypt.

## TLS

A wildcard certificate for `*.arabix.com` is the whole story for names: a new registration needs
no new certificate and no DNS change, because the wildcard already covers it.

- **Use DNS-01 validation.** HTTP-01 cannot validate a wildcard. DNS-01 needs an API credential
  for your DNS provider, scoped to the zone, held by the certificate manager, never in this
  repository.
- **Watch ACME rate limits.** Let's Encrypt allows 5 duplicate certificates per week and 50
  certificates per registered domain per week. One wildcard plus one apex certificate per
  environment is well inside that; per-name certificates would not be.
- **Renew at 30 days left** and alert if a renewal fails twice.
- **HSTS is sent by the gateway** when `GATEWAY_PUBLIC_SCHEME=https`. Do not add `preload` until
  you are certain about every subdomain you will ever need.
- **Terminate at the proxy, or in the process.** The proxy is the usual choice. The service can
  also terminate TLS itself with `GATEWAY_TLS_CERT_PATH` and `GATEWAY_TLS_KEY_PATH`, which is
  useful for a small deployment without a proxy.

If a proxy terminates TLS, it must preserve the original `Host` header. The gateway ignores
`X-Forwarded-Host` on purpose: a header the client can set must not choose which name is served.

## Behind a CDN

A CDN in front of the gateway is supported by design (the responses carry `Cache-Control` and
`ETag`), and a few rules keep it safe:

- **Preserve the Host header.** The name is in it. A CDN that rewrites `Host` to the origin host
  breaks routing, and one that routes by a client-settable header breaks isolation.
- **Cache by full host and path**, never by path alone.
- **Do not cache `421`, `500` or `503`.** They are not name-specific answers.
- **`404` and `410` may be cached briefly.** The gateway sends `max-age=10` and `max-age=30`.
- **Content responses are already capped** at the name's remaining lifetime, so a CDN entry cannot
  outlive a name either.

## Verifying a deployment

```bash
dig +short doctor.arabix.com            # must answer: the wildcard is live
dig +short arabix.com                   # must answer: the apex is live
dig +short NS arabix                    # must be empty: .arabix is not delegated
curl -sI https://doctor.arabix.com | head -20
curl -s  https://arabix.com/healthz
curl -sI https://arabix.com/n/doctor | grep -i content-security-policy
```

A correct deployment answers `421` for any Host outside the base domain:

```bash
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: evil.example' https://arabix.com/
```

## What not to do

- Do not add `.arabix` to any resolver, hosts file shipped to users, or public suffix list entry
  that implies ICANN status.
- Do not issue a certificate for `*.arabix`. There is no such zone to validate against.
- Do not point the wildcard at the gateway if you also host services on arbitrary subdomains;
  reserved labels and explicit records cover the ones you know about, and the gateway's own 404
  covers the rest.
- Do not serve the app from the same host that serves user content. Keep the registrar app on its
  own host (`app.arabix.com` with an explicit record) so a name's page can never share an origin
  with a page that asks for a wallet signature.
