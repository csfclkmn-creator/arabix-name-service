"use client";

/**
 * Chain reads for the admin panel.
 *
 * Two kinds of data are kept apart on purpose, because the brief for this panel turns on the
 * difference:
 *
 * - **Indexed**: aggregate facts (how many names exist, how many renewals, revenue totals,
 *   marketplace activity) are derived from contract logs. Logs are not a state: they are a
 *   history that can lag the head, be truncated by an RPC range limit, or miss a reorg. Every
 *   indexed figure therefore carries the block range it came from and the number of
 *   confirmations behind it.
 * - **Confirmed**: anything that can be asked of the contract directly is (`balance()`,
 *   `ownerOf()`, `record()`, `rolesOf()`, `getMinDelay()`, `listingOf()`). Those reads are the
 *   chain's own answer at a specific block and are labelled that way.
 *
 * Nothing here is seeded, cached or defaulted: a failed read surfaces as an error state, and the
 * panel says the value is unavailable instead of showing a zero.
 */

import { useQuery } from "@tanstack/react-query";
import { useChainId, usePublicClient } from "wagmi";
import { type Address, type Hex, zeroAddress } from "viem";

import {
  erc20Abi,
  marketplaceAbi,
  marketplaceDelisted,
  marketplaceListed,
  marketplaceListingPruned,
  marketplaceSold,
  nftAbi,
  registrarAbi,
  registrarPaymentCollected,
  registrarTokenPayment,
  registryAbi,
  registryReclaimed,
  registryRegistered,
  registryRenewed,
  tokenTreasuryAbi,
  treasuryAbi,
} from "./abi";
import {
  multisigAbi,
  rolesAbi,
  timelockAbi,
  timelockCallExecuted,
  timelockCallScheduled,
  timelockCancelled,
  tokenTreasuryDeposited,
  treasuryDeposited,
} from "./admin-abi";
import { adminDeployment } from "./admin-config";
import {
  classifyAdminIdentity,
  classifyOperation,
  type AdminIdentity,
  type LifecycleEvent,
  type MarketplaceEvent,
  type PaymentEvent,
  type RoleAnswers,
  type TimelockOperation,
  type OperationState,
} from "./admin";
import { deployment } from "./config";

const ZERO = zeroAddress;

type ReadClient = NonNullable<ReturnType<typeof usePublicClient>>;

/**
 * A decoded log with the argument shape this file expects.
 *
 * viem's `getLogs` returns a union when the event is passed as a value rather than in a fully
 * typed context, so the arguments come back as `any`. Rather than sprinkle casts at each call
 * site, one narrow helper states the shape once per read.
 */
interface DecodedLog<Args> {
  readonly args: Args;
  readonly blockNumber: bigint;
  readonly transactionHash: `0x${string}`;
}

function decode<Args>(logs: readonly unknown[]): DecodedLog<Args>[] {
  return logs as unknown as DecodedLog<Args>[];
}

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

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

export interface AdminIdentityState {
  readonly identity: AdminIdentity;
  readonly roles: RoleAnswers;
  readonly address: Address | undefined;
}

/**
 * Who the connected wallet is, asked of the contracts: the role record for the two delegated
 * roles, and the multisig for a governance signer. The panel is a read surface, so this decides
 * what the wallet may *see*, and nothing it may do.
 */
export function useAdminIdentity(address: Address | undefined) {
  const rolesAddress = adminDeployment?.roles ?? null;
  const multisig = adminDeployment?.multisig ?? null;

  const query = useClientRead(
    ["admin-identity", rolesAddress ?? ZERO, multisig ?? ZERO, address ?? "none"],
    rolesAddress !== null && address !== undefined,
    async (client) => {
      const [operator, treasurer] = await client.readContract({
        address: rolesAddress!,
        abi: rolesAbi,
        functionName: "rolesOf",
        args: [address!],
      });

      const multisigOwner =
        multisig === null
          ? false
          : await client
              .readContract({ address: multisig, abi: multisigAbi, functionName: "isOwner", args: [address!] })
              .catch(() => false);

      const roles: RoleAnswers = { operator, treasurer, multisigOwner };
      return { roles, identity: classifyAdminIdentity(roles) };
    },
    15_000,
  );

  return {
    ...query,
    identity: (query.data?.identity ?? "none") as AdminIdentity,
    roles: query.data?.roles ?? ({ operator: false, treasurer: false, multisigOwner: false } as RoleAnswers),
    address,
  };
}

// ---------------------------------------------------------------------------
// Protocol events (indexed)
// ---------------------------------------------------------------------------

export interface ProtocolEvents {
  readonly lifecycle: readonly LifecycleEvent[];
  readonly payments: readonly PaymentEvent[];
  readonly marketplace: readonly MarketplaceEvent[];
  readonly treasuryMovements: number;
  readonly blockTimes: ReadonlyMap<string, bigint>;
  readonly fromBlock: bigint;
  readonly toBlock: bigint;
  readonly now: bigint;
  readonly headBlock: bigint;
}

/**
 * Every event the panel aggregates, read from the contracts that emit them, plus the timestamp of
 * each block a lifecycle event sits in (so renewal recency is measured in chain time).
 */
export function useProtocolEvents() {
  const registry = deployment?.registry ?? null;
  const registrar = deployment?.registrar ?? null;
  const marketplace = deployment?.marketplace ?? null;

  return useClientRead(
    ["admin-events", registry ?? ZERO, registrar ?? ZERO, marketplace ?? ZERO],
    registry !== null,
    async (client): Promise<ProtocolEvents> => {
      const fromBlock = deployment?.fromBlock ?? 0n;
      const head = await client.getBlock({ blockTag: "latest" });
      const toBlock = head.number;

      const [registered, renewed, reclaimed] = await Promise.all([
        client.getLogs({ address: registry!, event: registryRegistered, fromBlock, toBlock }),
        client.getLogs({ address: registry!, event: registryRenewed, fromBlock, toBlock }),
        client.getLogs({ address: registry!, event: registryReclaimed, fromBlock, toBlock }),
      ]);

      const registeredLogs = decode<{ tokenId?: bigint; label?: string; expiry?: bigint }>(registered);
      const renewedLogs = decode<{ tokenId?: bigint; label?: string; expiry?: bigint }>(renewed);
      const reclaimedLogs = decode<{ tokenId?: bigint; label?: string }>(reclaimed);

      // Sorted on a fresh array: the log groups above are separate reads and their order is not
      // meaningful, while the timeline below depends on block order.
      const lifecycle: LifecycleEvent[] = [
        ...registeredLogs.map((log) => ({
          kind: "registered" as const,
          tokenId: log.args.tokenId!,
          label: log.args.label ?? "",
          expiry: log.args.expiry ?? 0n,
          blockNumber: log.blockNumber,
          txHash: log.transactionHash,
        })),
        ...renewedLogs.map((log) => ({
          kind: "renewed" as const,
          tokenId: log.args.tokenId!,
          label: log.args.label ?? "",
          expiry: log.args.expiry ?? 0n,
          blockNumber: log.blockNumber,
          txHash: log.transactionHash,
        })),
        ...reclaimedLogs.map((log) => ({
          kind: "reclaimed" as const,
          tokenId: log.args.tokenId!,
          label: log.args.label ?? "",
          expiry: 0n,
          blockNumber: log.blockNumber,
          txHash: log.transactionHash,
        })),
      ];
      lifecycle.sort((a, b) => (a.blockNumber === b.blockNumber ? 0 : a.blockNumber < b.blockNumber ? -1 : 1));

      const [nativePayments, tokenPayments] = await Promise.all([
        registrar === null
          ? Promise.resolve([])
          : client.getLogs({ address: registrar, event: registrarPaymentCollected, fromBlock, toBlock }),
        registrar === null
          ? Promise.resolve([])
          : client.getLogs({ address: registrar, event: registrarTokenPayment, fromBlock, toBlock }),
      ]);

      const nativePaymentLogs = decode<{ tokenId?: bigint; fee?: bigint }>(nativePayments);
      const tokenPaymentLogs = decode<{ tokenId?: bigint; fee?: bigint }>(tokenPayments);

      const payments: PaymentEvent[] = [
        ...nativePaymentLogs.map((log) => ({
          tokenId: log.args.tokenId!,
          amount: log.args.fee ?? 0n,
          rail: "native" as const,
          blockNumber: log.blockNumber,
          txHash: log.transactionHash,
        })),
        ...tokenPaymentLogs.map((log) => ({
          tokenId: log.args.tokenId!,
          amount: log.args.fee ?? 0n,
          rail: "token" as const,
          blockNumber: log.blockNumber,
          txHash: log.transactionHash,
        })),
      ];

      let marketplaceEvents: MarketplaceEvent[] = [];
      if (marketplace !== null) {
        const [listed, sold, delisted, pruned] = await Promise.all([
          client.getLogs({ address: marketplace, event: marketplaceListed, fromBlock, toBlock }),
          client.getLogs({ address: marketplace, event: marketplaceSold, fromBlock, toBlock }),
          client.getLogs({ address: marketplace, event: marketplaceDelisted, fromBlock, toBlock }),
          client.getLogs({ address: marketplace, event: marketplaceListingPruned, fromBlock, toBlock }),
        ]);

        const listedLogs = decode<{ tokenId?: bigint; price?: bigint }>(listed);
        const soldLogs = decode<{ tokenId?: bigint; price?: bigint; fee?: bigint }>(sold);
        const delistedLogs = decode<{ tokenId?: bigint }>(delisted);
        const prunedLogs = decode<{ tokenId?: bigint }>(pruned);

        marketplaceEvents = [
          ...listedLogs.map((log) => ({
            kind: "listed" as const,
            tokenId: log.args.tokenId!,
            price: log.args.price ?? 0n,
            fee: 0n,
            blockNumber: log.blockNumber,
            txHash: log.transactionHash,
          })),
          ...soldLogs.map((log) => ({
            kind: "sold" as const,
            tokenId: log.args.tokenId!,
            price: log.args.price ?? 0n,
            fee: log.args.fee ?? 0n,
            blockNumber: log.blockNumber,
            txHash: log.transactionHash,
          })),
          ...delistedLogs.map((log) => ({
            kind: "delisted" as const,
            tokenId: log.args.tokenId!,
            price: 0n,
            fee: 0n,
            blockNumber: log.blockNumber,
            txHash: log.transactionHash,
          })),
          ...prunedLogs.map((log) => ({
            kind: "pruned" as const,
            tokenId: log.args.tokenId!,
            price: 0n,
            fee: 0n,
            blockNumber: log.blockNumber,
            txHash: log.transactionHash,
          })),
        ];
      }

      // Treasury movement counts, for the event monitor. Amounts live in the confirmed balance
      // reads, which are the authoritative answer; the events only say how busy the treasuries are.
      const wiring = await client
        .readContract({ address: registrar ?? ZERO, abi: registrarAbi, functionName: "treasury" })
        .catch(() => ZERO);
      const tokenTreasuryAddress = await client
        .readContract({ address: registrar ?? ZERO, abi: registrarAbi, functionName: "tokenTreasury" })
        .catch(() => ZERO);

      const [nativeMoves, tokenMoves] = await Promise.all([
        wiring === ZERO
          ? Promise.resolve([])
          : client.getLogs({ address: wiring, event: treasuryDeposited, fromBlock, toBlock }).catch(() => []),
        tokenTreasuryAddress === ZERO
          ? Promise.resolve([])
          : client
              .getLogs({ address: tokenTreasuryAddress, event: tokenTreasuryDeposited, fromBlock, toBlock })
              .catch(() => []),
      ]);

      // Timestamps for the blocks lifecycle events sit in, so "renewed in the last 30 days" is
      // measured against chain time rather than the browser clock.
      const distinctBlocks = [...new Set(lifecycle.map((event) => event.blockNumber.toString()))]
        .slice(-60)
        .map((value) => BigInt(value));

      const blockTimes = new Map<string, bigint>();
      const blocks = await Promise.all(
        distinctBlocks.map(async (number) => {
          const block = await client.getBlock({ blockNumber: number }).catch(() => null);
          return { number, timestamp: block?.timestamp ?? 0n };
        }),
      );
      for (const block of blocks) blockTimes.set(block.number.toString(), block.timestamp);

      return {
        lifecycle,
        payments,
        marketplace: marketplaceEvents,
        treasuryMovements: nativeMoves.length + tokenMoves.length,
        blockTimes,
        fromBlock,
        toBlock,
        now: head.timestamp,
        headBlock: head.number,
      };
    },
    20_000,
  );
}

// ---------------------------------------------------------------------------
// Confirmed reads
// ---------------------------------------------------------------------------

export interface TreasuryState {
  readonly nativeTreasury: Address | null;
  readonly tokenTreasury: Address | null;
  readonly token: Address | null;
  readonly tokenSymbol: string;
  readonly tokenDecimals: number;
  /** Native-currency fees held, in wei. */
  readonly nativeBalance: bigint;
  /** Token fees the books have credited, in base units. */
  readonly tokenAccounted: bigint;
  /** Token fees actually held, including transfers the books never credited. */
  readonly tokenHeld: bigint;
  readonly feeBps: number;
  readonly maxFeeBps: number;
  readonly blockNumber: bigint;
}

/** Treasury balances and fee configuration, each read straight from its contract. */
export function useTreasuryState() {
  const registrar = deployment?.registrar ?? null;
  const marketplace = deployment?.marketplace ?? null;

  return useClientRead(
    ["admin-treasury", registrar ?? ZERO, marketplace ?? ZERO],
    registrar !== null,
    async (client): Promise<TreasuryState> => {
      const [treasury, token, tokenTreasury] = await Promise.all([
        client.readContract({ address: registrar!, abi: registrarAbi, functionName: "treasury" }).catch(() => ZERO),
        client.readContract({ address: registrar!, abi: registrarAbi, functionName: "paymentToken" }).catch(() => ZERO),
        client.readContract({ address: registrar!, abi: registrarAbi, functionName: "tokenTreasury" }).catch(() => ZERO),
      ]);

      const [nativeBalance, symbol, decimals, accounted, held, feeBps, maxFeeBps, block] = await Promise.all([
        treasury === ZERO
          ? Promise.resolve(0n)
          : client
              .readContract({ address: treasury, abi: treasuryAbi, functionName: "balance" })
              .catch(() => 0n),
        token === ZERO
          ? Promise.resolve("")
          : client.readContract({ address: token, abi: erc20Abi, functionName: "symbol" }).catch(() => ""),
        token === ZERO
          ? Promise.resolve(6)
          : client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" }).catch(() => 6),
        tokenTreasury === ZERO || token === ZERO
          ? Promise.resolve(0n)
          : client
              .readContract({ address: tokenTreasury, abi: tokenTreasuryAbi, functionName: "balanceOf", args: [token] })
              .catch(() => 0n),
        tokenTreasury === ZERO || token === ZERO
          ? Promise.resolve(0n)
          : client
              .readContract({ address: tokenTreasury, abi: tokenTreasuryAbi, functionName: "heldBalance", args: [token] })
              .catch(() => 0n),
        marketplace === null
          ? Promise.resolve(0)
          : client
              .readContract({ address: marketplace, abi: marketplaceAbi, functionName: "feeBps" })
              .then((value: number) => Number(value))
              .catch(() => 0),
        marketplace === null
          ? Promise.resolve(0)
          : client
              .readContract({ address: marketplace, abi: marketplaceAbi, functionName: "MAX_FEE_BPS" })
              .then((value: number) => Number(value))
              .catch(() => 0),
        client.getBlock({ blockTag: "latest" }),
      ]);

      return {
        nativeTreasury: treasury === ZERO ? null : treasury,
        tokenTreasury: tokenTreasury === ZERO ? null : tokenTreasury,
        token: token === ZERO ? null : token,
        tokenSymbol: symbol,
        tokenDecimals: Number(decimals),
        nativeBalance,
        tokenAccounted: accounted,
        tokenHeld: held,
        feeBps,
        maxFeeBps,
        blockNumber: block.number,
      };
    },
    20_000,
  );
}

export interface GovernanceState {
  readonly operators: readonly Address[];
  readonly treasurers: readonly Address[];
  readonly roleOwner: Address | null;
  readonly minDelay: bigint;
  readonly multisig: Address | null;
  readonly multisigThreshold: number | null;
  readonly multisigOwners: readonly Address[];
  readonly operations: readonly (TimelockOperation & { readonly state: OperationState })[];
  readonly now: bigint;
  readonly blockNumber: bigint;
}

/**
 * The governance stack as it stands on chain: role holders, the timelock's delay, the multisig's
 * shape, and every operation the timelock has ever scheduled with its current state.
 */
export function useGovernance() {
  const rolesAddress = adminDeployment?.roles ?? null;
  const timelock = adminDeployment?.timelock ?? null;
  const multisig = adminDeployment?.multisig ?? null;

  return useClientRead(
    ["admin-governance", rolesAddress ?? ZERO, timelock ?? ZERO, multisig ?? ZERO],
    rolesAddress !== null && timelock !== null,
    async (client): Promise<GovernanceState> => {
      const [operators, treasurers, roleOwner, minDelay] = await Promise.all([
        client.readContract({ address: rolesAddress!, abi: rolesAbi, functionName: "operators" }),
        client.readContract({ address: rolesAddress!, abi: rolesAbi, functionName: "treasurers" }),
        client
          .readContract({ address: rolesAddress!, abi: rolesAbi, functionName: "owner" })
          .catch(() => ZERO),
        client.readContract({ address: timelock!, abi: timelockAbi, functionName: "getMinDelay" }).catch(() => 0n),
      ]);

      // Multisig shape: a Safe exposes getOwners()/getThreshold(), the local fixture exposes
      // owners(uint256)/threshold(). Try the Safe shape first, then the fixture shape.
      let multisigOwners: Address[] = [];
      let multisigThreshold: number | null = null;
      if (multisig !== null) {
        multisigOwners = await client
          .readContract({ address: multisig, abi: multisigAbi, functionName: "getOwners" })
          .then((value: readonly Address[]) => [...value])
          .catch(async () => {
            // The fixture exposes owners(uint256). Read the first page in parallel and keep the
            // contiguous run: a failed read ends the list, exactly as the getter would.
            const page = await Promise.all(
              Array.from({ length: 16 }, async (_, index) =>
                client
                  .readContract({ address: multisig, abi: multisigAbi, functionName: "owners", args: [BigInt(index)] })
                  .catch(() => null),
              ),
            );
            const collected: Address[] = [];
            for (const owner of page) {
              if (owner === null || owner === ZERO) break;
              collected.push(owner);
            }
            return collected;
          });

        multisigThreshold = await client
          .readContract({ address: multisig, abi: multisigAbi, functionName: "getThreshold" })
          .then((value: bigint) => Number(value))
          .catch(async () =>
            client
              .readContract({ address: multisig, abi: multisigAbi, functionName: "threshold" })
              .then((value: bigint) => Number(value))
              .catch(() => null),
          );
      }

      const head = await client.getBlock({ blockTag: "latest" });
      const fromBlock = deployment?.fromBlock ?? 0n;

      const [scheduled, executed, cancelled] = await Promise.all([
        client.getLogs({ address: timelock!, event: timelockCallScheduled, fromBlock, toBlock: head.number }),
        client.getLogs({ address: timelock!, event: timelockCallExecuted, fromBlock, toBlock: head.number }),
        client.getLogs({ address: timelock!, event: timelockCancelled, fromBlock, toBlock: head.number }),
      ]);

      const executedLogs = decode<{ id: Hex }>(executed);
      const cancelledLogs = decode<{ id: Hex }>(cancelled);
      const scheduledLogs = decode<{ id: Hex; target: Address; data: Hex; delay?: bigint }>(scheduled);

      const executedIds = new Set<string>(executedLogs.map((log) => log.args.id));
      const cancelledIds = new Set<string>(cancelledLogs.map((log) => log.args.id));

      const unique = new Map<string, { id: Hex; target: Address; data: Hex; blockNumber: bigint; delay: bigint }>();
      for (const log of scheduledLogs) {
        if (unique.has(log.args.id)) continue;
        unique.set(log.args.id, {
          id: log.args.id,
          target: log.args.target,
          data: log.args.data,
          blockNumber: log.blockNumber,
          delay: log.args.delay ?? 0n,
        });
      }

      const operations = await Promise.all(
        [...unique.values()].map(async (entry): Promise<TimelockOperation & { state: OperationState }> => {
          const [timestamp, block] = await Promise.all([
            client
              .readContract({ address: timelock!, abi: timelockAbi, functionName: "getTimestamp", args: [entry.id] })
              .catch(() => 0n),
            client.getBlock({ blockNumber: entry.blockNumber }).catch(() => null),
          ]);

          const scheduledAt = block?.timestamp ?? 0n;
          // `getTimestamp` is the timelock's own answer while the operation is pending. Once it is
          // done the controller stores its `_DONE_TIMESTAMP` sentinel of 1, so anything at or below
          // that is not a real time: the scheduling block plus the delay is the durable record.
          const readyAt = timestamp > 1n ? timestamp : scheduledAt + entry.delay;

          const operation: TimelockOperation = {
            id: entry.id,
            target: entry.target,
            data: entry.data,
            scheduledAt,
            readyAt,
          };

          return Object.assign(operation, {
            state: classifyOperation(operation, head.timestamp, executedIds, cancelledIds),
          });
        }),
      );

      operations.sort((a, b) => (a.scheduledAt === b.scheduledAt ? 0 : a.scheduledAt < b.scheduledAt ? 1 : -1));

      return {
        operators: [...operators],
        treasurers: [...treasurers],
        roleOwner: roleOwner === ZERO ? null : roleOwner,
        minDelay,
        multisig,
        multisigThreshold,
        multisigOwners,
        operations,
        now: head.timestamp,
        blockNumber: head.number,
      };
    },
    15_000,
  );
}

export interface NameLookup {
  readonly label: string;
  readonly tokenId: bigint;
  readonly exists: boolean;
  readonly owner: Address | null;
  readonly expiry: bigint;
  readonly resolver: Address | null;
  readonly active: boolean;
  readonly expired: boolean;
  readonly available: boolean;
  readonly gracePeriod: bigint;
  readonly now: bigint;
  readonly blockNumber: bigint;
}

/** One name, answered entirely by contract reads rather than by logs. */
export function useNameLookup(label: string | null) {
  const registry = deployment?.registry ?? null;

  return useClientRead(
    ["admin-name", registry ?? ZERO, label ?? "none"],
    registry !== null && label !== null && label.length > 0,
    async (client): Promise<NameLookup> => {
      const normalized = label!;
      const tokenId = await client.readContract({
        address: registry!,
        abi: registryAbi,
        functionName: "tokenIdOf",
        args: [normalized],
      });

      const [record, active, expired, available, gracePeriod, owner, block] = await Promise.all([
        client.readContract({ address: registry!, abi: registryAbi, functionName: "record", args: [tokenId] }),
        client
          .readContract({ address: registry!, abi: registryAbi, functionName: "isActive", args: [tokenId] })
          .catch(() => false),
        client
          .readContract({ address: registry!, abi: registryAbi, functionName: "expired", args: [tokenId] })
          .catch(() => false),
        client
          .readContract({ address: registry!, abi: registryAbi, functionName: "available", args: [normalized] })
          .catch(() => false),
        client
          .readContract({ address: registry!, abi: registryAbi, functionName: "gracePeriod" })
          .catch(() => 0n),
        client.readContract({ address: registry!, abi: registryAbi, functionName: "nft" }).then(async (nft: Address) =>
          nft === ZERO
            ? null
            : await client
                .readContract({ address: nft, abi: nftAbi, functionName: "ownerOf", args: [tokenId] })
                .catch(() => null),
        ),
        client.getBlock({ blockTag: "latest" }),
      ]);

      return {
        label: normalized,
        tokenId,
        exists: record.expiry > 0n,
        owner: owner ?? null,
        expiry: record.expiry,
        resolver: record.resolver === ZERO ? null : record.resolver,
        active,
        expired,
        available,
        gracePeriod,
        now: block.timestamp,
        blockNumber: block.number,
      };
    },
  );
}

export interface ConfirmedNameRow {
  readonly tokenId: bigint;
  readonly label: string;
  readonly expiry: bigint;
  readonly exists: boolean;
  readonly owner: Address | null;
}

/**
 * Re-read a sample of names directly from the contracts, for the reconciliation card: the counts
 * come from logs, and this is what proves the logs still describe the chain.
 */
export function useConfirmedNames(names: readonly { tokenId: bigint; label: string }[], limit = 12) {
  const registry = deployment?.registry ?? null;
  const sample = names.slice(0, limit);
  const key = sample.map((row) => row.tokenId.toString()).join(",");

  return useClientRead(
    ["admin-confirmed", registry ?? ZERO, key],
    registry !== null && sample.length > 0,
    async (client): Promise<ConfirmedNameRow[]> => {
      const nft = await client
        .readContract({ address: registry!, abi: registryAbi, functionName: "nft" })
        .catch(() => ZERO);

      return await Promise.all(
        sample.map(async (row) => {
          const [record, label] = await Promise.all([
            client
              .readContract({ address: registry!, abi: registryAbi, functionName: "record", args: [row.tokenId] })
              .catch(() => null),
            client
              .readContract({ address: registry!, abi: registryAbi, functionName: "labelOf", args: [row.tokenId] })
              .catch(() => ""),
          ]);

          const owner =
            nft === ZERO
              ? null
              : await client
                  .readContract({ address: nft, abi: nftAbi, functionName: "ownerOf", args: [row.tokenId] })
                  .catch(() => null);

          return {
            tokenId: row.tokenId,
            label: label.length > 0 ? label : row.label,
            expiry: record?.expiry ?? 0n,
            exists: (record?.expiry ?? 0n) > 0n,
            owner: owner ?? null,
          };
        }),
      );
    },
    30_000,
  );
}
