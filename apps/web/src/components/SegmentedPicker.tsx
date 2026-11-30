import type { CSSProperties, ReactNode } from "react";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

export interface SegmentedPickerOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly tooltip?: ReactNode;
}

function pillGeometry(index: number, count: number, inset: string): CSSProperties {
  const cell = `(100% - 2 * ${inset}) / ${count}`;
  return { left: `calc(${inset} + ${index} * ${cell})`, width: `calc(${cell})` };
}

export function SegmentedPicker<T extends string>({
  value,
  options,
  onValueChange,
  ariaLabel,
  disabled = false,
  variant = "capsule",
  size = "default",
  iconOnly = false,
  shape,
  className,
}: {
  value: T | null;
  options: ReadonlyArray<SegmentedPickerOption<T>>;
  onValueChange: (value: T) => void;
  ariaLabel: string;
  disabled?: boolean;
  variant?: "capsule" | "buttons";
  size?: "default" | "sm";
  iconOnly?: boolean;
  shape?: "pill" | "field";
  className?: string;
}) {
  const small = size === "sm";
  const capsule = variant === "capsule";
  const field = capsule && shape === "field";
  const activeIndex = options.findIndex((option) => option.value === value);

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        capsule
          ? cn(
              "relative isolate grid w-full",
              field ? "rounded-md bg-muted" : "rounded-full bg-muted/60",
              small ? "p-0.5" : "p-1",
            )
          : "flex flex-wrap items-center gap-1",
        className,
      )}
      style={
        capsule ? { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } : undefined
      }
    >
      {capsule && activeIndex >= 0 ? (
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute z-0 bg-background shadow-sm transition-[left] duration-200 motion-reduce:transition-none",
            field ? "rounded-[calc(var(--radius-md)-2px)]" : "rounded-full",
            small ? "inset-y-0.5" : "inset-y-1",
          )}
          style={pillGeometry(activeIndex, options.length, small ? "0.125rem" : "0.25rem")}
        />
      ) : null}
      {options.map((option) => {
        const active = option.value === value;
        const tooltip = iconOnly ? (option.tooltip ?? option.title ?? option.label) : option.title;
        const button = (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={iconOnly ? option.label : undefined}
            disabled={disabled || option.disabled}
            className={cn(
              "relative z-10 flex min-w-0 items-center justify-center gap-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50",
              capsule
                ? cn("h-8 px-3", field ? "rounded-md" : "rounded-full")
                : "h-8 rounded-lg px-3",
              small && cn("h-6 px-2 text-xs", !capsule && "rounded-md"),
              active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              !capsule && (active ? "bg-accent" : "hover:bg-muted"),
            )}
            onClick={() => onValueChange(option.value)}
          >
            {option.icon}
            {iconOnly ? null : <span className="truncate">{option.label}</span>}
          </button>
        );
        if (!tooltip) return button;
        return (
          <Tooltip key={option.value}>
            <TooltipTrigger render={button} />
            <TooltipPopup>{tooltip}</TooltipPopup>
          </Tooltip>
        );
      })}
    </div>
  );
}
