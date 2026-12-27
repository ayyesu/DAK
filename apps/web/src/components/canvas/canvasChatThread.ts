import type { ThreadId } from "@dak/contracts";

/**
 * Which chat the canvas panel shows on open. The thread the design was opened
 * from (the dock host, or the preview card's thread carried in the route's
 * `chat` param) always wins: remembering the last chat shown beside this
 * design must never resurrect a different thread over the current one, or
 * the design binds to — and its agent context resolves through — that other
 * thread while the person is looking at this one. A preferred thread that
 * does not exist once threads have hydrated (deleted, or another
 * environment) falls back to the remembered, then the most recently linked
 * chat.
 */
export function resolveCanvasChatThread(input: {
  preferredThreadId: ThreadId | undefined;
  rememberedThreadId: ThreadId | undefined;
  existingThreadIds: ReadonlySet<ThreadId>;
  linkedThreadIds: readonly ThreadId[];
  threadsHydrated: boolean;
}): ThreadId | null {
  const { preferredThreadId, rememberedThreadId, existingThreadIds, linkedThreadIds } = input;
  if (
    preferredThreadId !== undefined &&
    (existingThreadIds.has(preferredThreadId) || !input.threadsHydrated)
  ) {
    return preferredThreadId;
  }
  if (rememberedThreadId !== undefined && existingThreadIds.has(rememberedThreadId)) {
    return rememberedThreadId;
  }
  const latestLinked = linkedThreadIds.find((threadId) => existingThreadIds.has(threadId));
  if (latestLinked !== undefined) {
    return latestLinked;
  }
  return rememberedThreadId ?? null;
}
