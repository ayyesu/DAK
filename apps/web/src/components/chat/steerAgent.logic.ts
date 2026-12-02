import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@dak/client-runtime/state/models";

/**
 * Whether a person can add context to the agent working in a thread, and how it will arrive.
 *
 * The same input serves a thread, a canvas and a goal, because all three are a thread with an
 * agent running in it. `live` means the agent is mid-turn, so the message joins that turn when the
 * provider takes messages live and waits right behind it when it does not (the server decides,
 * from the provider's own capabilities). `queued` means the turn has not started yet, so the
 * message goes in right after it.
 */
export type SteerAgentAvailability =
  | { readonly available: false }
  | { readonly available: true; readonly delivery: "live" | "queued" };

const UNAVAILABLE: SteerAgentAvailability = { available: false };

export function resolveSteerAgentAvailability(
  shell: Pick<EnvironmentThreadShell, "runtime" | "archivedAt"> | null,
): SteerAgentAvailability {
  if (shell === null || shell.archivedAt !== null) return UNAVAILABLE;
  if (!threadRuntimeIsActive(shell.runtime)) return UNAVAILABLE;
  const status = shell.runtime?.status;
  return {
    available: true,
    delivery: status === "running" || status === "waiting" ? "live" : "queued",
  };
}

/** The text to send, or null when there is nothing to send. */
export function normalizeSteerText(text: string): string | null {
  const trimmed = text.trim();
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Enter sends, Shift+Enter is left to the field, and Enter that confirms an IME composition is
 * never a send (keyCode 229 is how some browsers report it after the composition has ended).
 */
export function isSteerSubmitKey(event: {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly nativeEvent?: { readonly isComposing?: boolean; readonly keyCode?: number };
}): boolean {
  if (event.key !== "Enter" || event.shiftKey) return false;
  return event.nativeEvent?.isComposing !== true && event.nativeEvent?.keyCode !== 229;
}
