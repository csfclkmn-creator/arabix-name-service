"use client";

/**
 * One transaction at a time, with the states a person actually needs to see: waiting for the
 * wallet, sent and waiting for a receipt, confirmed, or failed with a readable reason.
 *
 * The phase is derived from the hash and the receipt rather than tracked in parallel state, so
 * the UI cannot show "confirmed" for a transaction the chain rejected. A receipt only counts as
 * success when its `status` is `"success"`.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useWaitForTransactionReceipt, useWriteContract } from "wagmi";
import type { Hex, TransactionReceipt } from "viem";

import { describeError, type DescribedError } from "./errors";

export type TxPhase = "idle" | "signing" | "pending" | "confirmed" | "failed";

export interface WriteRequest {
  readonly address: `0x${string}`;
  readonly abi: readonly unknown[];
  readonly functionName: string;
  readonly args?: readonly unknown[];
  readonly value?: bigint;
}

export interface WriteFlow {
  readonly phase: TxPhase;
  readonly hash: Hex | null;
  readonly receipt: TransactionReceipt | null;
  readonly error: DescribedError | null;
  readonly send: (request: WriteRequest) => Promise<Hex | null>;
  readonly reset: () => void;
  readonly busy: boolean;
}

export function useWriteFlow(): WriteFlow {
  const queryClient = useQueryClient();
  const [hash, setHash] = useState<Hex | null>(null);
  const [signing, setSigning] = useState(false);
  const [sendError, setSendError] = useState<DescribedError | null>(null);

  const write = useWriteContract();
  const wait = useWaitForTransactionReceipt({
    hash: hash ?? undefined,
    query: { enabled: hash !== null },
  });

  const receipt = wait.data ?? null;

  const receiptError: DescribedError | null =
    receipt !== null && receipt.status !== "success"
      ? { title: "تم رفض المعاملة على الشبكة", detail: `receipt status: ${receipt.status}`, rejected: false }
      : wait.isError
        ? describeError(wait.error)
        : null;

  const phase: TxPhase =
    sendError !== null || receiptError !== null
      ? "failed"
      : hash === null
        ? signing
          ? "signing"
          : "idle"
        : receipt === null
          ? "pending"
          : "confirmed";

  // A confirmed write invalidates the reads that fed it (ownership, records, history).
  useEffect(() => {
    if (phase === "confirmed") void queryClient.invalidateQueries();
  }, [phase, queryClient]);

  const send = useCallback(
    async (request: WriteRequest): Promise<Hex | null> => {
      setSendError(null);
      setHash(null);
      setSigning(true);
      try {
        const txHash = await write.mutateAsync({
          address: request.address,
          abi: request.abi,
          functionName: request.functionName,
          args: request.args ?? [],
          ...(request.value === undefined ? {} : { value: request.value }),
        } as never);
        setHash(txHash);
        return txHash;
      } catch (caught) {
        setSendError(describeError(caught));
        return null;
      } finally {
        setSigning(false);
      }
    },
    [write],
  );

  const reset = useCallback(() => {
    setSendError(null);
    setHash(null);
    setSigning(false);
    write.reset();
  }, [write]);

  return {
    phase,
    hash,
    receipt,
    error: sendError ?? receiptError,
    send,
    reset,
    busy: phase === "signing" || phase === "pending",
  };
}
