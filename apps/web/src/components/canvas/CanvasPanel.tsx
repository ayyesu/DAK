import type { ScopedThreadRef } from "@dak/contracts";

import { setCanvasNativeApiEnvironment } from "~/nativeApi";
import type { CanvasSurface } from "~/rightPanelStore";

import CanvasDockPane from "./CanvasDockPane";

export interface CanvasPanelProps {
  mode: "embedded" | "full";
  threadRef: ScopedThreadRef;
  surface: CanvasSurface;
  visible: boolean;
}

/**
 * Mounts the design editor in the thread's right panel. `mode` and `visible` are accepted
 * so the panel can grow into a full-page surface without changing its callers.
 */
export function CanvasPanel({ threadRef, surface, visible }: CanvasPanelProps) {
  if (!visible) return null;
  setCanvasNativeApiEnvironment(threadRef.environmentId);
  return (
    <CanvasDockPane hostThreadId={threadRef.threadId} workId={surface.documentId} pageId={null} />
  );
}
