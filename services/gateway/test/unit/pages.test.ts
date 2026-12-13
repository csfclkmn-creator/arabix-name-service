import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { escapeHtml, renderLanding, renderPage, renderRedirect } from "../../src/pages.js";

describe("escapeHtml", () => {
  it("escapes every character that could break out of text or an attribute", () => {
    assert.equal(escapeHtml(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  });
});

describe("renderPage", () => {
  it("states the status, the kind and the name", () => {
    const html = renderPage({ status: 410, kind: "expired", facts: { label: "doctor", expiry: "2026-01-01" } });
    assert.match(html, /HTTP 410/);
    assert.match(html, /expired/);
    assert.match(html, /doctor\.arabix/);
    assert.match(html, /2026-01-01/);
    assert.match(html, /lang="ar"/);
  });

  it("renders no script and no external resource", () => {
    const html = renderPage({ status: 404, kind: "unknown-name", facts: { label: "doctor" } });
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /https?:\/\//i);
    assert.doesNotMatch(html, /<img/i);
  });

  it("adds a renewal link only when one is configured", () => {
    const withLink = renderPage({
      status: 410,
      kind: "expired",
      facts: { label: "doctor", renewUrl: "https://app.example/domain/renew?name=doctor.arabix" },
    });
    assert.match(withLink, /href="https:\/\/app\.example\/domain\/renew\?name=doctor\.arabix"/);

    const without = renderPage({ status: 410, kind: "expired", facts: { label: "doctor" } });
    assert.doesNotMatch(without, /renew\?name=/);
  });

  it("escapes a label that reaches the page", () => {
    const html = renderPage({ status: 400, kind: "invalid-label", facts: { label: "<script>x</script>" } });
    assert.doesNotMatch(html, /<script>x<\/script>/);
    assert.match(html, /&lt;script&gt;/);
  });
});

describe("renderLanding", () => {
  it("shows the subdomain pattern for the configured domain", () => {
    const html = renderLanding("arabix.com", null);
    assert.match(html, /doctor\.arabix\.com/);
    assert.match(html, /not an ICANN top-level domain/);
    assert.doesNotMatch(html, /href="https:\/\/app/);
  });

  it("links the app when one is configured", () => {
    const html = renderLanding("arabix.com", "https://arabix.com");
    assert.match(html, /href="https:\/\/arabix\.com"/);
  });
});

describe("renderRedirect", () => {
  it("shows the destination and links to it", () => {
    const html = renderRedirect("https://medroute.example/doctor", "doctor");
    assert.match(html, /href="https:\/\/medroute\.example\/doctor"/);
    assert.match(html, /doctor\.arabix/);
  });
});
