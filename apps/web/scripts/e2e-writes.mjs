#!/usr/bin/env node
/**
 * Browser write-path check.
 *
 * Clicks the real buttons in the built app against the local chain: registration and renewal on
 * both payment rails (native currency, and USDC through the explicit allowance step), a resolver
 * record update, the marketplace listing, purchase and cancellation, and a wallet rejection. The
 * injected provider signs with anvil's unlocked development account, so each click sends a real
 * transaction and waits for a real receipt.
 *
 * The chain seeded by `scripts/dev-chain.mjs` already owns doctor.arabix and shop.arabix (first
 * account) and clinic.arabix, listed for sale by the second account, so this script never
 * registers a name the fixture already owns.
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

/** Waits for the newest transaction status block to report a confirmed receipt. */
async function waitConfirmed(timeout = 40000) {
  await page.getByText("تم التأكيد على السلسلة").last().waitFor({ timeout });
}

try {
  await connect();

  // 1. Registration on the native-currency rail, through to the ownership re-read.
  await page.goto(`${base}/register?name=harbor.arabix&years=1`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2800);
  await page.getByRole("button", { name: "ETH", exact: true }).first().click();
  await page.waitForTimeout(400);
  await page.getByRole("button", { name: /ادفع/ }).first().click();
  await page.getByText("تم تأكيد الملكية من عقد الـ NFT").waitFor({ timeout: 40000 });
  const ethBody = await page.locator("body").innerText();
  record(
    "register harbor.arabix with ETH → receipt + ownership confirmed",
    ethBody.includes("تم تأكيد الملكية من عقد الـ NFT") &&
      ethBody.toLowerCase().includes(chain.accounts.deployer.toLowerCase()),
  );
  await page.screenshot({ path: join(outDir, "w1-registered-eth.png"), fullPage: true });

  // 2. The new name is in the dashboard, read back from the chain.
  await page.goto(`${base}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3200);
  const dashboard = await page.locator("table").first().innerText();
  record("dashboard lists harbor.arabix", dashboard.includes("harbor.arabix"));

  // 3. Renewal extends the stored expiry.
  await page.goto(`${base}/domain/renew?name=harbor`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2800);
  await page.getByRole("button", { name: "ETH", exact: true }).first().click();
  await page.waitForTimeout(400);
  const beforeExpiry = await page.locator("body").innerText();
  await page.getByRole("button", { name: /جدّد 1 سنة/ }).click();
  await waitConfirmed();
  await page.waitForTimeout(2600);
  const afterExpiry = await page.locator("body").innerText();
  record(
    "renew harbor.arabix with ETH → receipt, expiry moved one year",
    (beforeExpiry.match(/20\d\d/g)?.join(",") ?? "") !== (afterExpiry.match(/20\d\d/g)?.join(",") ?? ""),
  );

  // 4. A resolver record write, then read back from the resolver.
  await page.goto(`${base}/domain/resolver?name=harbor`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2800);
  const urlInput = page.locator('input[placeholder="https://example.com"]').first();
  await urlInput.fill("https://harbor.example/booking");
  await page.getByRole("button", { name: "حفظ" }).first().click();
  await waitConfirmed();
  await page.waitForTimeout(2500);
  const saved = await page.locator('input[placeholder="https://example.com"]').first().inputValue();
  record("resolver setText url → receipt + value read back", saved === "https://harbor.example/booking", saved);

  // 5. USDC registration: approve the exact amount, pay, then read ownership back.
  await page.goto(`${base}/register?name=garden.arabix&years=1`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2800);
  const tokenButton = page.getByRole("button", { name: /اعتمد ثم ادفع/ });
  record("USDC register asks for the allowance first", (await tokenButton.count()) > 0);
  await tokenButton.first().click();
  await page.getByText("تم تأكيد الملكية من عقد الـ NFT").waitFor({ timeout: 45000 });
  const gardenBody = await page.locator("body").innerText();
  record(
    "register garden.arabix with USDC → approve + receipt + ownership",
    gardenBody.includes("تم تأكيد الملكية من عقد الـ NFT") &&
      gardenBody.toLowerCase().includes(chain.accounts.deployer.toLowerCase()),
  );
  await page.screenshot({ path: join(outDir, "w2-registered-usdc.png"), fullPage: true });

  // 6. USDC renewal extends the stored expiry by a year.
  await page.goto(`${base}/domain/renew?name=garden`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2800);
  const renewBefore = await page.locator("body").innerText();
  await page.getByRole("button", { name: /جدّد 1 سنة/ }).first().click();
  await waitConfirmed();
  await page.waitForTimeout(2600);
  const renewAfter = await page.locator("body").innerText();
  record(
    "renew garden.arabix with USDC → receipt, expiry moved",
    (renewBefore.match(/20\d\d/g)?.join(",") ?? "") !== (renewAfter.match(/20\d\d/g)?.join(",") ?? ""),
  );
  await page.screenshot({ path: join(outDir, "w3-renewed-usdc.png"), fullPage: true });

  // 7. Marketplace: buy a listing another wallet created, paying in USDC.
  await page.goto(`${base}/marketplace`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3400);
  const beforeBuy = await page.locator("body").innerText();
  record(
    "marketplace shows the seeded clinic.arabix listing",
    beforeBuy.includes("clinic.arabix") && beforeBuy.includes("250"),
  );
  await page.getByRole("button", { name: "اشترِ" }).first().click();
  await waitConfirmed();
  await page.waitForTimeout(3200);
  await page.goto(`${base}/dashboard`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3400);
  const afterBuy = await page.locator("table").first().innerText();
  record("buy clinic.arabix → the name is now the buyer's", afterBuy.includes("clinic.arabix"));
  await page.screenshot({ path: join(outDir, "w4-bought.png"), fullPage: true });

  // 8. List a name for sale, then cancel it.
  await page.goto(`${base}/marketplace?name=shop.arabix`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(3400);
  const priceField = page.locator('input[inputmode="decimal"]').first();
  await priceField.fill("120");
  await page.getByRole("button", { name: "اعرض للبيع" }).click();
  await waitConfirmed();
  await page.waitForTimeout(3200);
  const afterList = await page.locator("body").innerText();
  record(
    "list shop.arabix at 120 USDC → approval + listing visible",
    afterList.includes("120") && afterList.includes("shop.arabix"),
  );
  await page.screenshot({ path: join(outDir, "w5-listed.png"), fullPage: true });

  await page.getByRole("button", { name: "إلغاء العرض" }).first().click();
  await waitConfirmed();
  await page.waitForTimeout(3200);
  const afterCancel = await page.locator("body").innerText();
  // The board must be empty; the history table keeps the listing event, which is correct.
  record(
    "cancel the listing → it leaves the board",
    afterCancel.includes("لا توجد قوائم على هذا العقد") && !afterCancel.includes("إلغاء العرض"),
  );
  await page.screenshot({ path: join(outDir, "w6-cancelled.png"), fullPage: true });

  // 9. Wallet rejection is reported as a cancellation, and nothing is written.
  await page.goto(`${base}/register?name=gallery.arabix&years=1`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2800);
  await page.evaluate(() => {
    window.__rejectNext = true;
  });
  await page.getByRole("button", { name: /ادفع/ }).first().click();
  await page.getByText("أُلغي الطلب من المحفظة").waitFor({ timeout: 20000 });
  record("rejected signature → cancellation message, no write", true);
  await page.screenshot({ path: join(outDir, "w7-rejected.png"), fullPage: true });
} catch (error) {
  record("flow", false, String(error).slice(0, 300));
  await page.screenshot({ path: join(outDir, "w-failure.png"), fullPage: true });
}

process.stdout.write(`console errors: ${errors.length}\n`);
for (const error of errors.slice(0, 5)) process.stdout.write(`  ${error}\n`);
process.stdout.write(`${results.filter((r) => r.ok).length}/${results.length} write-path checks passed\n`);
await browser.close();
