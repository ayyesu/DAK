/**
 * DAK serves the Synara design canvas on every host. Synara's Pro entitlement
 * gate is intentionally absent here: DAK has no billing gate, so the canvas is
 * always available and these helpers remain as the single access seam for
 * callers ported from Synara.
 */
import {
  DESIGN_CANVAS_PRO_REQUIRED_CODE,
  DESIGN_CANVAS_PRO_REQUIRED_MESSAGE,
  type ServerDesignCanvasAccess,
  CanvasRpcError,
} from "@dak/contracts";

export const DESIGN_CANVAS_OPT_IN_ENV = "SYNARA_DESIGN_CANVAS";

/** Kept for API compatibility with Synara callers; DAK never gates on it. */
export function designCanvasOptIn(_env: NodeJS.ProcessEnv = process.env): boolean {
  return true;
}

export function isDesignCanvasEnabled(): boolean {
  return true;
}

export function designCanvasAccess(): ServerDesignCanvasAccess {
  return { access: "granted" };
}

export function designCanvasProRequiredError(): CanvasRpcError {
  return new CanvasRpcError({
    message: DESIGN_CANVAS_PRO_REQUIRED_MESSAGE,
    code: DESIGN_CANVAS_PRO_REQUIRED_CODE,
  });
}

/** DAK never refuses canvas access, so this is intentionally a no-op. */
export function requireDesignCanvas(): void {}

/** DAK access never changes, so there is nothing to subscribe to. */
export function onDesignCanvasAccessChange(
  _listener: (access: ServerDesignCanvasAccess) => void,
): () => void {
  return () => {};
}
