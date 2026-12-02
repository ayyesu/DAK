import {
  COMPOSER_PICKER_MODEL_LIST_SCROLL_CLASS_NAME,
  COMPOSER_PICKER_OPTION_RADIUS_CLASS_NAME,
} from "./composerPickerStyles";

export const PICKER_PANEL_PLAIN_SEARCH_HEADER_CLASS_NAME =
  "sticky top-0 z-20 flex shrink-0 items-center gap-2 border-b border-border bg-transparent px-2.5 py-0 *:min-w-0";

export const PICKER_PANEL_PLAIN_SEARCH_ICON_CLASS_NAME =
  "size-3.5 shrink-0 text-muted-foreground/55";

export const PICKER_PANEL_PLAIN_SEARCH_INPUT_CLASS_NAME =
  "flex min-h-8 w-full items-center bg-transparent shadow-none [&>[data-slot=input]]:px-0 [&>[data-slot=input]]:placeholder:text-muted-foreground/55";

export const PICKER_PANEL_ROW_GEOMETRY_CLASS_NAME = `min-h-7 gap-2 px-1.5 py-0.5 sm:min-h-7 ${COMPOSER_PICKER_OPTION_RADIUS_CLASS_NAME}`;

export const PICKER_PANEL_ROW_ICON_CLASS_NAME = "size-3.5 shrink-0 text-muted-foreground/70";

export const PICKER_PANEL_ROW_SELECTED_CLASS_NAME = "bg-accent text-foreground";

export const PICKER_PANEL_GROUP_LABEL_CLASS_NAME =
  "px-1.5 py-1 font-normal text-muted-foreground text-xs";

export const PICKER_PANEL_ACTION_ROW_CLASS_NAME = `flex w-full items-center text-left text-sm ${PICKER_PANEL_ROW_GEOMETRY_CLASS_NAME} transition-colors hover:bg-accent hover:text-foreground`;

export const PICKER_PANEL_PLAIN_BODY_CLASS_NAME = COMPOSER_PICKER_MODEL_LIST_SCROLL_CLASS_NAME;
