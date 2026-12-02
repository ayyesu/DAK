import type { ReactNode } from "react";
import { X as XIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { IconButton } from "../ui/icon-button";
import { DOCK_HEADER_ICON_BUTTON_CLASS } from "./chatHeaderControls";

const CHAT_SURFACE_HEADER_ROW_CLASS_NAME = "flex h-11 shrink-0 items-center border-b border-border";

export function DockPaneHeader(props: {
  title: ReactNode;
  leadingIcon?: ReactNode;
  actions?: ReactNode;
  onClose?: () => void;
  closeLabel?: string;
  variant?: "standalone" | "embedded";
}) {
  return (
    <header
      className={cn(
        "min-w-0 gap-1.5",
        props.variant === "embedded"
          ? "flex h-full w-full items-center"
          : cn(CHAT_SURFACE_HEADER_ROW_CLASS_NAME, "px-4"),
      )}
    >
      {props.leadingIcon ? (
        <span aria-hidden="true" className="flex shrink-0 items-center text-muted-foreground">
          {props.leadingIcon}
        </span>
      ) : null}
      <div className="min-w-0 truncate text-sm font-medium text-foreground">{props.title}</div>
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {props.actions}
        {props.onClose ? (
          <IconButton
            size="icon-xs"
            variant="chrome"
            label={props.closeLabel ?? "Close panel"}
            className={DOCK_HEADER_ICON_BUTTON_CLASS}
            onClick={props.onClose}
          >
            <XIcon className="size-3.5" />
          </IconButton>
        ) : null}
      </div>
    </header>
  );
}
