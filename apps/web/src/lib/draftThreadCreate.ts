// FILE: draftThreadCreate.ts
// Purpose: Minimal DAK shim for creating draft threads from copied canvas editor.
// Layer: Web orchestration helper

import type {
  AssistantDeliveryMode,
  ModelSelection,
  ProjectId,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadId,
} from "@dak/contracts";
import { scopeProjectRef, scopeThreadRef } from "@dak/client-runtime/environment";

import { useComposerDraftStore, type DraftThreadEnvMode, DraftId } from "../composerDraftStore";
import { newThreadId } from "./utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";

export interface DraftThreadInput {
  projectId: ProjectId;
  prompt: string;
  sourceComposerThreadId?: ThreadId;
  modelSelection?: ModelSelection | null | undefined;
  runtimeMode: RuntimeMode;
  interactionMode: ProviderInteractionMode;
  envMode: DraftThreadEnvMode;
  workingDirectory?: string | null;
}

function resolvePrimaryEnvironmentId(): any {
  try {
    return appAtomRegistry.get(primaryEnvironmentIdAtom);
  } catch {
    return null;
  }
}

export function createDraftThread(input: DraftThreadInput): ThreadId {
  const threadId = newThreadId();
  const environmentId = resolvePrimaryEnvironmentId();
  const store = useComposerDraftStore.getState() as any;

  try {
    if (environmentId && input.projectId) {
      const projectRef = scopeProjectRef(environmentId, input.projectId);
      const draftId = DraftId.make(String(threadId));
      if (typeof store.setProjectDraftThreadId === "function") {
        store.setProjectDraftThreadId(projectRef, draftId, {
          threadId,
          envMode: input.envMode,
          runtimeMode: input.runtimeMode,
          interactionMode: input.interactionMode,
        });
      }
      const target = scopeThreadRef(environmentId, threadId);
      if (typeof store.setPrompt === "function") store.setPrompt(target, input.prompt ?? "");
      if (typeof store.setModelSelection === "function") {
        store.setModelSelection(target, input.modelSelection, {
          explicit: true,
          replaceOptions: true,
        });
      }
      if (typeof store.setRuntimeMode === "function")
        store.setRuntimeMode(target, input.runtimeMode);
      if (typeof store.setInteractionMode === "function") {
        store.setInteractionMode(target, input.interactionMode);
      }
      return threadId;
    }
  } catch {
    // Fall through to a best-effort local draft.
  }

  try {
    if (typeof store.setPrompt === "function") store.setPrompt(threadId as any, input.prompt ?? "");
    if (typeof store.setModelSelection === "function") {
      store.setModelSelection(threadId as any, input.modelSelection, { explicit: true });
    }
  } catch {
    // Minimal shim: return id even if store wiring fails.
  }

  return threadId;
}

export async function createAndDispatchDraftThread(
  input: DraftThreadInput & {
    newChatDefault?: unknown;
    assistantDeliveryMode?: AssistantDeliveryMode;
    providerOptions?: Record<string, unknown> | undefined;
    providerInstances?: ReadonlyArray<unknown>;
    beforeDispatch?: (threadId: ThreadId) => Promise<void>;
  },
): Promise<{ threadId: ThreadId; result: unknown }> {
  const threadId = createDraftThread(input);
  if (input.beforeDispatch) await input.beforeDispatch(threadId);
  return { threadId, result: { ok: false, reason: "not-implemented" } };
}
