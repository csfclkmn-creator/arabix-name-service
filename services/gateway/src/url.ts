/**
 * The only place a redirect target is decided.
 *
 * "Conventional website forwarding" means: when a name has a `url` text record, the gateway
 * sends the browser to it. That makes the target owner-controlled data read from the chain, not
 * request data, which is the structural reason this gateway cannot be an open redirect: no query
 * parameter, path segment or header ever selects a destination. The checks below are the second
 * half of the same guarantee, for the case where the record itself is hostile:
 *
 * - https only, so a name cannot downgrade its visitors;
 * - no credentials in the authority, which is how `https://trusted.example@evil.example` reads;
 * - no IP literals and no private or internal hostnames, so the gateway cannot be pointed at
 *   `127.0.0.1`, a cloud metadata service or an intranet host;
 * - no single-label host, which only resolves inside a network;
 * - nothing under the gateway's own domain, or under `.arabix`, which would loop.
 */

import { isIpLiteral, isPrivateHost, isSingleLabelHost } from "./net.js";

export type TargetProblem =
  | "empty"
  | "too-long"
  | "control-characters"
  | "not-a-url"
  | "insecure-scheme"
  | "credentials"
  | "ip-literal"
  | "private-host"
  | "single-label"
  | "gateway-domain"
  | "arabix-domain";

export type TargetResult =
  | { readonly ok: true; readonly url: string }
  | { readonly ok: false; readonly problem: TargetProblem };

export interface TargetOptions {
  readonly baseDomain: string;
  /** Allow `http:` targets. Off by default; a plaintext site is not forwarded. */
  readonly allowInsecure?: boolean;
}

const MAX_TARGET_LENGTH = 2048;
// eslint-disable-next-line no-control-regex -- the point is to detect control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f\s]/;

export function validateExternalTarget(raw: string, options: TargetOptions): TargetResult {
  const value = raw.trim();
  if (value.length === 0) return { ok: false, problem: "empty" };
  if (value.length > MAX_TARGET_LENGTH) return { ok: false, problem: "too-long" };
  if (CONTROL.test(value)) return { ok: false, problem: "control-characters" };

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, problem: "not-a-url" };
  }

  if (url.protocol !== "https:" && !(options.allowInsecure === true && url.protocol === "http:")) {
    return { ok: false, problem: "insecure-scheme" };
  }
  if (url.username.length > 0 || url.password.length > 0) {
    return { ok: false, problem: "credentials" };
  }

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host.length === 0) return { ok: false, problem: "not-a-url" };
  if (isIpLiteral(host.replace(/^\[|\]$/g, ""))) return { ok: false, problem: "ip-literal" };
  if (isPrivateHost(host)) return { ok: false, problem: "private-host" };
  if (isSingleLabelHost(host)) return { ok: false, problem: "single-label" };

  const base = options.baseDomain.toLowerCase();
  if (host === base || host.endsWith(`.${base}`)) return { ok: false, problem: "gateway-domain" };
  if (host === "arabix" || host.endsWith(".arabix")) return { ok: false, problem: "arabix-domain" };

  return { ok: true, url: url.toString() };
}

/** English explanation for the 409 page. Never includes the rejected value. */
export function describeTargetProblem(problem: TargetProblem): string {
  switch (problem) {
    case "empty":
      return "The name's website record is empty.";
    case "too-long":
      return "The name's website record is too long.";
    case "control-characters":
      return "The name's website record contains control characters or whitespace.";
    case "not-a-url":
      return "The name's website record is not a URL.";
    case "insecure-scheme":
      return "The name's website record is not an https URL, so it is not forwarded.";
    case "credentials":
      return "The name's website record embeds credentials, so it is not forwarded.";
    case "ip-literal":
      return "The name's website record points at an IP address, so it is not forwarded.";
    case "private-host":
      return "The name's website record points at a private or internal address, so it is not forwarded.";
    case "single-label":
      return "The name's website record points at a host that only resolves inside a network.";
    case "gateway-domain":
      return "The name's website record points back at this gateway, which would loop.";
    case "arabix-domain":
      return "The name's website record points at another .arabix name, which would loop through a gateway.";
  }
}
