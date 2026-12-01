import type { ScopedThreadRef } from "@dak/contracts";
import { squashAtomCommandFailure } from "@dak/client-runtime/state/runtime";
import { useCallback, useMemo, useRef, useState } from "react";

import { useTranslation } from "~/i18n";
import { newMessageId } from "~/lib/utils";
import { useThreadShell } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { toastManager } from "../ui/toast";
import { normalizeSteerText, resolveSteerAgentAvailability } from "./steerAgent.logic";

/**
 * Sends a message straight to the agent working in a thread, from any surface, without taking
 * the turn away from it. The message is sent as `context`: it joins the running turn when the
 * provider takes messages live and waits behind it otherwise, and it never interrupts or is
 * refused for a provider that cannot steer.
 */
export function useSteerAgent(threadRef: ScopedThreadRef | null) {
  const { t } = useTranslation();
  const shell = useThreadShell(threadRef);
  const availability = useMemo(() => resolveSteerAgentAvailability(shell), [shell]);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [sending, setSending] = useState(false);
  // State lags a render behind, so a quick second Enter reads this instead.
  const inFlight = useRef(false);

  const send = useCallback(
    /** Resolves true when the server took the message; the caller keeps its text on false. */
    async (raw: string): Promise<boolean> => {
      const text = normalizeSteerText(raw);
      if (text === null || threadRef === null || shell === null || inFlight.current) return false;
      inFlight.current = true;
      setSending(true);
      try {
        const result = await startTurn({
          environmentId: threadRef.environmentId,
          input: {
            threadId: threadRef.threadId,
            message: { messageId: newMessageId(), role: "user", text, attachments: [] },
            runtimeMode: shell.runtimeMode,
            interactionMode: shell.interactionMode,
            dispatchMode: "context",
          },
        });
        if (result._tag === "Failure") {
          const error = squashAtomCommandFailure(result);
          toastManager.add({
            type: "error",
            title: t("chat:steerAgentFailed"),
            description: error instanceof Error ? error.message : undefined,
          });
          return false;
        }
        return true;
      } finally {
        inFlight.current = false;
        setSending(false);
      }
    },
    [shell, startTurn, t, threadRef],
  );

  return { availability, sending, send };
}
