"use client";

/**
 * Chain reads for the app.
 *
 * Every value on screen comes from one of these hooks, and each one reads a contract that is
 * actually deployed: the registry for lifecycle state, the registrar for prices, the NFT for
 * ownership, the resolver for records. There is no seeded data and no local cache standing in
 * for chain state. Composite reads (log scans, multicalls) go through the public client so the
 * exact call shape stays visible.
 */

import { useQuery } from "@tanstack/react-query";
import type { ParsedName } from "@arabix/resolution";
import { useMemo } from "react";
import { useChainId, usePublicClient } from "wagmi";
import {
  type Address,
  type Hex,
  zeroAddress,
  zeroHash,
} from "viem";

import {
  erc20Abi,
  marketplaceAbi,
  marketplaceDelisted,
  marketplaceListed,
  marketplaceListingPruned,
  marketplaceListingUpdated,
  marketplaceSold,
  nftAbi,
  nftTransfer,
  registrarAbi,
  registrarPaymentCollected,
  registrarTokenPayment,
  registryAbi,
  registryReclaimed,
  registryRegistered,
  registryRenewed,
  registryResolverChanged,
  resolverAbi,
  resolverTextChanged,
  TEXT_RECORD_KEYS,
} from "./abi";
import { deployment } from "./config";
import { classifyName, type NameState } from "./state";
import { describeLog, sortActivity, type ActivityItem } from "./activity";

const ZERO = zeroAddress;
const ZERO_HASH = zeroHash;

import type { ParsedInput } from "./names";

export { parseInput, EMPTY_INPUT } from "./names";
export type { ParsedInput } from "./names";

/** A generic enabled-gated read, so no hook fires without an address. */
type ReadClient = NonNullable<ReturnType<typeof usePublicClient>>;

function useClientRead<T>(
  key: readonly unknown[],
  enabled: boolean,
  fn: (client: ReadClient) => Promise<T>,
  refetchInterval?: number,
) {
  const client = usePublicClient();
  const chainId = useChainId();
  return useQuery({
    queryKey: [...key, chainId],
    enabled: enabled && client !== undefined,
    refetchInterval: refetchInterval ?? false,
    queryFn: async () => {
      if (client === undefined) throw new Error("no public client");
      return await fn(client);
    },
  });
}

/** Chain time in seconds. Expiry is compared against `block.timestamp`, never the browser clock. */
export function useChainTime() {
  const client = usePublicClient();
  const chainId = useChainId();
  return useQuery({
    queryKey: ["chain-time", chainId],
    enabled: client !== undefined,
    refetchInterval: 5_000,
    queryFn: async () => {
      if (client === undefined) throw new Error("no public client");
      const block = await client.getBlock({ blockTag: "latest" });
      return { timestamp: block.timestamp, number: block.number };
    },
  });
}

export interface Wiring {
  readonly nft: Address | null;
  readonly registrar: Address | null;
  readonly resolver: Address | null;
  readonly treasury: Address | null;
  readonly oracle: Address | null;
  readonly gracePeriod: bigint;
  readonly minLabelLength: bigint;
}

/**
 * Addresses the registry and registrar point at, read from the contracts. The build only needs
 * the registry and registrar; everything else is discovered, so the UI cannot drift from the
 * deployment it is actually talking to.
 */
export function useWiring() {
  const registry = deployment?.registry;
  const registrar = deployment?.registrar;

  const query = useClientRead(
    ["wiring", registry ?? ZERO, registrar ?? ZERO],
    registry !== undefined && registrar !== undefined,
    async (client) => {
      const read = async <T,>(address: Address, abi: typeof registryAbi | typeof registrarAbi, functionName: string) => {
        try {
          return (await client.readContract({ address, abi, functionName } as never)) as T;
        } catch {
          return null;
        }
      };

      const [nft, registrarOnRegistry, resolver, grace, minLength, treasury, oracle, registryOnRegistrar] =
        await Promise.all([
          read<Address>(registry!, registryAbi, "nft"),
          read<Address>(registry!, registryAbi, "registrar"),
          read<Address>(registry!, registryAbi, "resolverContract"),
          read<bigint>(registry!, registryAbi, "gracePeriod"),
          read<bigint>(registry!, registryAbi, "minLabelLength"),
          read<Address>(registrar!, registrarAbi, "treasury"),
          read<Address>(registrar!, registrarAbi, "priceOracle"),
          read<Address>(registrar!, registrarAbi, "registry"),
        ]);

      return {
        nft: nft === null || nft === ZERO ? null : nft,
        registrar: registrarOnRegistry === null || registrarOnRegistry === ZERO ? null : registrarOnRegistry,
        resolver: resolver === null || resolver === ZERO ? null : resolver,
        treasury: treasury === null || treasury === ZERO ? null : treasury,
        oracle: oracle === null || oracle === ZERO ? null : oracle,
        gracePeriod: grace ?? 0n,
        minLabelLength: minLength ?? 0n,
        registryMatches: registryOnRegistrar !== null && registryOnRegistrar.toLowerCase() === registry!.toLowerCase(),
      } satisfies Wiring & { registryMatches: boolean };
    },
  );

  const wiring: (Wiring & { registryMatches: boolean }) | null = query.data ?? null;
  return { ...query, wiring };
}

export interface NameStatus {
  readonly parsed: ParsedName;
  readonly exists: boolean;
  readonly owner: Address | null;
  readonly expiry: bigint;
  readonly gracePeriod: bigint;
  readonly resolver: Address | null;
  readonly state: NameState;
  readonly active: boolean;
  readonly available: boolean;
  readonly expired: boolean;
  readonly now: bigint;
}

/** Everything the UI needs to describe one name, from registry + NFT reads only. */
export function useNameStatus(input: ParsedInput | null, nft: Address | null) {
  const parsed = input?.parsed ?? null;
  const registry = deployment?.registry;
  const tokenId = parsed?.tokenId ?? null;

  const query = useClientRead(
    ["name-status", registry ?? ZERO, nft ?? ZERO, tokenId?.toString() ?? "none"],
    parsed !== null && registry !== undefined && tokenId !== null,
    async (client) => {
      const [recordRead, ownerRead, activeRead, expiredRead, availableRead, graceRead, labelRead, block] =
        await Promise.all([
          client.readContract({
            address: registry!,
            abi: registryAbi,
            functionName: "record",
            args: [tokenId!],
          }),
          nft === null
            ? Promise.resolve(null)
            : client
                .readContract({ address: nft, abi: nftAbi, functionName: "ownerOf", args: [tokenId!] })
                .catch(() => null),
          client.readContract({
            address: registry!,
            abi: registryAbi,
            functionName: "isActive",
            args: [tokenId!],
          }),
          client.readContract({
            address: registry!,
            abi: registryAbi,
            functionName: "expired",
            args: [tokenId!],
          }),
          client
            .readContract({
              address: registry!,
              abi: registryAbi,
              functionName: "available",
              args: [parsed!.label],
            })
            .catch(() => false),
          client.readContract({ address: registry!, abi: registryAbi, functionName: "gracePeriod" }),
          client
            .readContract({
              address: registry!,
              abi: registryAbi,
              functionName: "labelOf",
              args: [tokenId!],
            })
            .catch(() => ""),
          client.getBlock({ blockTag: "latest" }),
        ]);

      const owner = ownerRead;
      const exists = owner !== null && owner !== ZERO;
      const expiry = recordRead.expiry;
      const gracePeriod = graceRead;
      const now = block.timestamp;
      const state = classifyName({ exists, expiry, gracePeriod, now });

      const status: NameStatus = {
        parsed: parsed!,
        exists,
        owner,
        expiry,
        gracePeriod,
        resolver: recordRead.resolver === ZERO ? null : recordRead.resolver,
        state,
        active: activeRead,
        available: availableRead,
        expired: expiredRead,
        now,
      };
      return { status, label: labelRead };
    },
  );

  return query;
}

/** Registrar quote for a label and term. The price is the chain's answer, not a UI constant. */
export function usePrice(label: string | null, termYears: number) {
  const registrar = deployment?.registrar;
  return useClientRead(
    ["price", registrar ?? ZERO, label ?? "none", termYears],
    label !== null && registrar !== undefined,
    async (client) =>
      await client.readContract({
        address: registrar!,
        abi: registrarAbi,
        functionName: "priceOf",
        args: [label!, BigInt(termYears)],
      }),
  );
}

export interface OwnedDomain {
  readonly label: string;
  readonly name: string;
  readonly tokenId: bigint;
  readonly owner: Address;
  readonly expiry: bigint;
  readonly gracePeriod: bigint;
  readonly resolver: Address | null;
  readonly state: NameState;
  readonly active: boolean;
  readonly now: bigint;
}

/**
 * The connected wallet's names.
 *
 * ERC-721 is not enumerable here, so the candidate set comes from the events the contracts
 * emitted (registrations to this address, reclaims to this address, transfers in and out) and
 * each candidate is then confirmed with `ownerOf`. A name that was transferred away is dropped
 * because the NFT says so, not because a log said so.
 */
export function useMyDomains(address: Address | undefined) {
  const registry = deployment?.registry;
  const nftAddress = useWiring().wiring?.nft ?? null;

  const query = useClientRead(
    ["my-domains", registry ?? ZERO, nftAddress ?? ZERO, address ?? "none"],
    address !== undefined && registry !== undefined && nftAddress !== null,
    async (client) => {
      const fromBlock = deployment?.fromBlock ?? 0n;
      const [registered, reclaimed, received, sent, block] = await Promise.all([
        client.getLogs({
          address: registry!,
          event: registryRegistered,
          args: { owner: address! },
          fromBlock,
          toBlock: "latest",
        }),
        client.getLogs({
          address: registry!,
          event: registryReclaimed,
          args: { newOwner: address! },
          fromBlock,
          toBlock: "latest",
        }),
        client.getLogs({
          address: nftAddress!,
          event: nftTransfer,
          args: { to: address! },
          fromBlock,
          toBlock: "latest",
        }),
        client.getLogs({
          address: nftAddress!,
          event: nftTransfer,
          args: { from: address! },
          fromBlock,
          toBlock: "latest",
        }),
        client.getBlock({ blockTag: "latest" }),
      ]);

      const candidates = new Set<bigint>();
      for (const log of registered) candidates.add(log.args.tokenId);
      for (const log of reclaimed) candidates.add(log.args.tokenId);
      for (const log of received) candidates.add(log.args.tokenId);
      for (const log of sent) candidates.add(log.args.tokenId);

      if (candidates.size === 0) return { domains: [] as OwnedDomain[], now: block.timestamp };

      const ids = [...candidates];
      const gracePeriod = await client
        .readContract({ address: registry!, abi: registryAbi, functionName: "gracePeriod" })
        .catch(() => 0n);
      const now = block.timestamp;

      const rows = await Promise.all(
        ids.map(async (tokenId) => {
          const [owner, record, label, active] = await Promise.all([
            client
              .readContract({ address: nftAddress!, abi: nftAbi, functionName: "ownerOf", args: [tokenId] })
              .catch(() => null),
            client
              .readContract({ address: registry!, abi: registryAbi, functionName: "record", args: [tokenId] })
              .catch(() => null),
            client
              .readContract({ address: registry!, abi: registryAbi, functionName: "labelOf", args: [tokenId] })
              .catch(() => ""),
            client
              .readContract({ address: registry!, abi: registryAbi, functionName: "isActive", args: [tokenId] })
              .catch(() => false),
          ]);
          if (owner === null || record === null) return null;
          if (owner.toLowerCase() !== address!.toLowerCase()) return null;

          const expiry = record.expiry;
          const state = classifyName({ exists: true, expiry, gracePeriod, now });
          const domain: OwnedDomain = {
            label,
            name: `${label}.arabix`,
            tokenId,
            owner,
            expiry,
            gracePeriod,
            resolver: record.resolver === ZERO ? null : record.resolver,
            state,
            active,
            now,
          };
          return domain;
        }),
      );

      const domains = rows.filter((row): row is OwnedDomain => row !== null);
      domains.sort((a, b) => (a.expiry === b.expiry ? a.label.localeCompare(b.label) : a.expiry > b.expiry ? 1 : -1));
      return { domains, now };
    },
  );

  return query;
}

export interface DomainRecords {
  readonly address: Address | null;
  readonly contenthash: Hex | null;
  readonly text: Readonly<Record<string, string>>;
  readonly resolvable: boolean;
}

/** Resolver reads for one name. Returns empty strings for a name that is not active. */
export function useDomainRecords(labelhash: Hex | null, resolver: Address | null) {
  return useClientRead(
    ["records", resolver ?? ZERO, labelhash ?? ZERO_HASH],
    resolver !== null && labelhash !== null,
    async (client) => {
      const [addr, contenthash, resolvable, ...texts] = await Promise.all([
        client.readContract({
          address: resolver!,
          abi: resolverAbi,
          functionName: "addr",
          args: [labelhash!],
        }),
        client.readContract({
          address: resolver!,
          abi: resolverAbi,
          functionName: "contenthash",
          args: [labelhash!],
        }),
        client.readContract({
          address: resolver!,
          abi: resolverAbi,
          functionName: "isResolvable",
          args: [labelhash!],
        }),
        ...TEXT_RECORD_KEYS.map((key) =>
          client.readContract({
            address: resolver!,
            abi: resolverAbi,
            functionName: "text",
            args: [labelhash!, key],
          }),
        ),
      ]);

      const text: Record<string, string> = {};
      TEXT_RECORD_KEYS.forEach((key, index) => {
        const value = texts[index];
        if (typeof value === "string" && value.length > 0) text[key] = value;
      });

      const records: DomainRecords = {
        address: addr === ZERO ? null : addr,
        contenthash: contenthash.length > 2 ? contenthash : null,
        text,
        resolvable,
      };
      return records;
    },
  );
}

/** One custom metadata key. The resolver has no key enumeration, so the key is asked for. */
export function useMetadataRecord(labelhash: Hex | null, resolver: Address | null, key: string) {
  return useClientRead(
    ["metadata", resolver ?? ZERO, labelhash ?? ZERO_HASH, key],
    resolver !== null && labelhash !== null && key.trim().length > 0,
    async (client) =>
      await client.readContract({
        address: resolver!,
        abi: resolverAbi,
        functionName: "metadata",
        args: [labelhash!, key.trim()],
      }),
  );
}

export interface ActivityQuery {
  readonly tokenIds: readonly bigint[];
  readonly address: Address | undefined;
}

/**
 * Events for the given names, read from the four contracts that emit them. Blocks are resolved
 * for timestamps, so the timeline shows when things happened rather than only how many blocks
 * ago.
 */
export function useActivity({ tokenIds, address }: ActivityQuery) {
  const registry = deployment?.registry;
  const registrar = deployment?.registrar;
  const wiring = useWiring().wiring;
  const nftAddress = wiring?.nft ?? null;
  const resolver = wiring?.resolver ?? null;

  const ids = useMemo(() => tokenIds.map((id) => `0x${id.toString(16).padStart(64, "0")}` as Hex), [tokenIds]);

  return useClientRead(
    [
      "activity",
      registry ?? ZERO,
      nftAddress ?? ZERO,
      resolver ?? ZERO,
      tokenIds.map((id) => id.toString()).join(","),
      address ?? "none",
    ],
    registry !== undefined && tokenIds.length > 0,
    async (client) => {
      const fromBlock = deployment?.fromBlock ?? 0n;
      const registryLogs = await Promise.all([
        client.getLogs({
          address: registry!,
          event: registryRegistered,
          args: { tokenId: tokenIds as bigint[] },
          fromBlock,
          toBlock: "latest",
        }),
        client.getLogs({
          address: registry!,
          event: registryRenewed,
          args: { tokenId: tokenIds as bigint[] },
          fromBlock,
          toBlock: "latest",
        }),
        client.getLogs({
          address: registry!,
          event: registryReclaimed,
          args: { tokenId: tokenIds as bigint[] },
          fromBlock,
          toBlock: "latest",
        }),
        client.getLogs({
          address: registry!,
          event: registryResolverChanged,
          args: { tokenId: tokenIds as bigint[] },
          fromBlock,
          toBlock: "latest",
        }),
      ]);

      const marketplace = deployment?.marketplace ?? null;

      const [payments, tokenPayments, transfers, resolverEvents] = await Promise.all([
        registrar === undefined
          ? Promise.resolve([])
          : client.getLogs({
              address: registrar,
              event: registrarPaymentCollected,
              args: { tokenId: tokenIds as bigint[] },
              fromBlock,
              toBlock: "latest",
            }),
        registrar === undefined
          ? Promise.resolve([])
          : client.getLogs({
              address: registrar,
              event: registrarTokenPayment,
              args: { tokenId: tokenIds as bigint[] },
              fromBlock,
              toBlock: "latest",
            }),
        nftAddress === null
          ? Promise.resolve([])
          : client.getLogs({
              address: nftAddress,
              event: nftTransfer,
              args: { tokenId: tokenIds as bigint[] },
              fromBlock,
              toBlock: "latest",
            }),
        resolver === null
          ? Promise.resolve([])
          : client.getLogs({
              address: resolver,
              event: resolverTextChanged,
              args: { labelhash: ids as Hex[] },
              fromBlock,
              toBlock: "latest",
            }),
      ]);

      const marketplaceLogs =
        marketplace === null
          ? []
          : (
              await Promise.all([
                client.getLogs({
                  address: marketplace,
                  event: marketplaceListed,
                  args: { tokenId: tokenIds as bigint[] },
                  fromBlock,
                  toBlock: "latest",
                }),
                client.getLogs({
                  address: marketplace,
                  event: marketplaceListingUpdated,
                  args: { tokenId: tokenIds as bigint[] },
                  fromBlock,
                  toBlock: "latest",
                }),
                client.getLogs({
                  address: marketplace,
                  event: marketplaceDelisted,
                  args: { tokenId: tokenIds as bigint[] },
                  fromBlock,
                  toBlock: "latest",
                }),
                client.getLogs({
                  address: marketplace,
                  event: marketplaceListingPruned,
                  args: { tokenId: tokenIds as bigint[] },
                  fromBlock,
                  toBlock: "latest",
                }),
                client.getLogs({
                  address: marketplace,
                  event: marketplaceSold,
                  args: { tokenId: tokenIds as bigint[] },
                  fromBlock,
                  toBlock: "latest",
                }),
              ])
            ).flat();

      const raw = [
        ...registryLogs.flat(),
        ...payments,
        ...tokenPayments,
        ...transfers,
        ...resolverEvents,
        ...marketplaceLogs,
      ];
      const items: ActivityItem[] = [];
      for (const log of raw) {
        const described = describeLog({
          eventName: log.eventName as string,
          args: (log.args ?? {}) as Record<string, unknown>,
          address: log.address,
          transactionHash: log.transactionHash,
          blockNumber: log.blockNumber,
          logIndex: log.logIndex,
        });
        if (described !== null) items.push(described);
      }

      const blockNumbers = [...new Set(items.map((item) => item.blockNumber))];
      const blocks = await Promise.all(
        blockNumbers.map(async (number) => {
          const block = await client.getBlock({ blockNumber: number });
          return [number, block.timestamp] as const;
        }),
      );
      const timestamps = new Map(blocks);
      const withTimes: ActivityItem[] = [];
      for (const item of items) {
        withTimes.push({ ...item, timestamp: timestamps.get(item.blockNumber) ?? null });
      }

      return sortActivity(withTimes);
    },
  );
}

/** Native balance, used to warn before a write that needs gas. */
export function useNativeBalance(address: Address | undefined) {
  return useClientRead(
    ["balance", address ?? "none"],
    address !== undefined,
    async (client) => await client.getBalance({ address: address! }),
    15_000,
  );
}

/**
 * Whether the connected account may write records for a name right now, asked of the registry
 * (the same question the resolver asks before every write). A stale UI that offers an edit the
 * contract will refuse is worse than a disabled button with a reason.
 */
export function useAuthorization(tokenId: bigint | null, account: Address | undefined) {
  const registry = deployment?.registry;
  return useClientRead(
    ["authorization", registry ?? ZERO, tokenId?.toString() ?? "none", account ?? "none"],
    registry !== undefined && tokenId !== null && account !== undefined,
    async (client) => {
      const [authorized, operator, active] = await Promise.all([
        client.readContract({
          address: registry!,
          abi: registryAbi,
          functionName: "isAuthorizedForName",
          args: [tokenId!, account!],
        }),
        client.readContract({
          address: registry!,
          abi: registryAbi,
          functionName: "isNameOperator",
          args: [tokenId!, account!],
        }),
        client.readContract({
          address: registry!,
          abi: registryAbi,
          functionName: "isActive",
          args: [tokenId!],
        }),
      ]);
      return { authorized, operator, active };
    },
  );
}

/** The canonical resolver the registry is wired to, used when a record has no resolver. */
export function useCanonicalResolver() {
  const wiring = useWiring();
  return wiring.wiring?.resolver ?? null;
}

// ---------------------------------------------------------------------------
// ERC-20 payment rail and marketplace
// ---------------------------------------------------------------------------

/**
 * A decoded log with the fields these hooks read. viem's `getLogs` typing collapses to `any` when
 * the call passes no `args` filter, so the shape is stated here instead of inferred at each call.
 */
interface MarketLog<Args> {
  readonly args: Args;
  readonly blockNumber: bigint;
  readonly logIndex: number;
  readonly transactionHash: Hex;
}

/** The token rail as the registrar is wired: which token, its scale, and where fees land. */
export interface TokenRail {
  readonly token: Address;
  readonly symbol: string;
  readonly decimals: number;
  readonly treasury: Address;
  readonly priceOracle: Address | null;
}

/**
 * Read the ERC-20 rail from the registrar itself. A registrar that was deployed without the rail
 * answers with the zero address, and the UI then shows the native-currency path only.
 */
export function useTokenRail() {
  const registrar = deployment?.registrar;

  return useClientRead(["token-rail", registrar ?? ZERO], registrar !== undefined, async (client) => {
    const read = async <T,>(address: Address, abi: readonly unknown[], functionName: string, args: readonly unknown[] = []) => {
      try {
        return (await client.readContract({ address, abi, functionName, args } as never)) as T;
      } catch {
        return null;
      }
    };

    const token = await read<Address>(registrar!, registrarAbi, "paymentToken");
    const treasury = await read<Address>(registrar!, registrarAbi, "tokenTreasury");
    const oracle = await read<Address>(registrar!, registrarAbi, "tokenPriceOracle");
    if (token === null || treasury === null || token === ZERO || treasury === ZERO) return null;

    const [symbol, decimals] = await Promise.all([
      read<string>(token, erc20Abi, "symbol"),
      read<number>(token, erc20Abi, "decimals"),
    ]);

    const rail: TokenRail = {
      token,
      symbol: symbol ?? "USDC",
      decimals: Number(decimals ?? 6),
      treasury,
      priceOracle: oracle === null || oracle === ZERO ? null : oracle,
    };
    return rail;
  });
}

/** Registrar quote for a label and term on the token rail, in the token's base units. */
export function useTokenPrice(label: string | null, termYears: number) {
  const registrar = deployment?.registrar;
  return useClientRead(
    ["token-price", registrar ?? ZERO, label ?? "none", termYears],
    label !== null && registrar !== undefined,
    async (client) => {
      const [token, amount] = await client.readContract({
        address: registrar!,
        abi: registrarAbi,
        functionName: "tokenPriceOf",
        args: [label!, BigInt(termYears)],
      });
      return { token, amount };
    },
  );
}

export function useTokenBalance(token: Address | null, owner: Address | undefined) {
  return useClientRead(
    ["token-balance", token ?? ZERO, owner ?? "none"],
    token !== null && owner !== undefined,
    async (client) =>
      await client.readContract({ address: token!, abi: erc20Abi, functionName: "balanceOf", args: [owner!] }),
    12_000,
  );
}

export function useTokenAllowance(token: Address | null, owner: Address | undefined, spender: Address | null) {
  return useClientRead(
    ["token-allowance", token ?? ZERO, owner ?? "none", spender ?? "none"],
    token !== null && owner !== undefined && spender !== null,
    async (client) =>
      await client.readContract({
        address: token!,
        abi: erc20Abi,
        functionName: "allowance",
        args: [owner!, spender!],
      }),
    12_000,
  );
}

/** Marketplace fee policy: what new listings would pay, and the ceiling the contract enforces. */
export function useMarketplaceFee() {
  const marketplace = deployment?.marketplace ?? null;
  return useClientRead(
    ["marketplace-fee", marketplace ?? ZERO],
    marketplace !== null,
    async (client) => {
      const [feeBps, maxFeeBps] = await Promise.all([
        client.readContract({ address: marketplace!, abi: marketplaceAbi, functionName: "feeBps" }),
        client.readContract({ address: marketplace!, abi: marketplaceAbi, functionName: "MAX_FEE_BPS" }),
      ]);
      return { feeBps: Number(feeBps), maxFeeBps: Number(maxFeeBps) };
    },
  );
}

export interface ListingRow {
  readonly tokenId: bigint;
  readonly label: string;
  readonly name: string;
  readonly seller: Address;
  readonly token: Address;
  readonly price: bigint;
  readonly expiresAt: bigint;
  readonly listedAt: bigint;
  readonly feeBps: number;
  readonly live: boolean;
  readonly nameExpiry: bigint;
  readonly active: boolean;
  readonly now: bigint;
}

/**
 * Every listing the marketplace has ever emitted, then confirmed against `listingOf`. A token
 * whose listing was deleted (sold, delisted or pruned) simply has no seller on chain, so it drops
 * out: the list on screen is what the contract would accept a purchase for, not a log replay.
 */
export function useListings() {
  const marketplace = deployment?.marketplace ?? null;
  const registry = deployment?.registry;

  return useClientRead(
    ["listings", marketplace ?? ZERO],
    marketplace !== null && registry !== undefined,
    async (client) => {
      const fromBlock = deployment?.fromBlock ?? 0n;
      const listed = (await client.getLogs({
        address: marketplace!,
        event: marketplaceListed,
        fromBlock,
        toBlock: "latest",
      })) as unknown as MarketLog<{ tokenId: bigint }>[];

      const ids = [...new Set(listed.map((log) => log.args.tokenId))];
      if (ids.length === 0) return { rows: [] as ListingRow[], now: (await client.getBlock()).timestamp };

      const block = await client.getBlock();
      const rows = await Promise.all(
        ids.map(async (tokenId) => {
          const listing = await client
            .readContract({ address: marketplace!, abi: marketplaceAbi, functionName: "listingOf", args: [tokenId] })
            .catch(() => null);
          if (listing === null || listing.seller === ZERO) return null;

          const [live, label, record, active] = await Promise.all([
            client
              .readContract({ address: marketplace!, abi: marketplaceAbi, functionName: "isListingLive", args: [tokenId] })
              .catch(() => false),
            client
              .readContract({ address: registry!, abi: registryAbi, functionName: "labelOf", args: [tokenId] })
              .catch(() => ""),
            client
              .readContract({ address: registry!, abi: registryAbi, functionName: "record", args: [tokenId] })
              .catch(() => null),
            client
              .readContract({ address: registry!, abi: registryAbi, functionName: "isActive", args: [tokenId] })
              .catch(() => false),
          ]);

          const row: ListingRow = {
            tokenId,
            label,
            name: label.length === 0 ? `#${tokenId.toString()}` : `${label}.arabix`,
            seller: listing.seller,
            token: listing.token,
            price: listing.price,
            expiresAt: listing.expiresAt,
            listedAt: listing.listedAt,
            feeBps: Number(listing.feeBps),
            live,
            nameExpiry: record?.expiry ?? 0n,
            active,
            now: block.timestamp,
          };
          return row;
        }),
      );

      const confirmed = rows.filter((row): row is ListingRow => row !== null);
      confirmed.sort((a, b) => (a.price === b.price ? 0 : a.price > b.price ? -1 : 1));
      return { rows: confirmed, now: block.timestamp };
    },
    12_000,
  );
}

/** One name's listing, for the domain page. */
export function useListing(tokenId: bigint | null) {
  const marketplace = deployment?.marketplace ?? null;
  return useClientRead(
    ["listing", marketplace ?? ZERO, tokenId?.toString() ?? "none"],
    marketplace !== null && tokenId !== null,
    async (client) => {
      const [listing, live, quote] = await Promise.all([
        client.readContract({ address: marketplace!, abi: marketplaceAbi, functionName: "listingOf", args: [tokenId!] }),
        client.readContract({ address: marketplace!, abi: marketplaceAbi, functionName: "isListingLive", args: [tokenId!] }),
        client.readContract({ address: marketplace!, abi: marketplaceAbi, functionName: "quoteSale", args: [tokenId!] }),
      ]);
      const [price, fee, sellerProceeds, feeBps] = quote;
      return {
        listed: listing.seller !== ZERO,
        seller: listing.seller,
        token: listing.token,
        price: listing.price,
        expiresAt: listing.expiresAt,
        live,
        quote: { price, fee, sellerProceeds, feeBps: Number(feeBps) },
      };
    },
    10_000,
  );
}

export interface SaleRow {
  readonly tokenId: bigint;
  readonly label: string;
  readonly name: string;
  readonly seller: Address;
  readonly buyer: Address;
  readonly price: bigint;
  readonly fee: bigint;
  readonly sellerProceeds: bigint;
  readonly blockNumber: bigint;
  readonly timestamp: bigint | null;
}

/** Recent sales, read from `Sold` events. The marketplace keeps no sale history of its own. */
export function useRecentSales(limit = 5) {
  const marketplace = deployment?.marketplace ?? null;
  const registry = deployment?.registry;

  return useClientRead(
    ["recent-sales", marketplace ?? ZERO, limit],
    marketplace !== null && registry !== undefined,
    async (client) => {
      const fromBlock = deployment?.fromBlock ?? 0n;
      const logs = (await client.getLogs({
        address: marketplace!,
        event: marketplaceSold,
        fromBlock,
        toBlock: "latest",
      })) as unknown as MarketLog<{
        tokenId: bigint;
        seller: Address;
        buyer: Address;
        price: bigint;
        fee: bigint;
        sellerProceeds: bigint;
      }>[];
      // A slice is already a copy, so reversing it in place is safe.
      // oxlint-disable-next-line unicorn/no-array-reverse
      const recent = logs.slice(-limit).reverse();

      const rows = await Promise.all(
        recent.map(async (log) => {
          const label = await client
            .readContract({ address: registry!, abi: registryAbi, functionName: "labelOf", args: [log.args.tokenId] })
            .catch(() => "");
          const block = await client.getBlock({ blockNumber: log.blockNumber }).catch(() => null);
          const row: SaleRow = {
            tokenId: log.args.tokenId,
            label,
            name: label.length === 0 ? `#${log.args.tokenId.toString()}` : `${label}.arabix`,
            seller: log.args.seller,
            buyer: log.args.buyer,
            price: log.args.price,
            fee: log.args.fee,
            sellerProceeds: log.args.sellerProceeds,
            blockNumber: log.blockNumber,
            timestamp: block?.timestamp ?? null,
          };
          return row;
        }),
      );

      return rows;
    },
    12_000,
  );
}

/** Listing events for one name or for the whole marketplace, newest first. */
export interface ListingEventRow {
  readonly id: string;
  readonly kind: "listed" | "updated" | "delisted" | "sold" | "pruned";
  readonly tokenId: bigint;
  readonly label: string;
  readonly name: string;
  readonly price: bigint | null;
  readonly expiresAt: bigint | null;
  readonly reason: number | null;
  readonly blockNumber: bigint;
  readonly timestamp: bigint | null;
  readonly txHash: Hex;
}

export function useListingHistory(tokenId: bigint | null = null, limit = 20) {
  const marketplace = deployment?.marketplace ?? null;
  const registry = deployment?.registry;

  return useClientRead(
    ["listing-history", marketplace ?? ZERO, tokenId?.toString() ?? "all", limit],
    marketplace !== null && registry !== undefined,
    async (client) => {
      const fromBlock = deployment?.fromBlock ?? 0n;
      type ListingLog = MarketLog<{ tokenId: bigint; price?: bigint; expiresAt?: bigint; reason?: number }>;

      const [listed, updated, delisted, pruned, sold] = (await Promise.all([
        client.getLogs({ address: marketplace!, event: marketplaceListed, fromBlock, toBlock: "latest" }),
        client.getLogs({ address: marketplace!, event: marketplaceListingUpdated, fromBlock, toBlock: "latest" }),
        client.getLogs({ address: marketplace!, event: marketplaceDelisted, fromBlock, toBlock: "latest" }),
        client.getLogs({ address: marketplace!, event: marketplaceListingPruned, fromBlock, toBlock: "latest" }),
        client.getLogs({ address: marketplace!, event: marketplaceSold, fromBlock, toBlock: "latest" }),
      ])) as unknown as [ListingLog[], ListingLog[], ListingLog[], ListingLog[], ListingLog[]];

      const raw = [
        ...listed.map((log) => ({ log, kind: "listed" as const })),
        ...updated.map((log) => ({ log, kind: "updated" as const })),
        ...delisted.map((log) => ({ log, kind: "delisted" as const })),
        ...pruned.map((log) => ({ log, kind: "pruned" as const })),
        ...sold.map((log) => ({ log, kind: "sold" as const })),
        // oxlint-disable-next-line unicorn/no-array-sort
      ].sort((a, b) =>
        a.log.blockNumber === b.log.blockNumber ? b.log.logIndex - a.log.logIndex : Number(b.log.blockNumber - a.log.blockNumber),
      );

      const slice = raw.slice(0, limit);
      const blocks = new Map<bigint, bigint>();
      await Promise.all(
        [...new Set(slice.map((item) => item.log.blockNumber))].map(async (number) => {
          const block = await client.getBlock({ blockNumber: number }).catch(() => null);
          if (block !== null) blocks.set(number, block.timestamp);
        }),
      );

      const labels = new Map<bigint, string>();
      await Promise.all(
        [...new Set(slice.map((item) => item.log.args.tokenId))].map(async (id) => {
          const label = await client
            .readContract({ address: registry!, abi: registryAbi, functionName: "labelOf", args: [id] })
            .catch(() => "");
          labels.set(id, label);
        }),
      );

      const rows: ListingEventRow[] = slice.map((item) => {
        const label = labels.get(item.log.args.tokenId) ?? "";
        const args = item.log.args;
        return {
          id: `${item.log.transactionHash}-${item.log.logIndex}`,
          kind: item.kind,
          tokenId: item.log.args.tokenId,
          label,
          name: label.length === 0 ? `#${item.log.args.tokenId.toString()}` : `${label}.arabix`,
          price: typeof args.price === "bigint" ? args.price : null,
          expiresAt: typeof args.expiresAt === "bigint" ? args.expiresAt : null,
          reason: typeof args.reason === "number" ? args.reason : null,
          blockNumber: item.log.blockNumber,
          timestamp: blocks.get(item.log.blockNumber) ?? null,
          txHash: item.log.transactionHash,
        };
      });

      return rows;
    },
    12_000,
  );
}

export { registrarTokenPayment };
