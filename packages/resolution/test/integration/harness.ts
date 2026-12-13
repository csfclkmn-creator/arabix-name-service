/**
 * Integration harness: a real local chain with the real contracts.
 *
 * This starts `anvil`, deploys the six Arabix contracts from the Foundry build artifacts,
 * wires them the way `contracts/script/Deploy.s.sol` does, then registers and seeds
 * `doctor.arabix` (wallet address, IPFS content hash, conventional URL, custom metadata) and
 * `shop.arabix` (URL only). Nothing is deployed to a public network and no funds are involved:
 * the chain is a throwaway process with Anvil's development accounts.
 *
 * The IPFS fixture is imported into an in-memory Helia node, so the content hash on chain
 * points at bytes that really exist and really can be retrieved.
 */

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createServer as createNetServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { createInMemoryIpfs, encodeIpfsContenthash, labelhashOf, type InMemoryIpfs } from "../../src/index.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = join(HERE, "..", "..", "..", "..");
const CONTRACTS_DIR = join(REPO_ROOT, "contracts");
const OUT_DIR = join(CONTRACTS_DIR, "out");

/** Anvil account #0. Public development key, never used for anything real. */
const ANVIL_KEY_0 = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
/** Anvil account #1: the wallet address doctor.arabix points at. */
export const DOCTOR_WALLET = getAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
export const SHOP_URL = "https://shop.example/catalogue";
export const DOCTOR_URL = "https://medroute.example/doctor";
export const DOCTOR_EMAIL = "doctor@medroute.example";
export const DOCTOR_CLINIC_ID = "cairo-01";

const CHAIN_ID = 84532;

export interface Harness {
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly registry: Address;
  readonly resolver: Address;
  readonly nft: Address;
  readonly registrar: Address;
  readonly treasury: Address;
  readonly oracle: Address;
  readonly owner: Address;
  readonly publicClient: PublicClient;
  readonly wallet: WalletClient;
  /** CID of the fixture site directory, imported into the in-memory node. */
  readonly siteCid: string;
  readonly ipfs: InMemoryIpfs;
  /** Base URL of a local HTTP gateway that serves the fixture, as `<base>/<cid>`. */
  readonly gatewayBase: string;
  /** Advances chain time and mines one block, so `block.timestamp` moves. */
  increaseTime(seconds: number): Promise<void>;
  /** Reads a registry record. */
  record(tokenId: bigint): Promise<{ resolver: Address; expiry: bigint }>;
  /** True while the name is live (not expired). */
  isActive(label: string): Promise<boolean>;
  /** True when the registry would accept a new registration for this label. */
  available(label: string): Promise<boolean>;
  /** Sends a transaction to one of the deployed contracts. */
  write(name: string, address: Address, functionName: string, args: readonly unknown[], value?: bigint): Promise<void>;
  /** Quotes the registrar price for a label. */
  price(label: string, years: bigint): Promise<bigint>;
  /** Registers a label to an owner through the real registrar, paying the real price. */
  register(label: string, ownerAddress: Address): Promise<void>;
  stop(): Promise<void>;
}

function binPath(name: string, envVar: string): string {
  const override = process.env[envVar];
  if (override !== undefined && override.length > 0) return override;
  const local = join(homedir(), ".foundry", "bin", name);
  return existsSync(local) ? local : name;
}

function ensureArtifacts(): void {
  const marker = join(OUT_DIR, "ArabixRegistry.sol", "ArabixRegistry.json");
  if (existsSync(marker)) return;
  execFileSync(binPath("forge", "FORGE_BIN"), ["build"], {
    cwd: CONTRACTS_DIR,
    stdio: "inherit",
    env: { ...process.env, PATH: `${join(homedir(), ".foundry", "bin")}:${process.env["PATH"] ?? ""}` },
  });
}

interface Artifact {
  abi: Abi;
  bytecode: { object: Hex };
}

function artifact(name: string): Artifact {
  const path = join(OUT_DIR, `${name}.sol`, `${name}.json`);
  if (!existsSync(path)) {
    throw new Error(`missing Foundry artifact ${path}; run "forge build" in contracts/ first`);
  }
  return JSON.parse(readFileSync(path, "utf8")) as Artifact;
}

async function freePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = createNetServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function waitForRpc(client: PublicClient, logs: string[], timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await client.getChainId();
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`anvil did not become ready in ${timeoutMs}ms: ${logs.join("")}`);
}

export async function startHarness(): Promise<Harness> {
  ensureArtifacts();

  const port = await freePort();
  const rpcUrl = `http://127.0.0.1:${port}`;
  const logs: string[] = [];
  const anvil: ChildProcess = spawn(
    binPath("anvil", "ANVIL_BIN"),
    ["--port", String(port), "--chain-id", String(CHAIN_ID), "--silent"],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  anvil.stdout?.on("data", (chunk) => logs.push(String(chunk)));
  anvil.stderr?.on("data", (chunk) => logs.push(String(chunk)));

  const publicClient = createPublicClient({ transport: http(rpcUrl, { retryCount: 0, timeout: 10_000 }) });
  await waitForRpc(publicClient, logs);

  const account = privateKeyToAccount(ANVIL_KEY_0);
  const wallet = createWalletClient({ account, transport: http(rpcUrl) });
  const owner = getAddress(account.address);

  async function deploy(name: string, args: readonly unknown[]): Promise<Address> {
    const { abi, bytecode } = artifact(name);
    const hash = await wallet.deployContract({
      abi,
      bytecode: bytecode.object,
      args,
      account,
      chain: null,
    } as never);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.contractAddress === null || receipt.contractAddress === undefined) {
      throw new Error(`${name} deployment produced no address`);
    }
    return getAddress(receipt.contractAddress);
  }

  async function write(name: string, address: Address, functionName: string, args: readonly unknown[], value?: bigint) {
    const { abi } = artifact(name);
    const hash = await wallet.writeContract({
      address,
      abi,
      functionName,
      args,
      account,
      chain: null,
      ...(value === undefined ? {} : { value }),
    } as never);
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") {
      throw new Error(`${name}.${functionName} reverted`);
    }
  }

  const nft = await deploy("ArabixNFT", [owner]);
  const registry = await deploy("ArabixRegistry", [nft, owner]);
  const oracle = await deploy("ArabixPriceOracle", [
    50_000_000_000_000_000n, // 0.05 ETH per year for 3 characters
    10_000_000_000_000_000n, // 0.01 ETH per year for 4
    2_000_000_000_000_000n, // 0.002 ETH per year for 5+
    owner,
  ]);
  const treasury = await deploy("ArabixTreasury", [owner]);
  const registrar = await deploy("ArabixRegistrar", [registry, oracle, treasury, owner]);
  const resolver = await deploy("ArabixResolver", [registry, owner]);

  await write("ArabixNFT", nft, "setRegistry", [registry]);
  await write("ArabixRegistry", registry, "setRegistrar", [registrar]);
  await write("ArabixRegistry", registry, "setResolverContract", [resolver]);

  // Import the fixture site as one UnixFS directory. The CID below is computed from the bytes,
  // not chosen by the test.
  const indexHtml = readFileSync(new URL("../fixtures/site/index.html", import.meta.url));
  const aboutHtml = readFileSync(new URL("../fixtures/site/about.html", import.meta.url));
  const ipfs = await createInMemoryIpfs();
  const siteCid = await ipfs.addDirectory([
    { path: "index.html", content: new Uint8Array(indexHtml) },
    { path: "about.html", content: new Uint8Array(aboutHtml) },
  ]);

  async function price(label: string, years: bigint): Promise<bigint> {
    const { abi } = artifact("ArabixPriceOracle");
    return (await publicClient.readContract({
      address: oracle,
      abi,
      functionName: "price",
      args: [label, years],
    } as never)) as bigint;
  }

  async function register(label: string, ownerAddress: Address) {
    const value = await price(label, 1n);
    await write("ArabixRegistrar", registrar, "register", [label, ownerAddress, resolver, 1n], value);
  }

  await register("doctor", owner);
  const doctorHash = labelhashOf("doctor");
  await write("ArabixResolver", resolver, "setAddr", [doctorHash, DOCTOR_WALLET]);
  await write("ArabixResolver", resolver, "setContenthash", [doctorHash, encodeIpfsContenthash(siteCid)]);
  await write("ArabixResolver", resolver, "setText", [doctorHash, "url", DOCTOR_URL]);
  await write("ArabixResolver", resolver, "setText", [doctorHash, "email", DOCTOR_EMAIL]);
  await write("ArabixResolver", resolver, "setMetadata", [doctorHash, "clinic-id", DOCTOR_CLINIC_ID]);

  await register("shop", owner);
  await write("ArabixResolver", resolver, "setText", [labelhashOf("shop"), "url", SHOP_URL]);

  // A local gateway over the same fixture bytes, so the example script can be run exactly as a
  // caller would run it in production, with an HTTP gateway instead of an in-process node.
  const gateway: Server = createServer((request, response) => {
    const url = request.url ?? "";
    const match = /^\/ipfs\/[^/]+(\/[^/]*)?$/.exec(url);
    if (match === null) {
      response.writeHead(404).end("not found");
      return;
    }
    const file = match[1] === undefined || match[1] === "/" || match[1] === "/index.html" ? indexHtml : aboutHtml;
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(file);
  });
  await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const gatewayPort = (gateway.address() as AddressInfo).port;

  async function record(tokenId: bigint): Promise<{ resolver: Address; expiry: bigint }> {
    const { abi } = artifact("ArabixRegistry");
    const result = (await publicClient.readContract({
      address: registry,
      abi,
      functionName: "record",
      args: [tokenId],
    } as never)) as { resolver: Address; expiry: bigint };
    return { resolver: getAddress(result.resolver), expiry: result.expiry };
  }

  return {
    rpcUrl,
    chainId: CHAIN_ID,
    registry,
    resolver,
    nft,
    registrar,
    treasury,
    oracle,
    owner,
    publicClient,
    wallet,
    siteCid,
    ipfs,
    gatewayBase: `http://127.0.0.1:${gatewayPort}/ipfs`,
    async isActive(label: string) {
      const { abi } = artifact("ArabixRegistry");
      return (await publicClient.readContract({
        address: registry,
        abi,
        functionName: "isActive",
        args: [BigInt(labelhashOf(label))],
      } as never)) as boolean;
    },
    async available(label: string) {
      const { abi } = artifact("ArabixRegistry");
      return (await publicClient.readContract({
        address: registry,
        abi,
        functionName: "available",
        args: [label],
      } as never)) as boolean;
    },
    write,
    price,
    register,
    async increaseTime(seconds: number) {
      await publicClient.request({ method: "evm_increaseTime", params: [seconds] } as never);
      await publicClient.request({ method: "evm_mine", params: [] } as never);
    },
    record,
    async stop() {
      await ipfs.stop();
      await new Promise<void>((resolve) => gateway.close(() => resolve()));
      anvil.kill("SIGKILL");
      await new Promise((resolve) => setTimeout(resolve, 50));
    },
  };
}
