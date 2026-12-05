import type { CanvasPreviewReference } from "@dak/shared/canvasPreview";
import type { ThreadId } from "@dak/contracts";
import { Maximize2Icon } from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { useLayoutEffect, useMemo, useRef, useState } from "react";

import { useTranslation } from "~/i18n";
import { FrameToolIcon } from "~/lib/icons";
import { useQuery } from "~/lib/reactQueryShim";
import { formatRelativeTimeAgo } from "~/lib/relativeTime";
import { cn } from "~/lib/utils";

import { useCanvasPreviewContext } from "../canvas/canvasAssets";
import { openCanvasPane } from "../canvas/canvasPane";
import { canvasWorkQueryOptions, isCanvasNotFoundError } from "../canvas/canvasWorkCache";
import { useActiveAgentPages } from "../canvas/canvasStores";
import { CanvasFramePreview } from "../canvas/editor/CanvasFramePreview";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** The tallest thumbnail box: a poster-height frame still fits the thread without a scroll trap. */
const MAX_THUMB_HEIGHT = 440;

/**
 * A design frame shown in the thread where the agent previewed it: the frame rendered
 * live through the canvas renderer (no editor window or screenshot needed), in a box
 * reserved from the reference's aspect ratio so nothing below it shifts while loading.
 * Clicking it opens the design beside this chat; the corner button opens it full-screen.
 */
export function CanvasPreviewCard({
  canvasPreview,
  threadId,
}: {
  readonly canvasPreview: CanvasPreviewReference;
  readonly threadId: ThreadId | null;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxWidth, setBoxWidth] = useState(0);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    setBoxWidth(box.clientWidth);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setBoxWidth(entry.contentRect.width);
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const query = useQuery(canvasWorkQueryOptions(canvasPreview.workId));
  const work = query.data;
  const context = useCanvasPreviewContext(canvasPreview.workId, work?.assets);
  const page = work?.pages.find((candidate) => candidate.id === canvasPreview.pageId);
  const frame = page?.frames.find((candidate) => candidate.id === canvasPreview.frameId);
  const unavailable =
    (query.isError && isCanvasNotFoundError(query.error)) ||
    (work !== undefined && (page === undefined || frame === undefined));

  // The box follows the live frame once loaded, the reference's size until then.
  const frameWidth = frame?.width ?? canvasPreview.width;
  const frameHeight = frame?.height ?? canvasPreview.height;
  const scale =
    boxWidth > 0
      ? Math.min(boxWidth / frameWidth, MAX_THUMB_HEIGHT / frameHeight)
      : Math.min(1, MAX_THUMB_HEIGHT / frameHeight);
  const thumbHeight = Math.round(frameHeight * scale);
  const thumbWidth = Math.round(frameWidth * scale);

  const frameIndex = page && frame ? page.frames.findIndex((c) => c.id === frame.id) : -1;
  // The thumbnail renderer wants a frame style string; a live frame may omit it.
  const previewFrame = useMemo(
    () => (frame ? { ...frame, style: frame.style ?? "" } : undefined),
    [frame],
  );
  const working = useActiveAgentPages(canvasPreview.workId).has(canvasPreview.pageId);

  const openBeside = () => {
    if (threadId) openCanvasPane(threadId, canvasPreview.workId, canvasPreview.pageId);
    else openFull();
  };
  const openFull = () => {
    void navigate({
      to: "/design/$workId",
      params: { workId: canvasPreview.workId },
      search: {
        page: canvasPreview.pageId,
        ...(threadId ? { chat: threadId } : {}),
      },
    });
  };

  return (
    <article className="overflow-hidden rounded-xl border border-border bg-card">
      <header className="flex min-w-0 items-center gap-2 px-3 pt-2.5">
        <FrameToolIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate text-sm font-medium">
          {work?.title ?? canvasPreview.title}
          <span className="font-normal text-muted-foreground">
            {" · "}
            {frame?.title ?? canvasPreview.frameTitle}
          </span>
        </span>
        {working ? (
          <span
            className="size-1.5 shrink-0 rounded-full bg-diff-addition motion-safe:animate-pulse"
            role="status"
            aria-label={t("workspace:canvasAgentWorking")}
          />
        ) : null}
        {work?.archivedAt ? (
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            {t("workspace:canvasPreviewArchived")}
          </span>
        ) : null}
        {work ? (
          <span className="ms-auto shrink-0 text-xs text-muted-foreground">
            {formatRelativeTimeAgo(work.updatedAt)}
          </span>
        ) : null}
      </header>

      <div
        ref={boxRef}
        className="group/canvas-preview relative mt-2"
        style={{ height: thumbHeight }}
      >
        <button
          type="button"
          onClick={openBeside}
          disabled={unavailable}
          aria-label={t("workspace:canvasOpenWork", {
            title: work?.title ?? canvasPreview.title,
          })}
          className={cn(
            "group absolute inset-0 flex items-start justify-center overflow-hidden bg-muted/40",
            !unavailable && "cursor-pointer",
          )}
        >
          {unavailable ? (
            <span className="flex size-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
              {t("workspace:canvasPreviewUnavailable")}
            </span>
          ) : frame ? (
            <span
              className="block overflow-hidden shadow-sm"
              style={{ width: thumbWidth, height: thumbHeight }}
            >
              <span className="block origin-top-left" style={{ transform: `scale(${scale})` }}>
                {previewFrame ? (
                  <CanvasFramePreview frame={previewFrame} context={context} />
                ) : null}
              </span>
            </span>
          ) : (
            <span className="size-full motion-safe:animate-pulse bg-muted" aria-hidden="true" />
          )}
        </button>
        {!unavailable ? (
          <div className="absolute end-2 top-2 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover/canvas-preview:opacity-100 pointer-coarse:opacity-100">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    aria-label={t("workspace:canvasPreviewOpenFull")}
                    size="icon-xs"
                    variant="glass"
                    onClick={openFull}
                  />
                }
              >
                <Maximize2Icon className="size-3.5" />
              </TooltipTrigger>
              <TooltipPopup side="left">{t("workspace:canvasPreviewOpenFull")}</TooltipPopup>
            </Tooltip>
          </div>
        ) : null}
      </div>

      <footer className="flex items-center gap-2 px-3 py-2.5">
        <Button size="sm" onClick={openBeside} disabled={unavailable}>
          {t("workspace:canvasPreviewOpenBeside")}
        </Button>
        <Button size="sm" variant="outline" onClick={openFull} disabled={unavailable}>
          {t("workspace:canvasPreviewOpenFull")}
        </Button>
        {page && frameIndex >= 0 ? (
          <span className="ms-auto shrink-0 text-xs text-muted-foreground">
            {t("workspace:canvasPreviewFramePosition", {
              frame: frameIndex + 1,
              frames: page.frames.length,
            })}
          </span>
        ) : null}
      </footer>
    </article>
  );
}
