/**
 * A fake JSON-RPC transport that answers `eth_call` from a mutable state object.
 *
 * This is not a mock of the SDK: the SDK still builds calldata, sends it, and decodes the
 * returned ABI-encoded values through viem. Only the chain behind the RPC is simulated, which
 * is what lets the unit tests cover states a local chain cannot reach quickly (a name that
 * expires between the record reads, a transport that fails twice and then succeeds).
 */

import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  getAddress,
  toHex,
  type Abi,
  type Address,
  type Hex,
  type Transport,
} from "viem";

import { NFT_ABI, REGISTRY_ABI, RESOLVER_ABI } from "../../src/abi.js";

export const FAKE_REGISTRY: Address = getAddress("0x00000000000000000000000000000000000000a1");
export const FAKE_RESOLVER: Address = getAddress("0x00000000000000000000000000000000000000a2");
export const FAKE_NFT: Address = getAddress("0x00000000000000000000000000000000000000a3");

export const FAKE_OWNER: Address = getAddress("0x1111111111111111111111111111111111111111");
export const FAKE_TARGET: Address = getAddress("0x2222222222222222222222222222222222222222");
export const ZERO = "0x0000000000000000000000000000000000000000" as Address;

export interface Fault {
  readonly error: Error;
  /** How many calls to fail before answering normally. */
  readonly times: number;
}

export interface FakeState {
  exists: boolean;
  owner: Address;
  resolverPointer: Address;
  expiry: bigint;
  gracePeriod: bigint;
  /** Answers for `isActive` in order; the last one repeats. */
  activeAnswers: boolean[];
  addressRecord: Address;
  contenthashRecord: Hex;
  text: Record<string, string>;
  metadata: Record<string, string>;
  faults: Map<string, Fault>;
  calls: string[];
}

export interface FakeChain {
  readonly state: FakeState;
  readonly client: ReturnType<typeof createPublicClient>;
  /** The transport factory, so a test can hand the same fake chain to the SDK. */
  readonly transport: Transport;
}

export function createFakeChain(overrides: Partial<FakeState> = {}): FakeChain {
  const nowSeconds = BigInt(Math.floor(Date.now() / 1000));

  const state: FakeState = {
    exists: true,
    owner: FAKE_OWNER,
    resolverPointer: FAKE_RESOLVER,
    expiry: nowSeconds + 30n * 24n * 60n * 60n,
    gracePeriod: 30n * 24n * 60n * 60n,
    activeAnswers: [true],
    addressRecord: FAKE_TARGET,
    contenthashRecord: "0x",
    text: {},
    metadata: {},
    faults: new Map(),
    calls: [],
    ...overrides,
  };

  const transport = custom({
    async request({ method, params }: { method: string; params?: unknown }) {
      if (method === "eth_chainId") {
        return "0x14a34"; // 84532
      }
      if (method === "eth_getBlockByNumber") {
        return { timestamp: toHex(BigInt(Math.floor(Date.now() / 1000))) };
      }
      if (method !== "eth_call") {
        throw new Error(`fake transport does not implement ${method}`);
      }

      const [call] = (params ?? []) as [{ to?: Address; data?: Hex }];
      const to = (call.to ?? "").toLowerCase();
      const abi: Abi =
        to === FAKE_REGISTRY.toLowerCase()
          ? REGISTRY_ABI
          : to === FAKE_RESOLVER.toLowerCase()
            ? RESOLVER_ABI
            : NFT_ABI;

      if (call.data === undefined) {
        throw new Error("eth_call without data");
      }

      const { functionName, args } = decodeFunctionData({ abi, data: call.data });
      state.calls.push(functionName);

      const fault = state.faults.get(functionName);
      if (fault !== undefined && fault.times > 0) {
        state.faults.set(functionName, { error: fault.error, times: fault.times - 1 });
        throw fault.error;
      }

      return encode(abi, functionName, answer(state, functionName, args ?? []));
    },
  });

  return { state, client: createPublicClient({ transport }), transport };
}

function answer(state: FakeState, functionName: string, args: readonly unknown[]): unknown {
  switch (functionName) {
    case "nft":
      return FAKE_NFT;
    case "exists":
      return state.exists;
    case "record":
      return { resolver: state.resolverPointer, expiry: state.expiry };
    case "gracePeriod":
      return state.gracePeriod;
    case "minLabelLength":
      return 3n;
    case "isActive": {
      if (state.activeAnswers.length > 1) {
        const next = state.activeAnswers.shift();
        return next ?? false;
      }
      return state.activeAnswers[0] ?? false;
    }
    case "ownerOf":
      return state.owner;
    case "addr":
      return state.addressRecord;
    case "contenthash":
      return state.contenthashRecord;
    case "text": {
      const key = args[1];
      return typeof key === "string" ? (state.text[key] ?? "") : "";
    }
    case "metadata": {
      const key = args[1];
      return typeof key === "string" ? (state.metadata[key] ?? "") : "";
    }
    default:
      throw new Error(`fake transport has no answer for ${functionName}`);
  }
}

function encode(abi: Abi, functionName: string, result: unknown): Hex {
  return encodeFunctionResult({
    abi,
    functionName,
    result,
  } as unknown as Parameters<typeof encodeFunctionResult>[0]) as Hex;
}
