import type { ReactNode } from "react";

/**
 * Compatibility gate for full-page canvas routes. DAK never locks the canvas, so these
 * wrappers just render their children.
 */
export function CanvasRouteGate({ children }: { children: ReactNode }) {
  return children;
}

export function CanvasDockPaneLocked({ children }: { children: ReactNode }) {
  return children;
}

export function CanvasUnavailableState() {
  return null;
}
