import type { ScopedThreadRef } from "@dak/contracts";
import { useId, useState } from "react";

import { useTranslation } from "~/i18n";
import { SendIcon } from "~/lib/icons";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { isSteerSubmitKey, normalizeSteerText } from "./steerAgent.logic";
import { useSteerAgent } from "./useSteerAgent";

/**
 * A compact input for adding context to an agent while it works. It shows only while the agent is
 * working, sends without interrupting the turn, and keeps what was typed if the send fails.
 * A thread's composer, a canvas and a goal card all mount this one input.
 */
export function SteerAgentInput({
  threadRef,
  placeholder,
  className,
}: {
  readonly threadRef: ScopedThreadRef | null;
  /** Names what the message is for on this surface ("Add guidance for the goal…"). */
  readonly placeholder: string;
  readonly className?: string;
}) {
  const { t } = useTranslation();
  const { availability, sending, send } = useSteerAgent(threadRef);
  const [value, setValue] = useState("");
  const hintId = useId();
  if (!availability.available) return null;

  const submit = async () => {
    const text = value;
    if (normalizeSteerText(text) === null) return;
    // Cleared once the server has the message, so a failed send loses nothing.
    if (await send(text)) setValue((current) => (current === text ? "" : current));
  };

  return (
    <form
      className={cn("flex w-full items-center gap-1.5", className)}
      data-steer-agent-input=""
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Input
        size="sm"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        aria-describedby={hintId}
        enterKeyHint="send"
        autoComplete="off"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (!isSteerSubmitKey(event)) return;
          event.preventDefault();
          void submit();
        }}
      />
      <span id={hintId} className="sr-only">
        {availability.delivery === "live" ? t("chat:steerAgentLive") : t("chat:steerAgentQueued")}
      </span>
      <Button
        type="submit"
        size="icon-sm"
        aria-label={t("chat:steerAgentSend")}
        disabled={sending || normalizeSteerText(value) === null}
      >
        {sending ? <Spinner className="size-3.5" /> : <SendIcon aria-hidden className="size-3.5" />}
      </Button>
    </form>
  );
}
