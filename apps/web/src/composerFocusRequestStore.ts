// FILE: composerFocusRequestStore.ts
// Purpose: Minimal DAK shim for canvas editor composer focus requests.
// Layer: Web UI state store

import { scopedThreadKey } from "@dak/client-runtime/environment";
import type { ScopedThreadRef, ThreadId } from "@dak/contracts";
import { create } from "zustand";

type FocusTarget = ThreadId | ScopedThreadRef;
const keyOf = (target: FocusTarget) =>
  typeof target === "string" ? target : scopedThreadKey(target);

interface ComposerFocusRequestState {
  requestsByThreadId: Record<string, number>;
  requestFocus: (target: FocusTarget) => void;
}

export const useComposerFocusRequestStore = create<ComposerFocusRequestState>((set) => ({
  requestsByThreadId: {},
  requestFocus: (target) => {
    const key = keyOf(target);
    set((state) => ({
      requestsByThreadId: {
        ...state.requestsByThreadId,
        [key]: (state.requestsByThreadId[key] ?? 0) + 1,
      },
    }));
  },
}));

export function requestComposerFocus(target: FocusTarget): void {
  useComposerFocusRequestStore.getState().requestFocus(target);
}
