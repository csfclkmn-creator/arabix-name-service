#!/usr/bin/env node
/**
 * Local development chain: anvil + the real contracts + seeded names.
 *
 * This is the only way this repository produces a working deployment, and it is deliberately
 * local: a throwaway anvil process with anvil's public development accounts, no funded key, no
 * public network. It deploys the contracts from the Foundry build artifacts, wires them the way
 * `contracts/script/Deploy.s.sol` does, mints a local 6-decimal test token that stands in for
 * USDC, registers names on both payment rails, lists one of them on the marketplace, writes
 * resolver records, and prints the addresses as a `.env.local` for the web app.
 *
 * The token is `contracts/test/mocks/MockUSDC.sol`: a local fixture with no value. Real USDC
 * addresses are configuration and are recorded in docs/pricing-and-payments.md.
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
import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  getAddress,
  http,
  keccak256,
  toBytes,
  toHex,
  zeroAddress,
  zeroHash,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const APP_ROOT = join(HERE, "..");
const REPO_ROOT = join(APP_ROOT, "..", "..");
const CONTRACTS_DIR = join(REPO_ROOT, "contracts");
const OUT_DIR = join(CONTRACTS_DIR, "out");

/** anvil account #0. Public development key, never funded on a real network. */
const DEPLOYER_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
/** anvil account #1: the wallet address doctor.arabix points at, and the seller of clinic.arabix. */
const DOCTOR_WALLET_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
/** anvil account #2: second multisig owner and the treasurer role holder. */
const TREASURER_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
/** anvil account #3: third multisig owner. */
const GOVERNOR_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";
/** anvil account #4: holds no role and no multisig share, so the panel must refuse it. */
const OUTSIDER_KEY = "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a";

/**
 * Delay the local timelock enforces before a scheduled administrative change can execute. The
 * production figure is a day or more; an hour keeps the local chain's clock sane while still
 * being long enough that the dashboard shows a genuinely pending proposal.
 */
const GOVERNANCE_DELAY = 3600;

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

/**
 * The RPC port is fixed by default, not random: the app build inlines `NEXT_PUBLIC_RPC_URL`, so a
 * port that changes between the build and the run would leave the page pointed at nothing.
 */
async function ensurePortFree(port) {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", () => reject(new Error(`port ${port} is already in use; pass --port`)));
    server.listen(port, "127.0.0.1", () => {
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
const port = await ensurePortFree(args.port ?? 8545);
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
/** A second signer for the flows that must not come from the deployer (USDC payer, seller). */
const doctorClient = createWalletClient({ account: doctorWallet, transport: http(rpcUrl) });
/** The other two multisig owners. Each keeps its own nonce sequence, never the deployer's. */
const treasurerClient = createWalletClient({
  account: privateKeyToAccount(TREASURER_KEY),
  transport: http(rpcUrl),
});
const governorClient = createWalletClient({
  account: privateKeyToAccount(GOVERNOR_KEY),
  transport: http(rpcUrl),
});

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
  const address = getAddress(receipt.contractAddress);
  process.stdout.write(`deployed ${name} at ${address}\n`);
  return { address, abi };
}

async function sendAs(address, abi, functionName, functionArgs) {
  process.stdout.write(`tx ${functionName} (second signer)\n`);
  // No explicit nonce here: the second signer has its own nonce sequence, and pinning it to the
  // deployer's counter would leave a gap that never mines.
  const hash = await doctorClient.writeContract({
    address,
    abi,
    functionName,
    args: functionArgs,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${functionName} reverted`);
  return receipt;
}

async function send(address, abi, functionName, functionArgs, account = deployer) {
  process.stdout.write(`tx ${functionName}\n`);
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

  // ---------------------------------------------------------------- governance
  // The administrative shape the dashboard reads: a 2-of-3 multisig proposes, an hour-long
  // timelock holds every owner-gated power, and the two delegated roles sit below it. Every
  // protocol contract is owned by the timelock from construction, so no window exists in which
  // a development key is the owner.
  const treasurer = privateKeyToAccount(TREASURER_KEY);
  const governor = privateKeyToAccount(GOVERNOR_KEY);

  const multisig = await deploy("MockMultisig", [
    [doctorWallet.address, treasurer.address, governor.address],
    2,
  ]);
  const timelock = await deploy("TimelockController", [
    BigInt(GOVERNANCE_DELAY),
    [multisig.address],
    [zeroAddress], // anyone may execute once the delay has passed
    zeroAddress, // no admin key: the timelock administers itself through delayed proposals
  ]);
  const roles = await deploy("ArabixRoles", [timelock.address]);

  const owner = timelock.address;

  const nft = await deploy("ArabixNFT", [owner]);
  const registry = await deploy("ArabixRegistry", [nft.address, owner]);
  const oracle = await deploy("ArabixPriceOracle", [
    50_000_000_000_000_000n, // 0.05 ETH / year for 3 characters
    10_000_000_000_000_000n, // 0.01 ETH / year for 4
    2_000_000_000_000_000n, // 0.002 ETH / year for 5+
    owner,
  ]);
  const treasury = await deploy("ArabixTreasury", [owner]);
  const registrar = await deploy("ArabixRegistrar", [registry.address, oracle.address, treasury.address, owner]);
  const resolver = await deploy("ArabixResolver", [registry.address, owner]);

  // ERC-20 rail: a local 6-decimal test token, the USD schedule, the token treasury and the
  // marketplace. Prices are the proposed test tiers: 30 / 15 / 10 / 5 dollars a year.
  const usdc = await deploy("MockUSDC", []);
  const usdOracle = await deploy("ArabixUSDPriceOracle", [
    30_000000n,
    15_000000n,
    10_000000n,
    5_000000n,
    6,
    owner,
  ]);
  const tokenTreasury = await deploy("ArabixTokenTreasury", [owner]);
  const marketplace = await deploy("ArabixMarketplace", [nft.address, registry.address, tokenTreasury.address, owner]);

  // Wiring, exactly as Deploy.s.sol does it, except that every call is an owner-gated call and
  // therefore has to travel through the multisig and the timelock.
  const timelockArtifact = artifact("TimelockController");
  const ops = [];
  const queue = (target, abi, functionName, args) => {
    ops.push({
      target,
      data: encodeFunctionData({ abi, functionName, args }),
      salt: keccak256(toBytes(`op-${ops.length}`)),
    });
  };

  queue(nft.address, nft.abi, "setRegistry", [registry.address]);
  queue(registry.address, registry.abi, "setRegistrar", [registrar.address]);
  queue(registry.address, registry.abi, "setResolverContract", [resolver.address]);
  queue(registry.address, registry.abi, "setRoles", [roles.address]);
  queue(registrar.address, registrar.abi, "setTokenRail", [usdc.address, usdOracle.address, tokenTreasury.address]);
  queue(tokenTreasury.address, tokenTreasury.abi, "setTokenAllowed", [usdc.address, true]);
  queue(tokenTreasury.address, tokenTreasury.abi, "setCollector", [registrar.address, true]);
  queue(tokenTreasury.address, tokenTreasury.abi, "setCollector", [marketplace.address, true]);
  queue(tokenTreasury.address, tokenTreasury.abi, "setRoles", [roles.address]);
  queue(treasury.address, treasury.abi, "setRoles", [roles.address]);
  queue(oracle.address, oracle.abi, "setRoles", [roles.address]);
  queue(usdOracle.address, usdOracle.abi, "setRoles", [roles.address]);
  queue(marketplace.address, marketplace.abi, "setRoles", [roles.address]);
  queue(marketplace.address, marketplace.abi, "setFeeBps", [250]);
  queue(roles.address, roles.abi, "grantOperator", [doctorWallet.address]);
  queue(roles.address, roles.abi, "grantTreasurer", [treasurer.address]);

  const multisigAbi = artifact("MockMultisig").abi;

  /** Propose through the multisig: one owner submits, a second approves, a third executes. */
  async function propose(op) {
    const call = encodeFunctionData({
      abi: timelockArtifact.abi,
      functionName: "schedule",
      args: [op.target, 0n, op.data, zeroHash, op.salt, BigInt(GOVERNANCE_DELAY)],
    });
    // Each step waits for its receipt: the next call reads state the previous one wrote, and an
    // unwritten nonce would leave the multisig's proposal id stale.
    const submitted = await doctorClient.writeContract({
      address: multisig.address,
      abi: multisigAbi,
      functionName: "submit",
      args: [timelock.address, 0n, call],
    });
    await publicClient.waitForTransactionReceipt({ hash: submitted });

    const id =
      (await publicClient.readContract({
        address: multisig.address,
        abi: multisigAbi,
        functionName: "transactionCount",
      })) - 1n;

    const approved = await treasurerClient.writeContract({
      address: multisig.address,
      abi: multisigAbi,
      functionName: "approve",
      args: [id],
    });
    await publicClient.waitForTransactionReceipt({ hash: approved });

    const executed = await governorClient.writeContract({
      address: multisig.address,
      abi: multisigAbi,
      functionName: "execute",
      args: [id],
    });
    await publicClient.waitForTransactionReceipt({ hash: executed });

    return id;
  }

  for (const op of ops) {
    await propose(op);
  }

  // The timelock will not execute anything before its delay has passed; the local chain just has
  // to be old enough. One jump covers the whole batch.
  await publicClient.request({ method: "anvil_increaseTime", params: [GOVERNANCE_DELAY + 1] });
  await publicClient.request({ method: "anvil_mine", params: [1] });

  for (const op of ops) {
    await send(timelock.address, timelockArtifact.abi, "execute", [op.target, 0n, op.data, zeroHash, op.salt]);
  }

  // One proposal stays pending on purpose, so the dashboard has a real scheduled change to show
  // with its execution time rather than a fixture.
  const pendingOp = {
    target: registry.address,
    data: encodeFunctionData({ abi: registry.abi, functionName: "setGracePeriod", args: [14n * 86400n] }),
    salt: keccak256(toBytes("pending-grace-period")),
  };
  await propose(pendingOp);

  // Test balances for the local token. No value, no public network.
  await send(usdc.address, usdc.abi, "mint", [deployer.address, 1_000_000000n]);
  await send(usdc.address, usdc.abi, "mint", [doctorWallet.address, 1_000_000000n]);

  const siteCid = await contentCid(FIXTURE_SITE);

  async function renew(label, years) {
    const price = await publicClient.readContract({
      address: registrar.address,
      abi: registrar.abi,
      functionName: "priceOf",
      args: [label, BigInt(years)],
    });
    const hash = await wallet.writeContract({
      address: registrar.address,
      abi: registrar.abi,
      functionName: "renew",
      args: [label, BigInt(years)],
      value: price,
      account: deployer,
      nonce: nextNonce++,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") throw new Error(`renew(${label}) reverted`);
    return receipt;
  }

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
  await register("medroute", 2);
  await renew("doctor", 1);

  // clinic.arabix is registered by the second wallet on the USDC rail, then listed for sale, so
  // the marketplace page has a real listing to show and a real purchase to make.
  const clinicPrice = await publicClient.readContract({
    address: registrar.address,
    abi: registrar.abi,
    functionName: "tokenPriceOf",
    args: ["clinic", 1n],
  });
  await sendAs(usdc.address, usdc.abi, "approve", [tokenTreasury.address, clinicPrice[1]]);
  await sendAs(registrar.address, registrar.abi, "registerWithToken", [
    "clinic",
    doctorWallet.address,
    resolver.address,
    1n,
    clinicPrice[1],
  ]);

  const nilePrice = await publicClient.readContract({
    address: registrar.address,
    abi: registrar.abi,
    functionName: "tokenPriceOf",
    args: ["nile", 1n],
  });
  await sendAs(usdc.address, usdc.abi, "approve", [tokenTreasury.address, nilePrice[1]]);
  await sendAs(registrar.address, registrar.abi, "registerWithToken", [
    "nile",
    doctorWallet.address,
    resolver.address,
    1n,
    nilePrice[1],
  ]);

  const clinicTokenId = await publicClient.readContract({
    address: registry.address,
    abi: registry.abi,
    functionName: "tokenIdOf",
    args: ["clinic"],
  });
  const clinicExpiry = await publicClient.readContract({
    address: registry.address,
    abi: registry.abi,
    functionName: "record",
    args: [clinicTokenId],
  });
  const listingExpiry = clinicExpiry.expiry < BigInt(Math.floor(Date.now() / 1000) + 30 * 86400)
    ? clinicExpiry.expiry
    : BigInt(Math.floor(Date.now() / 1000) + 30 * 86400);

  await sendAs(nft.address, nft.abi, "approve", [marketplace.address, clinicTokenId]);
  await sendAs(marketplace.address, marketplace.abi, "list", [
    clinicTokenId,
    usdc.address,
    250_000000n,
    listingExpiry,
  ]);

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
    `NEXT_PUBLIC_MARKETPLACE_ADDRESS=${marketplace.address}`,
    `NEXT_PUBLIC_ROLES_ADDRESS=${roles.address}`,
    `NEXT_PUBLIC_TIMELOCK_ADDRESS=${timelock.address}`,
    `NEXT_PUBLIC_MULTISIG_ADDRESS=${multisig.address}`,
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
    usdc: usdc.address,
    usdOracle: usdOracle.address,
    tokenTreasury: tokenTreasury.address,
    marketplace: marketplace.address,
    roles: roles.address,
    timelock: timelock.address,
    multisig: multisig.address,
    governanceDelay: GOVERNANCE_DELAY,
    deployBlock: deployBlock.toString(),
    accounts: {
      deployer: deployer.address,
      doctorWallet: doctorWallet.address,
      treasurer: treasurer.address,
      governor: governor.address,
      outsider: privateKeyToAccount(OUTSIDER_KEY).address,
    },
    roles: { operator: doctorWallet.address, treasurer: treasurer.address },
    siteCid,
    seeded: {
      doctor: { owner: deployer.address, addressRecord: doctorWallet.address, url: "https://medroute.example/doctor", cid: siteCid },
      shop: { owner: deployer.address, url: "https://shop.example/catalogue" },
      clinic: {
        owner: doctorWallet.address,
        paid: clinicPrice[1].toString(),
        token: usdc.address,
        listed: { price: "250000000", expiresAt: listingExpiry.toString(), seller: doctorWallet.address },
      },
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
