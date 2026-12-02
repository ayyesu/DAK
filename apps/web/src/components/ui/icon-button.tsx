"use client";

import { forwardRef, type ComponentProps, type ReactNode } from "react";

import { cn } from "~/lib/utils";

import { Button } from "./button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./tooltip";

type ButtonProps = ComponentProps<typeof Button>;
type IconButtonVariant =
  | NonNullable<ButtonProps["variant"]>
  /** Quiet chrome button from the copied editor's source app. */
  | "chrome"
  | "chrome-outline"
  /** Filled call-to-action from the copied editor's source app. */
  | "prominent";
type IconButtonSize = NonNullable<ButtonProps["size"]> | "chip";

type IconButtonProps = Omit<ButtonProps, "aria-label" | "children" | "size" | "variant"> & {
  label: string;
  tooltip?: ReactNode;
  tooltipSide?: ComponentProps<typeof TooltipPopup>["side"];
  children: ReactNode;
  size?: IconButtonSize;
  variant?: IconButtonVariant;
};

function resolveVariant(
  variant: IconButtonVariant | undefined,
): NonNullable<ButtonProps["variant"]> {
  switch (variant) {
    case "chrome":
    case undefined:
      return "ghost";
    case "chrome-outline":
      return "outline";
    case "prominent":
      return "secondary";
    default:
      return variant;
  }
}

function resolveSize(size: IconButtonSize | undefined): NonNullable<ButtonProps["size"]> {
  return size === "chip" ? "compact" : (size ?? "icon-xs");
}

const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    tooltip,
    tooltipSide = "top",
    title,
    className,
    size,
    variant,
    children,
    ...buttonProps
  },
  ref,
) {
  const resolvedProps = {
    ...buttonProps,
    ref,
    "aria-label": label,
    className: cn("[&_svg,&_[data-slot=central-icon]]:mx-0", className),
    size: resolveSize(size),
    variant: resolveVariant(variant),
    ...(title === undefined ? {} : { title }),
  } as Record<string, unknown>;
  const button = <Button {...resolvedProps}>{children}</Button>;

  if (tooltip === undefined || tooltip === null) return button;

  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipPopup side={tooltipSide}>
        {typeof tooltip === "string" ? <p>{tooltip}</p> : tooltip}
      </TooltipPopup>
    </Tooltip>
  );
});

export { IconButton, type IconButtonProps };
