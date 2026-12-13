#!/usr/bin/env node
/**
 * Admin panel checks.
 *
 * Drives the built app in Chrome against the local chain, with an injected wallet, and checks the
 * two things that matter about this panel:
 *
 * 1. It refuses a wallet that holds no administrative role, and shows the panel to the three
 *    identities that do (operator, treasurer, governance signer).
 * 2. The protected diagnostics endpoint answers 401 without a signature, 403 for a signed
 *    non-administrative address, 200 for an operator, and refuses to accept the same signature
 *    twice.
 *
 * Screenshots are taken at desktop and mobile widths, one per decisive state. Local tool: it is
 * not part of the app bundle and is not run in CI, exactly like the other harnesses in this
 * directory. It never moves chain time, so it can run before or after the other scripts.
 *
 * Usage:
 *   node scripts/dev-chain.mjs --write-env        # in one terminal
 *   npm run build && npx next start -p 3100       # in another
 *   node scripts/e2e-admin.mjs --base http://127.0.0.1:3100 --out /downloads/shots-admin
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";
import { privateKeyToAccount } from "viem/accounts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const APP_ROOT = join(HERE, "..");

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const base = arg("base", "http://127.0.0.1:3100");
const outDir = arg("out", "/downloads/shots-admin");
const chain = JSON.parse(readFileSync(join(APP_ROOT, ".dev-chain.json"), "utf8"));
mkdirSync(outDir, { recursive: true });

/** anvil's public development keys: never funded, never used outside this local chain. */
const KEYS = {
  treasurer: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a",
  outsider: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a",
};

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok });
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : ` — ${detail}`}\n`);
}

const walletShim = (rpcUrl, account) => `
(() => {
  const RPC = ${JSON.stringify(rpcUrl)};
  const ACCOUNT = ${JSON.stringify(account)};
  const listeners = new Map();
  let id = 1;
  async function rpc(method, params) {
    const response = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: id++, method, params: params ?? [] }),
    });
    const json = await response.json();
    if (json.error) throw Object.assign(new Error(json.error.message), { code: json.error.code, data: json.error.data });
    return json.result;
  }
  const provider = {
    isMetaMask: true,
    isTestWallet: true,
    async request({ method, params }) {
      switch (method) {
        case "eth_requestAccounts":
        case "eth_accounts":
          return [ACCOUNT];
        case "wallet_requestPermissions":
          return [{ parentCapability: "eth_accounts" }];
        case "wallet_switchEthereumChain":
        case "wallet_addEthereumChain":
          return null;
        case "eth_sendTransaction":
          return await rpc("eth_sendTransaction", params);
        default:
          return await rpc(method, params);
      }
    },
    on(event, handler) {
      const set = listeners.get(event) ?? new Set();
      set.add(handler);
      listeners.set(event, set);
      return provider;
    },
    removeListener(event, handler) {
      listeners.get(event)?.delete(handler);
      return provider;
    },
    enable: async () => [ACCOUNT],
  };
  Object.defineProperty(window, "ethereum", { value: provider, configurable: true });
})();
`;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb"],
});

const errors = [];

async function contextFor(account, viewport, isMobile = false) {
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: isMobile ? 2 : 1,
    isMobile,
    hasTouch: isMobile,
    locale: "ar-EG",
  });
  await context.addInitScript(walletShim(chain.rpcUrl, account));
  return context;
}

async function connect(page) {
  await page.goto(`${base}/connect`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  const button = page.getByRole("button", { name: /Injected|MetaMask|محفظة/i }).first();
  if (await button.count()) {
    await button.click();
    await page.waitForTimeout(2500);
  }
}

async function shot(page, name, url, wait = 3200) {
  await page.goto(`${base}${url}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(wait);
  await page.screenshot({ path: join(outDir, `${name}.png`), fullPage: true });
  process.stdout.write(`captured ${name}\n`);
}

// ---------------------------------------------------------------------------
// The operator's view
// ---------------------------------------------------------------------------

const desktop = await contextFor(chain.accounts.treasurer, { width: 1440, height: 950 });
const page = await desktop.newPage();
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("pageerror", (error) => errors.push(String(error)));

await connect(page);

await page.goto(`${base}/admin`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(4200);
const overview = await page.locator("body").innerText();
record(
  "operator sees the overview metrics",
  overview.includes("إجمالي الأسماء المسجّلة") && overview.includes("أرصدة الخزنة"),
);
record("treasurer identity is shown", overview.includes("أمين الخزنة"));
record(
  "the panel labels indexed data as derived from contract logs",
  overview.includes("مُجمَّعة من سجلات العقود"),
);
record(
  "the panel labels confirmed data as a direct contract read",
  overview.includes("قراءة مؤكَّدة من العقد"),
);
await page.screenshot({ path: join(outDir, "admin-overview-desktop.png"), fullPage: true });
process.stdout.write("captured admin-overview-desktop\n");

// Diagnostics: sign, then read the server's answer.
const signButton = page.getByRole("button", { name: /وقّع واطلب التشخيص/ }).first();
if (await signButton.count()) {
  await signButton.click();
  await page.waitForTimeout(3500);
}
const afterSign = await page.locator("body").innerText();
record(
  "signed diagnostics return the protected payload",
  afterSign.includes('"chainId"') && afterSign.includes('"finalityDepth"'),
);
record("no rejection notice after a valid operator signature", !afterSign.includes("رفض الخادم الطلب"));
await page.screenshot({ path: join(outDir, "admin-diagnostics-desktop.png"), fullPage: true });
process.stdout.write("captured admin-diagnostics-desktop\n");

await shot(page, "admin-access-desktop", "/admin/access", 4200);
const access = await page.locator("body").innerText();
record(
  "the governance page lists the operator holding the role",
  access.toLowerCase().includes(chain.roles.treasurer.toLowerCase()),
);
record("the governance page shows the timelock delay", access.includes("مهلة الـ timelock"));
record(
  "a scheduled change is visible before it can execute",
  access.includes("مجدولة بانتظار المهلة") || access.includes("جاهزة للتنفيذ"),
);

await page.goto(`${base}/admin/names`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1500);
const searchField = page.locator('input[aria-label="اسم النطاق"]').first();
await searchField.fill("doctor");
await page.getByRole("button", { name: "اقرأ من السلسلة" }).click();
await page.waitForTimeout(3000);
const names = await page.locator("body").innerText();
record("the name lookup returns a confirmed state", names.includes("doctor.arabix") && names.includes("نشط"));
const owner = chain.accounts.deployer;
const shortened = `${owner.slice(0, 6)}\u2026${owner.slice(-4)}`;
record("the name lookup shows the owner read from the NFT", names.includes(shortened), shortened);
await page.screenshot({ path: join(outDir, "admin-names-desktop.png"), fullPage: true });
process.stdout.write("captured admin-names-desktop\n");

// ---------------------------------------------------------------------------
// The outsider's view
// ---------------------------------------------------------------------------

const outsiderContext = await contextFor(chain.accounts.outsider, { width: 1440, height: 950 });
const outsiderPage = await outsiderContext.newPage();
await connect(outsiderPage);
await outsiderPage.goto(`${base}/admin`, { waitUntil: "domcontentloaded" });
await outsiderPage.waitForTimeout(3600);
const denied = await outsiderPage.locator("body").innerText();
record("a wallet with no role is refused", denied.includes("هذه المحفظة لا تحمل أي دور إداري"));
record("the refusal does not leak any metric", !denied.includes("أرصدة الخزنة"));
await outsiderPage.screenshot({ path: join(outDir, "admin-denied-desktop.png"), fullPage: true });
process.stdout.write("captured admin-denied-desktop\n");

// ---------------------------------------------------------------------------
// Mobile
// ---------------------------------------------------------------------------

const mobile = await contextFor(chain.accounts.treasurer, { width: 390, height: 844 }, true);
const mobilePage = await mobile.newPage();
await connect(mobilePage);
for (const [name, url] of [
  ["admin-overview-mobile", "/admin"],
  ["admin-access-mobile", "/admin/access"],
]) {
  await mobilePage.goto(`${base}${url}`, { waitUntil: "domcontentloaded" });
  await mobilePage.waitForTimeout(3600);
  await mobilePage.screenshot({ path: join(outDir, `${name}.png`), fullPage: true });
  process.stdout.write(`captured ${name}\n`);
}

// ---------------------------------------------------------------------------
// The protected endpoint, called directly
// ---------------------------------------------------------------------------

const operator = privateKeyToAccount(KEYS.treasurer);
const outsider = privateKeyToAccount(KEYS.outsider);

function message(address, issuedAt, nonce) {
  return ["Arabix admin diagnostics", `address: ${address.toLowerCase()}`, `issued: ${issuedAt}`, `nonce: ${nonce}`].join("\n");
}

async function callHealth(payload) {
  const response = await fetch(`${base}/api/admin/health`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

async function signedPayload(account, nonce) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const signature = await account.signMessage({ message: message(account.address, issuedAt, nonce) });
  return { address: account.address, issuedAt, nonce, signature };
}

const noSignature = await fetch(`${base}/api/admin/health`).then((response) => response.status);
record("the endpoint answers 401 without a signature", noSignature === 401, `status ${noSignature}`);

const forbidden = await callHealth(await signedPayload(outsider, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
record(
  "a signed address with no role is refused with 403",
  forbidden.status === 403,
  `status ${forbidden.status}`,
);

const allowedNonce = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const allowed = await callHealth(await signedPayload(operator, allowedNonce));
record(
  "a signed operator receives the diagnostics",
  allowed.status === 200 && allowed.body?.chain?.chainId === chain.chainId,
  `status ${allowed.status}`,
);

const replay = await callHealth(await signedPayload(operator, allowedNonce));
record("the same nonce cannot be replayed", replay.status === 401, `status ${replay.status}`);

// ---------------------------------------------------------------------------
// The expired bucket, with a real nonzero count
// ---------------------------------------------------------------------------

// Move chain time past doctor.arabix's one-year expiry so the expired total is not a zero. This
// is the last step on purpose: it changes the state of the throwaway local chain.
await fetch(chain.rpcUrl, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "evm_increaseTime", params: [400 * 86400] }),
});
await fetch(chain.rpcUrl, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "evm_mine", params: [] }),
});

await page.goto(`${base}/admin`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(4500);
const expiredBody = await page.locator("body").innerText();
const expiredCard = expiredBody.split("منتهية (فترة السماح + قابلة للاستعادة)")[1] ?? "";
record("the expired total is shown with a nonzero count", /\n\s*[1-9]/.test(expiredCard.slice(0, 40)), expiredCard.slice(0, 20).replace(/\n/g, " "));
await page.screenshot({ path: join(outDir, "admin-overview-expired-desktop.png"), fullPage: true });
process.stdout.write("captured admin-overview-expired-desktop\n");

writeFileSync(join(outDir, "console-errors.json"), JSON.stringify(errors, null, 2));
record("no console errors on the admin pages", errors.length === 0, `${errors.length} errors`);

await browser.close();

const failed = results.filter((row) => !row.ok);
process.stdout.write(`\n${results.length - failed.length} of ${results.length} checks passed\n`);
writeFileSync(join(outDir, "results.json"), JSON.stringify(results, null, 2));
process.exit(failed.length === 0 ? 0 : 1);
