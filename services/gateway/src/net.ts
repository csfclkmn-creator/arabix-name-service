/**
 * Address classification for the gateway's outbound edges.
 *
 * The gateway makes exactly two kinds of outbound request: JSON-RPC to the chain, and HTTP to an
 * IPFS gateway. Both destinations come from operator configuration, never from the request, so
 * these helpers are not the only control that stops SSRF: they are the second one. They exist so
 * that a misconfiguration (or a later feature that accepts a caller-supplied target) cannot turn
 * the gateway into a proxy for `127.0.0.1`, `169.254.169.254` or a private network.
 *
 * Deliberately textual and dependency-free: no DNS lookup happens here. A hostname that resolves
 * to a private address is a resolver-level problem, which the deployment guide covers with an
 * egress firewall and a pinned gateway allowlist.
 */

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IPV6 = /^[0-9a-f:]+$/;

/** True when the string is a dotted-quad IPv4 literal. */
export function isIpv4Literal(value: string): boolean {
  const match = IPV4.exec(value);
  if (match === null) return false;
  return match.slice(1).every((part) => {
    const n = Number(part);
    return part.length > 0 && n >= 0 && n <= 255 && String(n) === part;
  });
}

/** True when the string (without brackets) is an IPv6 literal. */
export function isIpv6Literal(value: string): boolean {
  const candidate = value.toLowerCase();
  if (!candidate.includes(":")) return false;
  if (!IPV6.test(candidate)) return false;
  // A single colon is not IPv6, and more than one `::` is invalid.
  if ((candidate.match(/::/g) ?? []).length > 1) return false;
  return true;
}

export function isIpLiteral(host: string): boolean {
  return isIpv4Literal(host) || isIpv6Literal(host);
}

function octets(ip: string): [number, number, number, number] | null {
  const match = IPV4.exec(ip);
  if (match === null) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])];
}

/**
 * True for every IPv4 range that must never be reachable from the gateway: this-network,
 * private, carrier-grade NAT, loopback, link-local (cloud metadata), documentation, benchmark,
 * multicast, reserved and broadcast.
 */
export function isPrivateIpv4(ip: string): boolean {
  const parts = octets(ip);
  if (parts === null) return false;
  const [a, b, c] = parts;

  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

/** True for loopback, unspecified, unique-local, link-local and multicast IPv6, including
 * IPv4-mapped addresses that point into a private v4 range. */
export function isPrivateIpv6(ip: string): boolean {
  const candidate = ip.toLowerCase().replace(/^\[|\]$/g, "");
  if (candidate === "::" || candidate === "::1") return true;
  if (candidate.startsWith("fc") || candidate.startsWith("fd")) return true;
  if (/^fe[89ab]/.test(candidate)) return true;
  if (candidate.startsWith("ff")) return true;
  const mapped = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(candidate);
  if (mapped !== null && mapped[1] !== undefined) return isPrivateIpv4(mapped[1]);
  return false;
}

/** Hostnames that resolve inside a network, a container or a cloud metadata service. */
const INTERNAL_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa", ".localdomain", ".lan", ".intranet"];
const INTERNAL_HOSTS = new Set([
  "localhost",
  "metadata",
  "metadata.google.internal",
  "instance-data",
  "kubernetes.default",
]);

export function isInternalHostname(host: string): boolean {
  const candidate = host.toLowerCase().replace(/\.$/, "");
  if (INTERNAL_HOSTS.has(candidate)) return true;
  return INTERNAL_SUFFIXES.some((suffix) => candidate.endsWith(suffix));
}

/** True when the host is an IP literal or a name that only exists inside a network. */
export function isPrivateHost(host: string): boolean {
  const candidate = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIpv4Literal(candidate)) return isPrivateIpv4(candidate);
  if (isIpv6Literal(candidate)) return isPrivateIpv6(candidate);
  return isInternalHostname(candidate);
}

/** True when the host is a single label, for example `intranet` or `printer`. */
export function isSingleLabelHost(host: string): boolean {
  const candidate = host.replace(/\.$/, "");
  return candidate.length > 0 && !candidate.includes(".");
}
