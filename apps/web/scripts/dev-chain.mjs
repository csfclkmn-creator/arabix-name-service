#!/usr/bin/env node
/**
 * Local development chain: anvil + the real contracts + seeded names.
 *
 * This is the only way this repository produces a working deployment, and it is deliberately
 * local: a throwaway anvil process with anvil's public development accounts, no funded key, no
 * public network. It deploys the six contracts from the Foundry build artifacts, wires them the
 * way `contracts/script/Deploy.s.sol` does, registers a few names through the real registrar,
 * writes their resolver records, and prints the addresses as a `.env.local` for the web app.
 *
 * Usage:
 *   node scripts/dev-chain.mjs [--port 8545] [--write-env]
 *
 * Requires `forge build` to have run in contracts/ (CI and the README do this first).
 */

import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { CID } from "multiformats/cid";
import { sha256 } from "multiformats/hashes/sha2";
import * as raw from "multiformats/codecs/raw";
import { createPublicClient, createWalletClient, getAddress, http, keccak256, toBytes, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const APP_ROOT = join(HERE, "..");
const REPO_ROOT = join(APP_ROOT, "..", "..");
const CONTRACTS_DIR = join(REPO_ROOT, "contracts");
const OUT_DIR = join(CONTRACTS_DIR, "out");

/** anvil account #0. Public development key, never funded on a real network. */
const DEPLOYER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
/** anvil account #1: the wallet address doctor.arabix points at. */
const DOCTOR_WALLET_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

const CHAIN_ID = 84532;

function binPath(name) {
  const local = join(homedir(), ".foundry", "bin", name);
  return existsSync(local) ? local : name;
}

function artifact(name) {
  const path = join(OUT_DIR, `${name}.sol`, `${name}.json`);
  if (!existsSync(path)) {
    execFileSync(binPath("forge"), ["build"], {
      cwd: CONTRACTS_DIR,
      stdio: "inherit",
      env: { ...process.env, PATH: `${join(homedir(), ".foundry", "bin")}:${process.env.PATH ?? ""}` },
    });
  }
  const json = JSON.parse(readFileSync(path, "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object };
}

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function parseArgs(argv) {
  const args = { port: null, writeEnv: false };
  for (let index = 0; index < argv.length; index++) {
    const value = argv[index];
    if (value === "--port") args.port = Number(argv[++index]);
    if (value === "--write-env") args.writeEnv = true;
  }
  return args;
}

/** A CID that really matches the bytes: a raw block of the fixture page. */
async function contentCid(text) {
  const bytes = new TextEncoder().encode(text);
  return CID.createV1(raw.code, await sha256.digest(bytes)).toString();
}

const FIXTURE_SITE = `<!doctype html>
<html lang="ar" dir="rtl">
  <head><meta charset="utf-8" /><title>عيادة النيل</title></head>
  <body><h1>عيادة النيل</h1><p>هذه صفحة تجريبية محلية تُستخدم لتوليد CID حقيقي لسجل contenthash.</p></body>
</html>`;

const args = parseArgs(process.argv.slice(2));
const port = args.port ?? (await freePort());
const rpcUrl = `http://127.0.0.1:${port}`;

const anvilLog = join(APP_ROOT, ".dev-chain.log");
const anvil = spawn(
  binPath("anvil"),
  ["--host", "127.0.0.1", "--port", String(port), "--chain-id", String(CHAIN_ID), "--silent"],
  { stdio: ["ignore", "pipe", "pipe"] },
);
anvil.stdout.pipe(process.stdout);
anvil.stderr.pipe(process.stderr);

const deployer = privateKeyToAccount(DEPLOYER_KEY);
const doctorWallet = privateKeyToAccount(DOCTOR_WALLET_KEY);

const publicClient = createPublicClient({ transport: http(rpcUrl) });
const wallet = createWalletClient({ account: deployer, transport: http(rpcUrl) });

async function waitForChain() {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      await publicClient.getBlockNumber();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("anvil did not start");
}

/**
 * Explicit nonces keep the deployment addresses identical on every run (anvil starts from
 * nonce 0), so a committed `.env.local` and the screenshots stay valid across restarts.
 */
let nextNonce = 0;

async function deploy(name, deployArgs) {
  const { abi, bytecode } = artifact(name);
  const hash = await wallet.deployContract({
    abi,
    bytecode,
    args: deployArgs,
    account: deployer,
    nonce: nextNonce++,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.contractAddress === null) throw new Error(`${name} deployment failed`);
  return { address: getAddress(receipt.contractAddress), abi };
}

async function send(address, abi, functionName, functionArgs, account = deployer) {
  const hash = await wallet.writeContract({
    address,
    abi,
    functionName,
    args: functionArgs,
    account,
    nonce: nextNonce++,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${functionName} reverted`);
  return receipt;
}

function labelhash(label) {
  return keccak256(toBytes(label));
}

async function main() {
  await waitForChain();

  const nft = await deploy("ArabixNFT", [deployer.address]);
  const registry = await deploy("ArabixRegistry", [nft.address, deployer.address]);
  const oracle = await deploy("ArabixPriceOracle", [
    50_000_000_000_000_000n, // 0.05 ETH / year for 3 characters
    10_000_000_000_000_000n, // 0.01 ETH / year for 4
    2_000_000_000_000_000n, // 0.002 ETH / year for 5+
    deployer.address,
  ]);
  const treasury = await deploy("ArabixTreasury", [deployer.address]);
  const registrar = await deploy("ArabixRegistrar", [
    registry.address,
    oracle.address,
    treasury.address,
    deployer.address,
  ]);
  const resolver = await deploy("ArabixResolver", [registry.address, deployer.address]);

  // Wiring, exactly as Deploy.s.sol does it.
  await send(nft.address, nft.abi, "setRegistry", [registry.address]);
  await send(registry.address, registry.abi, "setRegistrar", [registrar.address]);
  await send(registry.address, registry.abi, "setResolverContract", [resolver.address]);

  const siteCid = await contentCid(FIXTURE_SITE);

  async function register(label, years) {
    const price = await publicClient.readContract({
      address: registrar.address,
      abi: registrar.abi,
      functionName: "priceOf",
      args: [label, BigInt(years)],
    });
    const hash = await wallet.writeContract({
      address: registrar.address,
      abi: registrar.abi,
      functionName: "register",
      args: [label, deployer.address, resolver.address, BigInt(years)],
      value: price,
      account: deployer,
      nonce: nextNonce++,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`register(${label}) reverted`);
    return receipt;
  }

  const doctorReceipt = await register("doctor", 1);
  await register("shop", 1);

  // doctor.arabix: wallet address, conventional URL, IPFS content hash, text and metadata.
  const doctorHash = labelhash("doctor");
  const doctorContenthash = toHex(
    new Uint8Array([0xe3, 0x01, ...CID.parse(siteCid).bytes]),
  );
  await send(resolver.address, resolver.abi, "setAddr", [doctorHash, doctorWallet.address]);
  await send(resolver.address, resolver.abi, "setContenthash", [doctorHash, doctorContenthash]);
  await send(resolver.address, resolver.abi, "setText", [doctorHash, "url", "https://medroute.example/doctor"]);
  await send(resolver.address, resolver.abi, "setText", [doctorHash, "email", "doctor@medroute.example"]);
  await send(resolver.address, resolver.abi, "setText", [doctorHash, "description", "عيادة النيل — القاهرة"]);
  await send(resolver.address, resolver.abi, "setMetadata", [doctorHash, "clinic-id", "cairo-01"]);

  await send(resolver.address, resolver.abi, "setText", [labelhash("shop"), "url", "https://shop.example/catalogue"]);

  const deployBlock = 0n;
  const env = [
    `NEXT_PUBLIC_RPC_URL=${rpcUrl}`,
    `NEXT_PUBLIC_REGISTRY_ADDRESS=${registry.address}`,
    `NEXT_PUBLIC_REGISTRAR_ADDRESS=${registrar.address}`,
    `NEXT_PUBLIC_DEPLOY_BLOCK=${deployBlock}`,
    "",
  ].join("\n");

  if (args.writeEnv) {
    writeFileSync(join(APP_ROOT, ".env.local"), env);
  }

  const summary = {
    rpcUrl,
    chainId: CHAIN_ID,
    registry: registry.address,
    registrar: registrar.address,
    nft: nft.address,
    resolver: resolver.address,
    treasury: treasury.address,
    oracle: oracle.address,
    deployBlock: deployBlock.toString(),
    accounts: { deployer: deployer.address, doctorWallet: doctorWallet.address },
    siteCid,
    seeded: {
      doctor: { owner: deployer.address, addressRecord: doctorWallet.address, url: "https://medroute.example/doctor", cid: siteCid },
      shop: { owner: deployer.address, url: "https://shop.example/catalogue" },
    },
    doctorRegistrationTx: doctorReceipt.transactionHash,
  };
  writeFileSync(join(APP_ROOT, ".dev-chain.json"), JSON.stringify(summary, null, 2));

  process.stdout.write(`\n${env}\n`);
  process.stdout.write(`doctor.arabix CID: ${siteCid}\n`);
  process.stdout.write(`wrote ${join(APP_ROOT, ".dev-chain.json")}\n`);
  if (!args.writeEnv) process.stdout.write("pass --write-env to also write apps/web/.env.local\n");

  mkdirSync(APP_ROOT, { recursive: true });
  writeFileSync(anvilLog, `anvil pid ${anvil.pid}\n`);
}

const shutdown = () => {
  anvil.kill("SIGTERM");
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

main().catch((error) => {
  console.error(error);
  anvil.kill("SIGTERM");
  process.exit(1);
});
