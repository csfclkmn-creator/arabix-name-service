"use client";

/**
 * Two writes that must happen in order.
 *
 * The ERC-20 rail needs an allowance before the payment, and listing a name needs an ERC-721
 * approval before the marketplace can move it. Both are two signatures with a real dependency
 * between them, so the second transaction must not be sent until the first has a receipt.
 *
 * A `null` first request means "the prerequisite is already in place": the second write runs on
 * its own. That keeps one code path for "approve, then pay" and "pay".
 */

import { useCallback, useState } from "react";
import { usePublicClient } from "wagmi";
import type { Hex } from "viem";

import type { DescribedError } from "./errors";
import { useWriteFlow, type WriteFlow, type WriteRequest } from "./write";

export type TwoStepStage = "idle" | "prerequisite" | "action" | "done";

export interface TwoStepFlow {
  readonly prerequisite: WriteFlow;
  readonly action: WriteFlow;
  readonly stage: TwoStepStage;
  readonly busy: boolean;
  readonly error: DescribedError | null;
  readonly run: (prerequisite: WriteRequest | null, action: WriteRequest) => Promise<Hex | null>;
  readonly reset: () => void;
}

export function useTwoStepWrite(): TwoStepFlow {
  const client = usePublicClient();
  const prerequisite = useWriteFlow();
  const action = useWriteFlow();
  const [stage, setStage] = useState<TwoStepStage>("idle");

  const { reset: resetPrerequisite, send: sendPrerequisite } = prerequisite;
  const { reset: resetAction, send: sendAction } = action;

  const run = useCallback(
    async (prerequisiteRequest: WriteRequest | null, actionRequest: WriteRequest) => {
      resetPrerequisite();
      resetAction();

      if (prerequisiteRequest !== null) {
        setStage("prerequisite");
        const hash = await sendPrerequisite(prerequisiteRequest);
        if (hash === null) {
          setStage("idle");
          return null;
        }
        if (client === undefined) {
          setStage("idle");
          return null;
        }
        try {
          const receipt = await client.waitForTransactionReceipt({ hash });
          if (receipt.status !== "success") {
            setStage("idle");
            return null;
          }
        } catch {
          setStage("idle");
          return null;
        }
      }

      setStage("action");
      const actionHash = await sendAction(actionRequest);
      if (actionHash === null) {
        setStage("idle");
        return null;
      }
      setStage("done");
      return actionHash;
    },
    [client, resetAction, resetPrerequisite, sendAction, sendPrerequisite],
  );

  const reset = useCallback(() => {
    resetPrerequisite();
    resetAction();
    setStage("idle");
  }, [resetAction, resetPrerequisite]);

  const busy =
    stage === "prerequisite" || action.phase === "signing" || action.phase === "pending";

  return {
    prerequisite,
    action,
    stage,
    busy,
    error: prerequisite.error ?? action.error,
    run,
    reset,
  };
}
