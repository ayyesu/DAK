import type { ReactNode } from "react";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "~/workspaceTitlebar";

export function RouteSurface({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      {children}
    </div>
  );
}

/**
 * The classes that make a route's top bar sit correctly on the desktop title bar, which it is
 * (the window has no other bar). Kept apart so the contract is one line to read and to test:
 *
 * - the shared bar height, so it shares a centre line with the native buttons, the sidebar header
 *   and the island (a fixed height drifts from them);
 * - a drag region in the desktop app, which only moves the window where CSS opts in;
 * - the native-controls inset, so nothing sits under minimise, maximise or close;
 * - the collapsed-sidebar inset, so nothing sits under the sidebar toggle at the left.
 */
export function routeSurfaceHeaderClassName({
  electron,
  divider,
  windowControlsGutter,
  className,
}: {
  electron: boolean;
  divider: boolean;
  windowControlsGutter: boolean;
  className?: string | undefined;
}): string {
  return cn(
    "h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 px-3 sm:px-4",
    electron && "drag-region",
    // The native window controls (minimise, maximise, close) draw over the bar's right
    // edge in the desktop app, so keep the buttons clear of them.
    windowControlsGutter && "wco:pr-(--workspace-native-controls-inset)",
    COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
    divider && "border-b border-border",
    className,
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
      data-workspace-page-header
      className={routeSurfaceHeaderClassName({
        electron: isElectron,
        divider,
        windowControlsGutter,
        className,
      })}
    >
      <div className={cn("flex h-full min-w-0 items-center gap-2 sm:gap-3", rowClassName)}>
        {children}
      </div>
    </header>
  );
}
