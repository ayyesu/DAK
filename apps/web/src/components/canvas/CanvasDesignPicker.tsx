import type { CanvasId, CanvasWorkSummary, ProjectId, ScopedThreadRef } from "@dak/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";

import { useTranslation } from "~/i18n";
import { ensureNativeApi, setCanvasNativeApiEnvironment } from "~/nativeApi";
import { cn, randomUUID } from "~/lib/utils";
import { formatRelativeTimeAgo } from "~/lib/relativeTime";
import { useComposerDraftStore } from "~/lib/canvasComposerShim";
import { useRightPanelStore } from "~/rightPanelStore";
import { canvasEnvironment } from "~/state/canvas";
import { useEnvironmentQuery } from "~/state/query";
import { toastManager } from "../ui/toast";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Skeleton } from "../ui/skeleton";
import { SearchInput } from "../ui/search-input";
import { CanvasFramePreview } from "./editor/CanvasFramePreview";
import { CANVAS_SURFACE_CLASS_NAME } from "./CanvasFrameStrip";
import { useCanvasPreviewContext } from "./canvasAssets";

export interface CanvasDesignPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  threadRef: ScopedThreadRef;
  projectId: ProjectId;
  projectName: string;
}

/** Ideas that turn "New design" into one click plus an already-drafted chat message. */
const STARTER_KEYS = ["landing", "dashboard", "mobile"] as const;
type StarterKey = (typeof STARTER_KEYS)[number];

/** A work's live thumbnail, scaled into its card through the canvas's own renderer. */
function PickerPreview({ work }: { work: CanvasWorkSummary }) {
  const context = useCanvasPreviewContext(work.id, work.previewAssets);
  const preview = work.preview;
  const scale = preview ? Math.min(96 / preview.width, 64 / preview.height) : 1;
  return (
    <div
      className={cn(
        "flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border",
        CANVAS_SURFACE_CLASS_NAME,
      )}
      aria-hidden="true"
    >
      {preview ? (
        <div style={{ width: preview.width * scale, height: preview.height * scale }}>
          <div className="origin-top-left" style={{ transform: `scale(${scale})` }}>
            <CanvasFramePreview frame={preview} context={context} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The thread's way into Design: search or scan the project's designs by their live thumbnails,
 * start a new one (optionally seeded with a starter idea drafted into the chat), or go to the
 * full library. Whatever is chosen opens beside the thread.
 */
export function CanvasDesignPicker({
  open,
  onOpenChange,
  threadRef,
  projectId,
  projectName,
}: CanvasDesignPickerProps) {
  // The picker lives as long as its chat does. Its list is not loaded until the first time it
  // opens (every chat would otherwise fetch up to 100 designs it may never show), and is
  // refreshed every time after, since designs come and go (and are deleted) meanwhile.
  const [subscribed, setSubscribed] = useState(open);
  const query = useEnvironmentQuery(
    useMemo(
      () =>
        subscribed
          ? canvasEnvironment.list({
              environmentId: threadRef.environmentId,
              input: { projectId, limit: 100 },
            })
          : null,
      [subscribed, projectId, threadRef.environmentId],
    ),
  );
  const refreshRef = useRef(query.refresh);
  refreshRef.current = query.refresh;
  useEffect(() => {
    if (!open) return;
    if (subscribed) refreshRef.current();
    else setSubscribed(true);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Runs when the picker opens; the first open subscribes (and so loads), later ones refresh.
  }, [open]);
  const works = query.data?.works ?? [];
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [starter, setStarter] = useState<StarterKey | null>(null);
  const filter = search.trim().toLocaleLowerCase();
  const matches = filter
    ? works.filter((work) => work.title.toLocaleLowerCase().includes(filter))
    : works;
  // Most recently touched first: the design you were just working on should be one keystroke away.
  const recent = useMemo(
    () => [...works].toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3),
    [works],
  );
  const showRecent = !filter && recent.length > 0 && works.length > recent.length;
  const rest = showRecent ? works.filter((work) => !recent.includes(work)) : works;
  const createDesign = async () => {
    if (creating) return;
    setCreating(true);
    try {
      setCanvasNativeApiEnvironment(threadRef.environmentId);
      const work = await ensureNativeApi().canvas.create({
        id: randomUUID() as CanvasId,
        title: t("workspace:designUntitled"),
        folderId: null,
        projectId,
      });
      useRightPanelStore.getState().openCanvas(threadRef, {
        documentId: work.id,
        projectId,
        title: work.title,
      });
      if (starter !== null) {
        // Seed this chat's composer with the idea so the user reviews it and presses Enter.
        const store = useComposerDraftStore.getState();
        const current = store.getComposerDraft(threadRef)?.prompt ?? "";
        const idea = t(`workspace:canvasPickerStarter_${starter}`);
        store.setPrompt(threadRef, current.trim() === "" ? idea : `${current}\n\n${idea}`);
      }
      onOpenChange(false);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: t("workspace:designCreateFailed"),
        description: cause instanceof Error ? cause.message : undefined,
      });
    } finally {
      setCreating(false);
    }
  };
  const choose = (work: CanvasWorkSummary) => {
    useRightPanelStore.getState().openCanvas(threadRef, {
      documentId: work.id,
      projectId,
      title: work.title,
    });
    onOpenChange(false);
  };
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) {
      setSearch("");
      setStarter(null);
      return;
    }
    // Focus next frame: the dialog's own autofocus settles first.
    const focus = requestAnimationFrame(() => searchRef.current?.focus());
    return () => cancelAnimationFrame(focus);
  }, [open]);
  // Nothing has arrived yet: say so, rather than claiming there are no designs.
  const loading = query.data === null && query.error === null;

  const renderRow = (work: CanvasWorkSummary) => (
    <li key={work.id}>
      <button
        type="button"
        className="flex w-full items-center gap-3 rounded-lg border border-transparent px-2 py-2 text-start outline-none hover:border-border hover:bg-accent focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring"
        onClick={() => choose(work)}
      >
        <PickerPreview work={work} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-ui-sm font-medium">{work.title}</span>
          <span className="text-ui-xs text-muted-foreground">
            {t("workspace:canvasPickerMeta", {
              pages: work.pageCount,
              edited: formatRelativeTimeAgo(work.updatedAt),
            })}
          </span>
        </span>
      </button>
    </li>
  );
  const starters = (
    <section className="flex flex-col gap-1.5 border-t border-border pt-3">
      <h3 className="text-ui-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("workspace:canvasPickerStart")}
      </h3>
      <div className="flex flex-wrap gap-1.5">
        {STARTER_KEYS.map((key) => {
          const active = starter === key;
          return (
            <Button
              key={key}
              type="button"
              variant={active ? "default" : "outline"}
              size="xs"
              className="rounded-full"
              aria-pressed={active}
              disabled={creating}
              onClick={() => setStarter(active ? null : key)}
            >
              {t(`workspace:canvasPickerStarter_${key}`)}
            </Button>
          );
        })}
      </div>
    </section>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("workspace:canvasPickerTitle", { projectName })}</DialogTitle>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-3">
          {!loading && query.error === null && works.length > 0 ? (
            <SearchInput
              ref={searchRef}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("workspace:canvasPickerSearch")}
              aria-label={t("workspace:canvasPickerSearch")}
            />
          ) : null}
          {loading ? (
            <div
              role="status"
              aria-label={t("workspace:designLoading")}
              className="flex flex-col gap-1"
            >
              {["1", "2", "3"].map((key) => (
                <Skeleton key={key} className="h-20 w-full rounded-lg" />
              ))}
            </div>
          ) : query.error !== null ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 py-6 text-center text-ui-sm text-destructive"
            >
              <p>{t("workspace:designLoadFailed")}</p>
              <Button variant="outline" size="sm" onClick={query.refresh}>
                {t("workspace:designRetry")}
              </Button>
            </div>
          ) : works.length === 0 ? (
            <>
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>{t("workspace:canvasPickerEmpty")}</EmptyTitle>
                  <EmptyDescription>{t("workspace:canvasPickerEmptyHint")}</EmptyDescription>
                </EmptyHeader>
              </Empty>
              {starters}
            </>
          ) : filter ? (
            matches.length === 0 ? (
              <p role="status" className="py-4 text-center text-ui-sm text-muted-foreground">
                {t("workspace:canvasPickerNoMatches", { query: search.trim() })}
              </p>
            ) : (
              <ul className="flex max-h-[min(26rem,60vh)] flex-col gap-1 overflow-y-auto">
                {matches.map(renderRow)}
              </ul>
            )
          ) : (
            <div className="flex max-h-[min(26rem,60vh)] flex-col gap-3 overflow-y-auto">
              {showRecent ? (
                <section className="flex flex-col gap-1">
                  <h3 className="px-2 text-ui-xs font-medium uppercase tracking-wide text-muted-foreground">
                    {t("workspace:canvasPickerRecent")}
                  </h3>
                  <ul className="flex flex-col gap-1">{recent.map(renderRow)}</ul>
                </section>
              ) : null}
              {rest.length > 0 ? (
                <ul className="flex flex-col gap-1">{rest.map(renderRow)}</ul>
              ) : null}
            </div>
          )}
          {works.length > 0 && !filter ? starters : null}
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => {
              onOpenChange(false);
              void navigate({ to: "/design" });
            }}
          >
            {t("workspace:designBrowseAll")}
          </Button>
          <Button disabled={creating} onClick={() => void createDesign()}>
            {starter === null
              ? t("workspace:designNew")
              : t("workspace:canvasPickerCreateWithPrompt")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
