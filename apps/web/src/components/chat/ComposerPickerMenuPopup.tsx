import type { ComponentProps } from "react";
import { cn } from "~/lib/utils";
import { MenuPopup, MenuSubPopup } from "../ui/menu";
import { SelectPopup } from "../ui/select";
import {
  APP_TRANSLUCENT_POPUP_SURFACE_CLASS_NAME,
  COMPOSER_PICKER_RADIUS_CLASS_NAME,
} from "./composerPickerStyles";

export type ComposerPickerSize = "small" | "normal";

function resolveComposerPickerSize(size: ComposerPickerSize | undefined): ComposerPickerSize {
  return size ?? "normal";
}

function pickerShellClassName(size: ComposerPickerSize | undefined, fixedWidth: boolean): string {
  const resolved = resolveComposerPickerSize(size);
  return cn(
    APP_TRANSLUCENT_POPUP_SURFACE_CLASS_NAME,
    COMPOSER_PICKER_RADIUS_CLASS_NAME,
    "composer-picker-menu",
    `composer-picker-menu--${resolved}`,
    resolved === "small" && "text-xs",
    fixedWidth && "w-56",
  );
}

type ComposerPickerMenuPopupProps = ComponentProps<typeof MenuPopup> & {
  size?: ComposerPickerSize;
  fixedWidth?: boolean;
};

export function ComposerPickerMenuPopup({
  className,
  size,
  fixedWidth = false,
  ...props
}: ComposerPickerMenuPopupProps) {
  return <MenuPopup className={cn(pickerShellClassName(size, fixedWidth), className)} {...props} />;
}

type ComposerPickerSelectPopupProps = ComponentProps<typeof SelectPopup> & {
  size?: ComposerPickerSize;
};

export function ComposerPickerSelectPopup({
  align = "start",
  alignItemWithTrigger = false,
  size,
  className,
  ...props
}: ComposerPickerSelectPopupProps) {
  return (
    <SelectPopup
      align={align}
      alignItemWithTrigger={alignItemWithTrigger}
      className={cn(pickerShellClassName(size, false), className)}
      {...props}
    />
  );
}

type ComposerPickerMenuSubPopupProps = ComponentProps<typeof MenuSubPopup> & {
  size?: ComposerPickerSize;
  fixedWidth?: boolean;
};

export function ComposerPickerMenuSubPopup({
  className,
  size,
  fixedWidth = false,
  ...props
}: ComposerPickerMenuSubPopupProps) {
  return (
    <MenuSubPopup className={cn(pickerShellClassName(size, fixedWidth), className)} {...props} />
  );
}
