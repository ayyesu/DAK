// FILE: CanvasAgentFollowPill.tsx
// Purpose: Says where the agent is working ("Agent is editing Hero") and offers "Follow", which
//          makes the camera go there (see useCanvasAgentFollow). It shows while an agent writes in
//          the work, and while following, so following can always be switched off here.
// Layer: Canvas editor UI

import type { CanvasWork, ThreadId } from "@dak/contracts";
import { useTranslation } from "~/i18n";
import { cn } from "~/lib/utils";
import {
  COMPOSER_COMMAND_MENU_SURFACE_CLASS_NAME,
  COMPOSER_PICKER_RADIUS_CLASS_NAME,
} from "../../chat/composerPickerStyles";
import { Toggle } from "../../ui/toggle";
import { useAgentActivity, useCanvasFollowStore } from "../canvasStores";

export function CanvasAgentFollowPill({
  work,
  pageId,
  preferThreadId = null,
}: {
  work: CanvasWork;
  pageId: string;
  preferThreadId?: ThreadId | null;
}) {
  const { t } = useTranslation();
  const { target, agents } = useAgentActivity(work.id, preferThreadId);
  const following = useCanvasFollowStore((state) => state.following[work.id] === true);
  const chooseFollowing = useCanvasFollowStore((state) => state.chooseFollowing);
  if (!target && !following) return null;

  const page = target && work.pages.find((item) => item.id === target.pageId);
  const frame = page?.frames.find((item) => item.id === target?.frameId);
  const label = !target
    ? t("workspace:canvasAgentFollowWaiting")
    : agents > 1
      ? t("workspace:canvasAgentsEditing", { count: agents })
      : !frame || !page
        ? t("workspace:canvasAgentWorkingWork")
        : page.id === pageId
          ? t("workspace:canvasAgentEditingFrame", { frame: frame.title })
          : t("workspace:canvasAgentEditingFrameOnPage", { frame: frame.title, page: page.title });
  return (
    <div className="pointer-events-none absolute inset-x-2 top-3 z-20 flex justify-center">
      <div
        data-canvas-ui=""
        data-canvas-agent-follow=""
        className={cn(
          COMPOSER_COMMAND_MENU_SURFACE_CLASS_NAME,
          COMPOSER_PICKER_RADIUS_CLASS_NAME,
          "pointer-events-auto flex max-w-full items-center gap-2 py-1 ps-3 pe-1 text-ui-sm",
        )}
      >
        <span className="min-w-0 truncate text-muted-foreground">{label}</span>
        <Toggle
          variant="outline"
          size="xs"
          pressed={following}
          onPressedChange={(next) => chooseFollowing(work.id, next)}
          aria-label={t("workspace:canvasAgentFollowLabel")}
        >
          {t("workspace:canvasAgentFollow")}
        </Toggle>
      </div>
    </div>
  );
}
