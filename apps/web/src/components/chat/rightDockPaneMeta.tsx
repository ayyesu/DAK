import type { ReactNode } from "react";
import { CanvasIcon } from "~/lib/icons";
import type { CanvasSurface } from "~/rightPanelStore";

/** Minimal icon resolver for the copied editor's canvas dock tabs. */
export function resolveCanvasSurfaceIcon(_pane: CanvasSurface): ReactNode {
  return <CanvasIcon aria-hidden="true" className="size-3.5" />;
}
