// FILE: threadUndoToast.ts
// Purpose: Minimal DAK shim for canvas undo toast notifications.
// Layer: Web UI utility

import { toastManager } from "../components/ui/toast";

export const THREAD_UNDO_TOAST_DURATION_MS = 8_000;

export function showUndoToast(id: string, _archiveUndo: unknown) {
  return toastManager.add({
    id,
    timeout: THREAD_UNDO_TOAST_DURATION_MS,
    type: "info",
    title: "Action completed",
    description: "Undo is not available in this DAK shim.",
  } as any);
}
