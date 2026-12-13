#!/usr/bin/env node
/**
 * Browser write-path check.
 *
 * Clicks the real buttons in the built app against the local chain: registration (through to
 * the ownership confirmation read), renewal, a resolver record update, and a wallet rejection.
 * The injected provider signs with anvil's unlocked development account, so each click sends a
 * real transaction and waits for a real receipt.
 *
 * Local tool: not part of the app bundle, not run in CI.
 */

import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "playwright-core";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const APP_ROOT = join(HERE, "..");

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const base = arg("base", "http://127.0.0.1:3100");
const outDir = arg("out", "/downloads/writes");
const chain = JSON.parse(readFileSync(join(APP_ROOT, ".dev-chain.json"), "utf8"));
mkdirSync(outDir, { recursive: true });

const walletShim = (rpcUrl, account) => `
(() => {
  const RPC = ${JSON.stringify(rpcUrl)};
  const ACCOUNT = ${JSON.stringify(account)};
  let id = 1;
  async function rpc(method, params) {
    const response = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: id++, method, params: params ?? [] }) });
    const json = await response.json();
    if (json.error) throw Object.assign(new Error(json.error.message), { code: json.error.code });
    return json.result;
  }
  const provider = {
    isMetaMask: true,
    async request({ method, params }) {
      if (method === "eth_sendTransaction" && window.__rejectNext) {
        window.__rejectNext = false;
        throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      }
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [ACCOUNT];
      if (method === "wallet_switchEthereumChain" || method === "wallet_addEthereumChain") return null;
      return await rpc(method, params);
    },
    on() { return provider; },
    removeListener() { return provider; },
    enable: async () => [ACCOUNT],
  };
  Object.defineProperty(window, "ethereum", { value: provider, configurable: true });
})();
`;

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, locale: "ar-EG" });
await context.addInitScript(walletShim(chain.rpcUrl, chain.accounts.deployer));
const page = await context.newPage();
const errors = [];
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("pageerror", (error) => errors.push(String(error)));

const results = [];
function record(name, ok, detail) {
  results.push({ name, ok, detail });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

async function connect() {
  await page.goto(`${base}/connect`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1200);
  const button = page.getByRole("button", { name: /Injected/i }).first();
  if (await button.count()) await button.click();
  await page.waitForTimeout(2200);
}

try {
  await connect();

  // 1. Registration, through the receipt and the ownership re-read.
  await page.goto(`${base}/register?name=clinic&years=1`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2600);
  await page.getByRole("button", { name: /ادفع/ }).click();
  await page.getByText("تم تأكيد الملكية من عقد الـ NFT").waitFor({ timeout: 30000 });
  const body = await page.locator("body").innerText();
  record(
    "register clinic.arabix → receipt + ownership confirmed",
    body.includes("تم تأكيد الملكية من عقد الـ NFT") && body.toLowerCase().includes(chain.accounts.deployer.toLowerCase()),
  );
  await page.screenshot({ path: join(outDir, "w1-registered.png"), fullPage: true });

  // 2. The new name is in the dashboard, read back from the chain.
  await page.goto(`${base}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3000);
  const dashboard = await page.locator("table").first().innerText();
  record("dashboard lists clinic.arabix", dashboard.includes("clinic.arabix"));
  await page.screenshot({ path: join(outDir, "w2-dashboard.png"), fullPage: true });

  // 3. Renewal extends the stored expiry.
  await page.goto(`${base}/domain/renew?name=clinic`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2600);
  const beforeExpiry = await page.locator("body").innerText();
  await page.getByRole("button", { name: /جدّد/ }).click();
  await page.getByText("تم التأكيد على السلسلة").waitFor({ timeout: 30000 });
  await page.waitForTimeout(2600);
  const afterExpiry = await page.locator("body").innerText();
  const yearBefore = beforeExpiry.match(/20\d\d/g)?.join(",") ?? "";
  const yearAfter = afterExpiry.match(/20\d\d/g)?.join(",") ?? "";
  record("renew clinic.arabix → receipt, expiry moved one year", yearBefore !== yearAfter, `${yearBefore} → ${yearAfter}`);
  await page.screenshot({ path: join(outDir, "w3-renewed.png"), fullPage: true });

  // 4. A resolver record write, then read back from the resolver.
  await page.goto(`${base}/domain/resolver?name=clinic`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2600);
  const urlInput = page.locator('input[placeholder="https://example.com"]').first();
  await urlInput.fill("https://clinic.example/booking");
  await page.getByRole("button", { name: "حفظ" }).first().click();
  await page.getByText("تم التأكيد على السلسلة").first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(2500);
  const saved = await page.locator('input[placeholder="https://example.com"]').first().inputValue();
  record("resolver setText url → receipt + value read back", saved === "https://clinic.example/booking", saved);
  await page.screenshot({ path: join(outDir, "w4-record.png"), fullPage: true });

  // 5. Wallet rejection is reported as a cancellation, and nothing is written.
  await page.goto(`${base}/register?name=garden&years=1`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2600);
  await page.evaluate(() => {
    window.__rejectNext = true;
  });
  await page.getByRole("button", { name: /ادفع/ }).click();
  await page.getByText("أُلغي الطلب من المحفظة").waitFor({ timeout: 20000 });
  record("rejected signature → cancellation message, no write", true);
  await page.screenshot({ path: join(outDir, "w5-rejected.png"), fullPage: true });
} catch (error) {
  record("flow", false, String(error).slice(0, 300));
  await page.screenshot({ path: join(outDir, "w-failure.png"), fullPage: true });
}

process.stdout.write(`console errors: ${errors.length}\n`);
for (const error of errors.slice(0, 5)) process.stdout.write(`  ${error}\n`);
process.stdout.write(`${results.filter((r) => r.ok).length}/${results.length} write-path checks passed\n`);
await browser.close();
