import type { ScopedThreadRef, ThreadId } from "@dak/contracts";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";

/**
 * Builds the environment-scoped thread reference the right-panel store needs from a
 * canvas-side thread id. Returns null before an environment is selected.
 */
export function canvasThreadRef(threadId: ThreadId | string): ScopedThreadRef | null {
  const environmentId = appAtomRegistry.get(primaryEnvironmentIdAtom);
  if (!environmentId) return null;
  return { environmentId, threadId: threadId as ThreadId };
}
