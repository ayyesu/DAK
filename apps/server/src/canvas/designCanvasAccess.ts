/**
 * Access seam for the design canvas. DAK has no entitlement or billing gate, so
 * every host serves the canvas; these helpers exist so callers have one place to
 * ask and so a future policy can be introduced without touching every handler.
 */
import type { ServerDesignCanvasAccess } from "@dak/contracts";

export function isDesignCanvasEnabled(): boolean {
  return true;
}

export function designCanvasAccess(): ServerDesignCanvasAccess {
  return { access: "granted" };
}

/** DAK never refuses canvas access, so this is intentionally a no-op. */
export function requireDesignCanvas(): void {}

/** DAK access never changes, so there is nothing to subscribe to. */
export function onDesignCanvasAccessChange(
  _listener: (access: ServerDesignCanvasAccess) => void,
): () => void {
  return () => {};
}
