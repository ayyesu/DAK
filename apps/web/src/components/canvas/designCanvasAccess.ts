// FILE: designCanvasAccess.ts
// Purpose: DAK grants the design canvas on every server, so access is never gated in the client.
// Layer: Canvas UI support
// Exports: DesignCanvasAccessState, designCanvasAccessFromConfig, useDesignCanvasAccess

import type { ServerConfig } from "@dak/contracts";

/** Kept for callers that still branch on the old three-state shape. */
export type DesignCanvasAccessState = "granted" | "locked" | "pending";

/** A server config no longer decides access; the canvas is always available. */
export function designCanvasAccessFromConfig(
  _config: Pick<ServerConfig, "designCanvas"> | undefined,
): DesignCanvasAccessState {
  return "granted";
}

/** DAK always grants canvas access. */
export function useDesignCanvasAccess(): DesignCanvasAccessState {
  return "granted";
}
