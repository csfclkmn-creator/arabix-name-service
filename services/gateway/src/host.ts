/**
 * Host routing for the wildcard deployment.
 *
 * `*.gateway.example` is the only host pattern the gateway answers. The Host header is read
 * directly from the request and never from `X-Forwarded-Host`: a header the client can set must
 * not be able to choose which name is served, or a single request to one host could render a
 * different name's content. `trustProxy` is off for the same reason (see src/server.ts).
 *
 * Everything else is a misdirected request. `a.b.gateway.example` is rejected rather than folded
 * into `a`, because subdomains are not part of this protocol version and silently serving the
 * parent would make two different URLs look like the same site.
 */

export type HostProblem = "missing" | "malformed" | "port" | "ip-literal" | "too-long";

export type HostRoute =
  | { readonly kind: "apex"; readonly host: string }
  | { readonly kind: "label"; readonly host: string; readonly label: string }
  | { readonly kind: "subdomain"; readonly host: string }
  | { readonly kind: "foreign"; readonly host: string }
  | { readonly kind: "invalid"; readonly reason: HostProblem };

const ALLOWED = /^[a-z0-9.:\-_]+$/;
const MAX_HOST_LENGTH = 253;

export function routeHost(
  header: string | readonly string[] | undefined,
  baseDomain: string,
): HostRoute {
  if (header === undefined) return { kind: "invalid", reason: "missing" };
  if (typeof header !== "string") return { kind: "invalid", reason: "malformed" };
  if (header.length === 0) return { kind: "invalid", reason: "missing" };

  const lowered = header.toLowerCase().trim();
  if (!ALLOWED.test(lowered)) return { kind: "invalid", reason: "malformed" };

  const withoutPort = stripPort(lowered);
  if (withoutPort === null) return { kind: "invalid", reason: "port" };

  const host = withoutPort.endsWith(".") ? withoutPort.slice(0, -1) : withoutPort;
  if (host.length === 0) return { kind: "invalid", reason: "missing" };
  if (host.length > MAX_HOST_LENGTH) return { kind: "invalid", reason: "too-long" };
  // IPv6 literals arrive bracketed, and the character class above already rejects brackets; an
  // unbracketed literal cannot appear in a Host header. A dotted-quad literal is still possible.
  if (/^[0-9.]+$/.test(host) && host.includes(".")) return { kind: "invalid", reason: "ip-literal" };

  const base = baseDomain.toLowerCase();
  if (host === base) return { kind: "apex", host };

  if (host.endsWith(`.${base}`)) {
    const prefix = host.slice(0, -(base.length + 1));
    if (prefix.length === 0) return { kind: "apex", host };
    if (prefix.includes(".")) return { kind: "subdomain", host };
    return { kind: "label", host, label: prefix };
  }

  return { kind: "foreign", host };
}

/** Removes an optional `:port`. Returns null when the port is present but not a number. */
function stripPort(host: string): string | null {
  const index = host.indexOf(":");
  if (index === -1) return host;
  const rest = host.slice(index + 1);
  if (host.indexOf(":", index + 1) !== -1) return null;
  if (!/^[0-9]{1,5}$/.test(rest)) return null;
  const port = Number(rest);
  if (port < 1 || port > 65535) return null;
  return host.slice(0, index);
}
