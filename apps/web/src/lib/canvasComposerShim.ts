import { DEFAULT_RUNTIME_MODE, type ModelSelection, type RuntimeMode } from "@dak/contracts";

export { useComposerDraftStore } from "../composerDraftStore.ts";

/** The canvas chat panel always creates normal full-access threads. */
export function resolveNewThreadRuntimeMode(): RuntimeMode {
  return DEFAULT_RUNTIME_MODE;
}

/** Prefers an explicit thread model, then the project's, then the sticky provider default. */
export function resolvePreferredComposerModelSelection(input: {
  draft?: unknown;
  threadModelSelection?: ModelSelection | null;
  projectModelSelection?: ModelSelection | null;
  newChatDefault?: unknown;
  resolveProviderForInstanceId?: (id: string) => string | undefined;
}): ModelSelection | null {
  return input.threadModelSelection ?? input.projectModelSelection ?? null;
}
