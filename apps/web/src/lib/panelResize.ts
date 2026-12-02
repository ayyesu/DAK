// FILE: panelResize.ts
// Purpose: Minimal DAK shim for canvas panel resize overlay helpers.
// Layer: Web utility

export function createPanelResizeOverlay(cursor = "col-resize"): HTMLDivElement {
  const overlay = document.createElement("div");
  overlay.setAttribute("data-panel-resize-overlay", "true");
  overlay.style.position = "fixed";
  overlay.style.inset = "0";
  overlay.style.zIndex = "2147483647";
  overlay.style.cursor = cursor;
  overlay.style.background = "transparent";
  document.body.append(overlay);
  return overlay;
}

export function removePanelResizeOverlay(overlay: HTMLDivElement): void {
  overlay.remove();
}

export function attachPanelPointerOverlaySession(
  overlay: HTMLElement,
  handlers: {
    onMove: (event: PointerEvent) => void;
    onRelease: () => void;
    onAbort: () => void;
  },
): () => void {
  const onMove = (event: PointerEvent) => {
    if (event.buttons === 0) {
      handlers.onAbort();
      return;
    }
    handlers.onMove(event);
  };
  const onRelease = () => handlers.onRelease();
  const onAbort = () => handlers.onAbort();
  overlay.addEventListener("pointermove", onMove);
  overlay.addEventListener("pointerup", onRelease);
  overlay.addEventListener("pointercancel", onAbort);
  window.addEventListener("blur", onAbort);
  document.addEventListener("mouseleave", onAbort);
  return () => {
    overlay.removeEventListener("pointermove", onMove);
    overlay.removeEventListener("pointerup", onRelease);
    overlay.removeEventListener("pointercancel", onAbort);
    window.removeEventListener("blur", onAbort);
    document.removeEventListener("mouseleave", onAbort);
  };
}

export function canComposerHandlePanelWidth(_input: {
  nextWidth: number;
  paneScopeId?: string;
  applyWidth: (width: number) => void;
  resetWidth: () => void;
}): boolean {
  return true;
}
