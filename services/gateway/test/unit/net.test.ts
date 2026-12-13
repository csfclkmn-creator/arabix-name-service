import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isInternalHostname, isIpLiteral, isPrivateHost, isPrivateIpv4, isPrivateIpv6 } from "../../src/net.js";

describe("private address classification", () => {
  it("flags every private and special IPv4 range", () => {
    const blocked = [
      "0.0.0.0",
      "10.0.0.1",
      "10.255.255.255",
      "100.64.0.1",
      "127.0.0.1",
      "127.1.2.3",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.0.1",
      "192.0.2.5",
      "192.168.1.1",
      "198.18.0.1",
      "198.51.100.7",
      "203.0.113.9",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
    ];
    for (const ip of blocked) assert.equal(isPrivateIpv4(ip), true, ip);
  });

  it("allows public IPv4 addresses", () => {
    for (const ip of ["1.1.1.1", "8.8.8.8", "93.184.216.34", "172.15.0.1", "172.32.0.1", "100.63.0.1"]) {
      assert.equal(isPrivateIpv4(ip), false, ip);
    }
  });

  it("flags loopback, unique-local, link-local and multicast IPv6", () => {
    for (const ip of ["::", "::1", "fc00::1", "fd12:3456::1", "fe80::1", "febf::1", "ff02::1", "::ffff:127.0.0.1"]) {
      assert.equal(isPrivateIpv6(ip), true, ip);
    }
    assert.equal(isPrivateIpv6("2606:4700:4700::1111"), false);
  });

  it("detects IP literals and internal names", () => {
    assert.equal(isIpLiteral("10.0.0.1"), true);
    assert.equal(isIpLiteral("::1"), true);
    assert.equal(isIpLiteral("example.com"), false);
    assert.equal(isIpLiteral("999.1.1.1"), false);
    assert.equal(isInternalHostname("localhost"), true);
    assert.equal(isInternalHostname("api.localhost"), true);
    assert.equal(isInternalHostname("metadata.google.internal"), true);
    assert.equal(isInternalHostname("printer.local"), true);
    assert.equal(isInternalHostname("example.com"), false);
    assert.equal(isPrivateHost("169.254.169.254"), true);
    assert.equal(isPrivateHost("example.com"), false);
  });
});
