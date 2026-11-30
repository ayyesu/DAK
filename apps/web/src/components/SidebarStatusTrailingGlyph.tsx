import { Clock3 as ClockIcon, Pencil as PencilIcon } from "lucide-react";
import type { ThreadStatusPill } from "./Sidebar.logic";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

export function SidebarUnreadCompletionGlyph({ className }: { className?: string }) {
  return (
    <span
      role="img"
      aria-label="Unread completion"
      className={cn("size-[7px] shrink-0 rounded-full bg-primary", className)}
    />
  );
}

/** Quiet marker for a thread whose composer holds an unsent message. */
export function SidebarDraftGlyph({ className }: { className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="img"
            aria-label="Unsent draft"
            className={cn(
              "inline-flex shrink-0 text-orange-500/85 dark:text-orange-300/85",
              className,
            )}
          />
        }
      >
        <PencilIcon className="size-3" aria-hidden />
      </TooltipTrigger>
      <TooltipPopup side="top">Unsent draft</TooltipPopup>
    </Tooltip>
  );
}

export function SidebarStatusTrailingGlyph({ status }: { status: ThreadStatusPill }) {
  if (status.label === "Completed") {
    return <SidebarUnreadCompletionGlyph />;
  }
  if (status.pulse) {
    return (
      <span
        role="img"
        aria-label={status.label}
        className={cn("inline-flex size-2 shrink-0 animate-pulse rounded-full", status.dotClass)}
      />
    );
  }
  // DAK has no "Reminder" status; a waiting thread gets the quiet clock marker.
  if (status.label === "Waiting") {
    return (
      <span role="img" aria-label={status.label} className="inline-flex shrink-0 text-info">
        <ClockIcon className="size-3" aria-hidden />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={status.label}
      className={cn("inline-flex size-2 shrink-0 rounded-full", status.dotClass)}
    />
  );
}
