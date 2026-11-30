"use client";

import { useRef, type ComponentProps, type DragEvent, type ReactNode } from "react";

import { cn } from "~/lib/utils";

import { DisclosureChevron } from "./DisclosureChevron";
import { Input } from "./input";

const TREE_ROW_BASE_INDENT_PX = 4;
const TREE_ROW_DEPTH_INDENT_PX = 14;
const TREE_ROW_DISCLOSURE_LANE_PX = 16;

/** Inline-start padding for a row at `depth`, with an optional per-level `step`. */
export function treeRowIndent(depth: number, step = TREE_ROW_DEPTH_INDENT_PX): number {
  return TREE_ROW_BASE_INDENT_PX + Math.max(0, depth) * step;
}

/** Row actions that only show while the row is hovered or focused. */
export const TREE_ROW_REVEAL_CLASS_NAME =
  "opacity-0 group-hover/tree-row:opacity-100 group-focus-visible/tree-row:opacity-100 focus-visible:opacity-100";

/** Shared tone for a tree section title ("Pages", "Layers"). */
export const TREE_SECTION_LABEL_CLASS_NAME = "text-xs font-normal text-muted-foreground";

type TreeRowDisclosure = { open: boolean; onToggle: (deep?: boolean) => void };

/** Where a row sits in a run of filled rows, which reads as one rounded block. */
export type TreeRowRun = "start" | "middle" | "end";

const RUN_CORNER_CLASS_NAMES: Record<TreeRowRun, string> = {
  start: "rounded-b-none",
  middle: "rounded-none",
  end: "rounded-t-none",
};

type TreeRowProps = Omit<ComponentProps<"div">, "children"> & {
  /** Inline-start padding in px; derive it from depth with {@link treeRowIndent}. */
  indent: number;
  selected?: boolean | undefined;
  /** Inside a selected subtree. */
  tinted?: boolean | undefined;
  /** Held in the hover tone while the pointer is over the same item in the canvas. */
  hovered?: boolean | undefined;
  run?: TreeRowRun | undefined;
  /** Dim a hidden row. */
  muted?: boolean | undefined;
  /** An active trailing action stays visible without hover. */
  actionsPinned?: boolean | undefined;
  /** Omit for rows without a disclosure lane; `null` keeps the lane empty. */
  disclosure?: TreeRowDisclosure | null | undefined;
  icon?: ReactNode;
  iconClassName?: string | undefined;
  label: ReactNode;
  labelClassName?: string | undefined;
  /** Replaces the label while the row is renamed. */
  editor?: ReactNode;
  /** Trailing action lane at the row's end. */
  actions?: ReactNode;
  drop?: "before" | "after" | "inside" | null | undefined;
  dropIndent?: number | undefined;
  onIconDoubleClick?: (() => void) | undefined;
};

export function TreeRow({
  indent,
  selected = false,
  tinted = false,
  hovered = false,
  run,
  actionsPinned = false,
  muted = false,
  disclosure,
  icon,
  iconClassName,
  label,
  labelClassName,
  editor,
  actions,
  drop = null,
  dropIndent,
  onIconDoubleClick,
  className,
  style,
  ...props
}: TreeRowProps) {
  const glyphTone = selected ? "text-foreground" : "text-muted-foreground";
  return (
    <div
      {...props}
      data-hovered={hovered || undefined}
      className={cn(
        "group/tree-row relative mx-2 flex h-7 shrink-0 cursor-default select-none items-center rounded-md pe-1 text-sm outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring",
        selected
          ? "bg-accent text-accent-foreground"
          : tinted
            ? "bg-muted/40 text-foreground"
            : cn(
                "text-muted-foreground hover:bg-muted hover:text-foreground",
                hovered && "bg-muted text-foreground",
              ),
        run && RUN_CORNER_CLASS_NAMES[run],
        drop === "inside" && "ring-1 ring-inset ring-ring",
        className,
      )}
      style={{ ...style, paddingInlineStart: indent }}
    >
      {drop === "before" || drop === "after" ? (
        <span
          aria-hidden
          data-tree-row-drop={drop}
          className={cn(
            "pointer-events-none absolute end-0 z-10 h-0.5 bg-foreground",
            drop === "before" ? "-top-px" : "-bottom-px",
          )}
          style={{
            insetInlineStart:
              (dropIndent ?? indent) + (disclosure === undefined ? 0 : TREE_ROW_DISCLOSURE_LANE_PX),
          }}
        />
      ) : null}
      {disclosure === undefined ? null : (
        <span
          className={cn(
            "flex h-full w-4 shrink-0 items-center justify-center",
            muted && "opacity-50",
          )}
        >
          {disclosure ? (
            <button
              type="button"
              tabIndex={-1}
              aria-hidden
              className="flex size-4 items-center justify-center"
              onClick={(event) => {
                event.stopPropagation();
                disclosure.onToggle(event.altKey);
              }}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              <DisclosureChevron
                open={disclosure.open}
                className={cn("size-3", selected ? "text-foreground" : "text-muted-foreground")}
              />
            </button>
          ) : null}
        </span>
      )}
      <span
        data-tree-row-icon=""
        onDoubleClick={
          onIconDoubleClick
            ? (event) => {
                event.stopPropagation();
                onIconDoubleClick();
              }
            : undefined
        }
        className={cn(
          "flex size-4 shrink-0 items-center justify-center",
          glyphTone,
          iconClassName,
          muted && "opacity-50",
        )}
      >
        {icon}
      </span>
      {editor ?? (
        <span
          data-tree-row-label=""
          className={cn(
            "ms-1.5 min-w-0 flex-1 truncate",
            // The actions lane sits over the label's end until hover, focus, or a pinned action.
            actions
              ? actionsPinned
                ? "me-[3.25rem]"
                : "group-focus-within/tree-row:me-[3.25rem] group-hover/tree-row:me-[3.25rem]"
              : null,
            muted && "opacity-40",
            labelClassName,
          )}
        >
          {label}
        </span>
      )}
      {actions == null || editor ? null : (
        <span
          className="absolute inset-y-0 end-1 flex w-12 items-center justify-end"
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {actions}
        </span>
      )}
    </div>
  );
}

export function TreeRowRenameInput({
  defaultValue,
  label,
  maxLength,
  onCommit,
  onCancel,
  onTab,
  onDone,
}: {
  defaultValue: string;
  label: string;
  maxLength?: number | undefined;
  onCommit: (value: string) => void;
  onCancel: () => void;
  onTab?: ((backward: boolean) => void) | undefined;
  onDone?: (() => void) | undefined;
}) {
  // Once Enter, Tab, or Escape ends the rename, the blur that follows does nothing.
  const settled = useRef(false);
  return (
    <Input
      nativeInput
      size="compact"
      autoFocus
      defaultValue={defaultValue}
      aria-label={label}
      maxLength={maxLength}
      className="ms-0.5 min-w-0 flex-1"
      onFocus={(event) => event.currentTarget.select()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          settled.current = true;
          onCommit(event.currentTarget.value);
          onDone?.();
        } else if (event.key === "Tab" && onTab) {
          event.preventDefault();
          settled.current = true;
          onCommit(event.currentTarget.value);
          onTab(event.shiftKey);
        } else if (event.key === "Escape") {
          settled.current = true;
          onCancel();
          onDone?.();
        }
      }}
      onBlur={(event) => {
        if (settled.current) return;
        onCommit(event.currentTarget.value);
      }}
    />
  );
}

export function TreeSectionHeader({
  title,
  className,
  disclosure,
  children,
}: {
  title: string;
  className?: string | undefined;
  disclosure?: TreeRowDisclosure | undefined;
  children?: ReactNode;
}) {
  const heading = <h2 className={cn("truncate", TREE_SECTION_LABEL_CLASS_NAME)}>{title}</h2>;
  return (
    <div className={cn("flex h-8 shrink-0 items-center justify-between gap-2 px-3", className)}>
      {disclosure ? (
        <button
          type="button"
          aria-expanded={disclosure.open}
          className="-ms-1 flex h-6 min-w-0 items-center gap-1 rounded-md px-1 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => disclosure.onToggle()}
        >
          {heading}
          <DisclosureChevron open={disclosure.open} className="size-3 text-muted-foreground" />
        </button>
      ) : (
        heading
      )}
      {children}
    </div>
  );
}

/** Drag image made from the row's own icon and label, instead of a translucent row snapshot. */
export function setTreeRowDragImage(event: DragEvent<HTMLElement>) {
  const row = event.currentTarget;
  const ghost = document.createElement("div");
  ghost.className =
    "pointer-events-none fixed -top-96 left-0 flex h-6 items-center gap-1.5 rounded-md border border-border bg-popover ps-1.5 pe-2 text-sm text-popover-foreground shadow-md";
  const icon = row.querySelector("[data-tree-row-icon]")?.cloneNode(true);
  if (icon instanceof HTMLElement) {
    icon.style.color = "var(--muted-foreground)";
    ghost.append(icon);
  }
  const label = document.createElement("span");
  label.className = "whitespace-pre";
  label.textContent = row.querySelector("[data-tree-row-label]")?.textContent ?? "";
  ghost.append(label);
  document.body.append(ghost);
  event.dataTransfer.setDragImage(ghost, 10, 11);
  // The browser snapshots the image when the handler returns.
  setTimeout(() => ghost.remove(), 0);
}
