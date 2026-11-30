import { create } from "zustand";

import type { ThreadId } from "@dak/contracts";

interface CanvasSidechatState {
  threadByHost: Record<string, ThreadId>;
  setThread: (hostId: string, threadId: ThreadId) => void;
}

/** Remembers the chat shown beside each canvas host without adding a right-panel surface. */
export const useCanvasSidechatStore = create<CanvasSidechatState>((set) => ({
  threadByHost: {},
  setThread: (hostId, threadId) =>
    set((state) => ({ threadByHost: { ...state.threadByHost, [hostId]: threadId } })),
}));
