import type { ComponentProps, ReactNode } from "react";
import { cn } from "~/lib/utils";
import { IconButton } from "~/components/ui/icon-button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";

export const CHAT_SURFACE_CONTROL_ACTIVE_CLASS_NAME =
  "bg-[var(--surface-control-active)] text-[var(--text-primary)]";

export const DOCK_HEADER_ICON_BUTTON_CLASS = "size-7 rounded-[7px] text-[var(--text-tertiary)]";

type BaseButtonProps = Omit<ComponentProps<typeof IconButton>, "children" | "tooltip"> & {
  children?: ReactNode;
};

export function ChatHeaderIconButton({
  className,
  tooltip,
  tooltipSide = "bottom",
  tone: _tone,
  children,
  ...props
}: BaseButtonProps & {
  tooltip?: ReactNode;
  tooltipSide?: ComponentProps<typeof TooltipPopup>["side"];
  /** Source-app chrome tone; DAK buttons expose the same look by default. */
  tone?: string;
}) {
  const button = (
    <IconButton className={cn(DOCK_HEADER_ICON_BUTTON_CLASS, className)} {...props}>
      {children ?? null}
    </IconButton>
  );

  if (tooltip == null) return button;

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipPopup side={tooltipSide}>{tooltip}</TooltipPopup>
    </Tooltip>
  );
}

export function ChatHeaderButton({
  active = false,
  className,
  children,
  tone: _tone,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  active?: boolean;
  children?: ReactNode;
  /** Source-app button tone; DAK's button surface maps to the same look. */
  tone?: string | undefined;
}) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]",
        active && CHAT_SURFACE_CONTROL_ACTIVE_CLASS_NAME,
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

function SurfaceTabButton({
  active = false,
  className,
  children,
  selectionAria,
  tabId,
  tabPanelId,
  tooltip,
  ...props
}: Omit<ComponentProps<"button">, "children"> & {
  active?: boolean;
  children: ReactNode;
  selectionAria?: "tab" | undefined;
  tabId?: string | undefined;
  tabPanelId?: string | undefined;
  tooltip?: ReactNode | undefined;
}) {
  const button = (
    <button
      type="button"
      role={selectionAria === "tab" ? "tab" : undefined}
      id={tabId}
      aria-controls={tabPanelId}
      aria-selected={selectionAria === "tab" ? active : undefined}
      className={cn(
        "inline-flex h-7 min-w-0 items-center gap-1.5 rounded-[7px] px-2 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]",
        active && CHAT_SURFACE_CONTROL_ACTIVE_CLASS_NAME,
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );

  if (tooltip == null) return button;

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipPopup side="bottom">{tooltip}</TooltipPopup>
    </Tooltip>
  );
}

export function SurfaceTabChip({
  icon,
  label,
  trailing,
  ...props
}: Omit<ComponentProps<typeof SurfaceTabButton>, "children"> & {
  icon?: ReactNode | undefined;
  label: ReactNode;
  trailing?: ReactNode | undefined;
}) {
  return (
    <SurfaceTabButton {...props}>
      {icon}
      <span className="min-w-0 truncate">{label}</span>
      {trailing}
    </SurfaceTabButton>
  );
}

export function SurfaceTabStrip({
  activeKey,
  className,
  children,
  ...props
}: ComponentProps<"div"> & {
  activeKey?: string;
}) {
  return (
    <div
      className={cn("flex min-w-0 items-center gap-0.5", className)}
      data-active-key={activeKey}
      {...props}
    >
      {children}
    </div>
  );
}
