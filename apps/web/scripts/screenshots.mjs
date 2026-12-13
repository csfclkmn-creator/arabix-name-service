#!/usr/bin/env node
/**
 * Visual check harness.
 *
 * Drives the real app in Chrome against the local chain started by `scripts/dev-chain.mjs`,
 * with a test wallet injected as an EIP-1193 provider. The wallet signs real transactions on
 * the throwaway anvil chain with anvil's unlocked development account, so the screenshots show
 * state that came from the contracts, not from fixtures in the UI.
 *
 * This is a local development tool: it is not part of the app bundle and is not run in CI.
 *
 * Usage:
 *   node scripts/dev-chain.mjs --write-env        # in one terminal
 *   npm run build && npx next start -p 3100       # in another
 *   node scripts/screenshots.mjs --base http://127.0.0.1:3100 --out /downloads/shots
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
const outDir = arg("out", "/downloads/shots");
const chain = JSON.parse(readFileSync(join(APP_ROOT, ".dev-chain.json"), "utf8"));

mkdirSync(outDir, { recursive: true });

/** EIP-1193 shim: forwards to the local anvil node, which signs for its unlocked accounts. */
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

async function rpc(method, params = []) {
  const response = await fetch(chain.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await response.json();
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result;
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--force-color-profile=srgb"],
});

const desktop = await browser.newContext({
  viewport: { width: 1440, height: 950 },
  deviceScaleFactor: 1,
  locale: "ar-EG",
});
await desktop.addInitScript(walletShim(chain.rpcUrl, chain.accounts.deployer));
const page = await desktop.newPage();

const errors = [];
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});
page.on("pageerror", (error) => errors.push(String(error)));

async function shot(name, url, { wait = 2200, full = true } = {}) {
  await page.goto(`${base}${url}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(wait);
  await page.screenshot({ path: join(outDir, `${name}.png`), fullPage: full });
  process.stdout.write(`captured ${name}\n`);
}

// Connect the injected wallet once; wagmi remembers it for the rest of the context.
await page.goto(`${base}/connect`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(1200);
const connectButton = page.getByRole("button", { name: /Injected|MetaMask|محفظة/i }).first();
if (await connectButton.count()) {
  await connectButton.click();
  await page.waitForTimeout(2500);
}
const connected = await page.locator("text=مربوطة").first().isVisible().catch(() => false);
process.stdout.write(`wallet connected: ${connected}\n`);

await shot("01-landing", "/", { wait: 2600 });
await shot("02-search-doctor", "/search?name=doctor.arabix");
await shot("03-search-available", "/search?name=medroute.arabix");
await shot("04-register", "/register?name=medroute.arabix&years=1", { wait: 2600 });
await shot("05-dashboard", "/dashboard", { wait: 3200 });
await shot("06-domain", "/domain?name=doctor.arabix", { wait: 3200 });
await shot("07-resolver", "/domain/resolver?name=doctor.arabix", { wait: 2800 });
await shot("08-renew", "/domain/renew?name=doctor.arabix", { wait: 2400 });
await shot("09-marketplace", "/marketplace", { wait: 3200 });
await shot("10-activity", "/activity", { wait: 3200 });
await shot("11-connect", "/connect", { wait: 1800 });

// The USDC rail: the register page defaults to the token when the deployment has it wired, and
// the allowance is empty, so the button says the approval comes first.
await shot("11b-register-usdc", "/register?name=garden.arabix&years=1", { wait: 3000 });

// The marketplace with a real seeded listing (clinic.arabix, listed by another wallet).
await shot("11c-marketplace-listing", "/marketplace", { wait: 3600 });

// The listing form, filled in, before anything is signed.
await page.goto(`${base}/marketplace?name=shop.arabix`, { waitUntil: "domcontentloaded" });
await page.waitForTimeout(3200);
const priceInput = page.locator('input[inputmode="decimal"]').first();
if (await priceInput.count()) await priceInput.fill("120");
await page.screenshot({ path: join(outDir, "11d-marketplace-form.png"), fullPage: true });
process.stdout.write("captured 11d-marketplace-form\n");

// The name page shows the live listing, its price and the seller's share after the fee.
await shot("11e-domain-listing", "/domain?name=clinic.arabix", { wait: 3600 });

// Mobile viewport.
const mobile = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  locale: "ar-EG",
});
await mobile.addInitScript(walletShim(chain.rpcUrl, chain.accounts.deployer));
const mobilePage = await mobile.newPage();
for (const [name, url] of [
  ["12-mobile-landing", "/"],
  ["13-mobile-search", "/search?name=doctor.arabix"],
  ["14-mobile-domain", "/domain?name=doctor.arabix"],
  ["14b-mobile-marketplace", "/marketplace"],
  ["14c-mobile-register-usdc", "/register?name=garden.arabix&years=1"],
]) {
  await mobilePage.goto(`${base}${url}`, { waitUntil: "domcontentloaded" });
  await mobilePage.waitForTimeout(2600);
  await mobilePage.screenshot({ path: join(outDir, `${name}.png`), fullPage: true });
  process.stdout.write(`captured ${name}\n`);
}

// Grace state: move chain time past doctor.arabix's one-year expiry, then re-read.
await rpc("evm_increaseTime", [366 * 86400]);
await rpc("evm_mine", []);
await shot("15-grace-domain", "/domain?name=doctor.arabix", { wait: 3200 });
await shot("16-grace-search", "/search?name=doctor.arabix", { wait: 2600 });

// Past grace: the name becomes reclaimable and the records must be gone.
await rpc("evm_increaseTime", [31 * 86400]);
await rpc("evm_mine", []);
await shot("17-reclaimable-search", "/search?name=doctor.arabix", { wait: 2600 });

writeFileSync(join(outDir, "console-errors.json"), JSON.stringify(errors, null, 2));
process.stdout.write(`console errors: ${errors.length}\n`);
for (const error of errors.slice(0, 10)) process.stdout.write(`  ${error}\n`);

await browser.close();
