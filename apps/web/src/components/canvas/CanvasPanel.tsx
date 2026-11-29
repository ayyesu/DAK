// @ts-nocheck -- temporary mount while the full editor is ported.
import * as React from "react";

/**
 * Mount point for the design editor. The server-side canvas is live; this
 * component is replaced by the full editor in the next slice of the port.
 */
export function CanvasPanel(props: any) {
  const title = props?.surface?.title ?? "Design";
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 px-6 text-center">
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="text-xs text-muted-foreground">
        Design editing is being ported. The document is available to the agent.
      </span>
    </div>
  );
}
