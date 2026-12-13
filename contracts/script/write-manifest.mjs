#!/usr/bin/env node
/**
 * Builds deployments/base-sepolia.json from what was actually broadcast.
 *
 * The manifest is the durable record of a deployment: one file with the chain id, every contract
 * address, the transaction that created it, the block, and the governance addresses. It is written
 * from forge's own broadcast artifacts, never typed by hand, so an address in it cannot drift from
 * the transaction that produced it.
 *
 * Usage, from contracts/:
 *   node script/write-manifest.mjs            # writes ../deployments/base-sepolia.json
 *   node script/write-manifest.mjs --check    # exits non-zero if the manifest is missing or stale
 *
 * Optional environment: ARABIX_RESOLVER, ARABIX_TIMELOCK, ARABIX_MULTISIG, ARABIX_EXPECTED_OWNER,
 * ARABIX_SAFE_TX (the transaction hash that executed the ownership handover, when it has happened).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const outPath = resolve(root, "..", "deployments", "base-sepolia.json");
const CHAIN_ID = 84532;

const sources = [
  { file: "broadcast/Deploy.s.sol/84532/run-latest.json", script: "Deploy.s.sol" },
  { file: "broadcast/DeployResolver.s.sol/84532/run-latest.json", script: "DeployResolver.s.sol" },
  { file: "broadcast/DeployGovernance.s.sol/84532/run-latest.json", script: "DeployGovernance.s.sol" },
];

const contracts = {};
const scripts = {};

for (const source of sources) {
  const path = resolve(root, source.file);
  if (!existsSync(path)) continue;
  const run = JSON.parse(readFileSync(path, "utf8"));
  const receipts = new Map((run.receipts ?? []).map((r) => [r.transactionHash, r]));
  const created = [];
  for (const tx of run.transactions ?? []) {
    const receipt = receipts.get(tx.hash);
    if (!tx.contractName || !tx.contractAddress) continue;
    contracts[tx.contractName] = {
      address: tx.contractAddress,
      transactionHash: tx.hash,
      blockNumber: receipt ? Number.parseInt(receipt.blockNumber, 16) : null,
      gasUsed: receipt ? Number.parseInt(receipt.gasUsed, 16) : null,
      status: receipt?.status ?? null,
    };
    created.push(tx.contractName);
  }
  scripts[source.script] = {
    created,
    transactionCount: (run.transactions ?? []).length,
    totalGasUsed: [...receipts.values()].reduce((sum, r) => sum + Number.parseInt(r.gasUsed, 16), 0),
  };
}

const manifest = {
  network: "base-sepolia",
  chainId: CHAIN_ID,
  rpc: "https://sepolia.base.org",
  explorer: "https://sepolia.basescan.org",
  generatedFrom: "forge broadcast artifacts",
  contracts,
  scripts,
  governance: {
    timelock: process.env.ARABIX_TIMELOCK || null,
    multisig: process.env.ARABIX_MULTISIG || null,
    expectedOwner: process.env.ARABIX_EXPECTED_OWNER || null,
    handoverTransaction: process.env.ARABIX_SAFE_TX || null,
  },
  notes: [
    "Base Sepolia only. These contracts hold no real value and are not a production deployment.",
    "Every address here came from a broadcast transaction on chain id 84532.",
  ],
};

if (process.argv.includes("--check")) {
  if (!existsSync(outPath)) {
    console.error("manifest missing:", outPath);
    process.exit(1);
  }
  const current = JSON.parse(readFileSync(outPath, "utf8"));
  const same = JSON.stringify(current.contracts) === JSON.stringify(manifest.contracts);
  if (!same) {
    console.error("manifest is stale: it does not match the broadcast artifacts");
    process.exit(1);
  }
  console.log("manifest matches the broadcast artifacts");
  process.exit(0);
}

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
console.log("wrote", outPath, "with", Object.keys(contracts).length, "contracts");
