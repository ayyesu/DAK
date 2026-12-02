import type { ReactNode } from "react";
import { cn } from "~/lib/utils";

export function RouteSurface({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      {children}
    </div>
  );
}

/** Shared route top bar; DAK's sidebar already owns navigation controls. */
export function RouteSurfaceHeader({
  divider = true,
  windowControlsGutter = true,
  className,
  rowClassName,
  children,
}: {
  divider?: boolean;
  windowControlsGutter?: boolean;
  className?: string;
  rowClassName?: string;
  children?: ReactNode;
}) {
  return (
    <header
      className={cn(
        "shrink-0 px-3 sm:px-4",
        // The native window controls (minimise, maximise, close) draw over the bar's right
        // edge in the desktop app, so keep the buttons clear of them.
        windowControlsGutter && "wco:pr-(--workspace-native-controls-inset)",
        divider && "border-b border-border",
        className,
      )}
    >
      <div className={cn("flex h-12 min-w-0 items-center gap-2 sm:gap-3", rowClassName)}>
        {children}
      </div>
    </header>
  );
}
