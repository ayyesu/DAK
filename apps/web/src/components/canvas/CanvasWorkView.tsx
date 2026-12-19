import type { ThreadId } from "@dak/contracts";
import { useQuery } from "~/lib/reactQueryShim";
import { useCanvasNavigate as useNavigate } from "~/lib/canvasNavigate";
import { buildThreadRouteParams } from "~/threadRoutes";
import { canvasThreadRef } from "~/lib/canvasThreadRef";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "~/i18n";
import { downloadBlob } from "~/lib/browserDownload";
import { executionStorage } from "~/lib/hosts/executionStorage";
import { useContainerSize } from "~/hooks/useContainerSize";
import {
  BackIcon,
  CollapseToPaneIcon,
  LayoutAlignRightIcon,
  LayoutRightIcon,
  MoreHorizontalIcon,
} from "~/lib/icons";
import { cn, randomUUID } from "~/lib/utils";
import { ensureNativeApi } from "~/nativeApi";
import {
  CHAT_SURFACE_CONTROL_ACTIVE_CLASS_NAME,
  ChatHeaderButton,
  ChatHeaderIconButton,
} from "../chat/chatHeaderControls";
import {
  CHAT_MAIN_CONTENT_SURFACE_CLASS_NAME,
  CHAT_MAIN_VIEWPORT_SHELL_CLASS_NAME,
} from "../chat/composerPickerStyles";
import {
  ComposerPickerMenuPopup,
  ComposerPickerMenuSubPopup,
} from "../chat/ComposerPickerMenuPopup";
import { RouteInsetSurface } from "../RouteInsetSurface";
import { SteerAgentInput } from "../chat/SteerAgentInput";
import { RouteSurface, RouteSurfaceHeader } from "../RouteSurface";
import { IconButton } from "../ui/icon-button";
import { Menu, MenuItem, MenuSub, MenuSubTrigger, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  askInChat,
  CanvasHeaderStatus,
  CanvasStatus,
  CanvasWorkRenameDialog,
  CanvasWorkTitle,
  openCanvasPane,
  useCanvasWork,
  useCanvasWorkArchiving,
} from "./canvasPane";
import { CanvasChatPanel } from "./CanvasChatPanel";
import { CanvasCentreKeeper } from "./CanvasDockPane";
import { CanvasPageMenu } from "./CanvasPageMenu";
import { CanvasPagesSection } from "./CanvasPagesSection";
import { CanvasResourceDialog } from "./CanvasResourceDialog";
import { CANVAS_SIDE_TABS, CanvasSidePanel, type CanvasSideTab } from "./CanvasSidePanel";
import { CanvasEditorProvider } from "./editor/CanvasEditorContext";
import { CanvasEditorSurface } from "./editor/CanvasEditorSurface";
import { CanvasZoomMenu } from "./editor/CanvasToolbar";
import { CanvasCommentsPanel, canvasCommentCount } from "./editor/CanvasCommentsPanel";
import { CanvasLayersPanel } from "./editor/CanvasLayersPanel";
import { loadCanvasAssets } from "./canvasAssets";
import { canvasQueryKey } from "./canvasWorkCache";
import { useCanvasEditorStore } from "./canvasStores";
import { runCanvasJob } from "./editor/canvasToasts";

const LEFT_TAB_KEY = "dak:canvas-left-tab";
const INSPECTOR_KEY = "dak:canvas-inspector";
/** Below this editor width the side panel and the inspector take turns instead of sharing it. */
const SPLIT_LAYOUT_MIN_WIDTH = 880;
/** The side panel never takes more than this share of the editor. */
const SIDE_PANEL_MAX_SHARE = 0.4;

/** This viewer's choice for the inspector; `null` follows the width (open when it all fits). */
function readInspectorPreference(): boolean | null {
  try {
    const stored = executionStorage.getItem(INSPECTOR_KEY);
    return stored === "open" ? true : stored === "closed" ? false : null;
  } catch {
    return null;
  }
}

/**
 * Full-size canvas: the app's top bar (back, title and page on the left; the zoom menu, Back to
 * chat and the work's menu on the right, like the chat header's actions) over the editor, inside
 * the route's rounded content card: the left panel (Chat, Layers, Comments), the canvas with its
 * floating toolbar, and the inspector.
 */
export default function CanvasWorkView({
  workId,
  pageId,
  chatThreadId,
}: {
  workId: string;
  pageId: string | undefined;
  chatThreadId: ThreadId | undefined;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { connection, query, deleted } = useCanvasWork(workId);
  const work = query.data;
  const [organizing, setOrganizing] = useState(false);
  const [renamingWork, setRenamingWork] = useState(false);
  const [inspectorPreference, setInspectorPreference] = useState(readInspectorPreference);
  const [activeChat, setActiveChat] = useState<ThreadId | null>(null);
  // While the agent works in the canvas's chat, the canvas takes context for it directly: the chat
  // may be out of view (a narrow window with the inspector open) and the person is looking here.
  const steerThreadRef = useMemo(
    () => (activeChat === null ? null : canvasThreadRef(activeChat)),
    [activeChat],
  );
  const [tab, setTab] = useState<CanvasSideTab>(() => {
    try {
      const stored = executionStorage.getItem(LEFT_TAB_KEY);
      return CANVAS_SIDE_TABS.find((value) => value === stored) ?? "chat";
    } catch {
      return "chat";
    }
  });
  useEffect(() => {
    try {
      executionStorage.setItem(LEFT_TAB_KEY, tab);
    } catch {
      /* A remembered tab is a convenience only. */
    }
  }, [tab]);
  const foldersQuery = useQuery({
    queryKey: [...canvasQueryKey, "folders"],
    queryFn: () => ensureNativeApi().canvas.list({ limit: 1 }),
    enabled: organizing && connection.supported,
  });
  const [rememberedPage] = useState(() => {
    try {
      return executionStorage.getItem(`dak:canvas-page:${workId}`);
    } catch {
      return null;
    }
  });
  const page =
    work?.pages.find((candidate) => candidate.id === (pageId ?? rememberedPage)) ?? work?.pages[0];
  const commentCount = work ? canvasCommentCount(work) : 0;
  useEffect(() => {
    if (!page) return;
    try {
      executionStorage.setItem(`dak:canvas-page:${workId}`, page.id);
    } catch {
      /* The server document remains authoritative when local storage is full. */
    }
  }, [workId, page]);
  const readOnly = work?.readOnly === true || !!work?.archivedAt;
  const selectPage = useCallback(
    (id: string) =>
      void navigate({
        to: "/design/$workId",
        params: { workId },
        search: { page: id, chat: activeChat ?? undefined },
      }),
    [activeChat, navigate, workId],
  );
  const openLibrary = useCallback(() => void navigate({ to: "/design" }), [navigate]);
  // `.` hides the panels; ⌥1 and ⌘R on a layer bring the Layers tab up.
  const uiHidden = useCanvasEditorStore((state) => state.uiHidden);
  const panelRequest = useCanvasEditorStore((state) => state.panelRequest);
  const onActiveThreadChange = useCallback(
    (threadId: ThreadId | null) => setActiveChat(threadId),
    [],
  );
  // The top bar's zoom menu drives the canvas in the editor body below it.
  const body = useRef<HTMLDivElement | null>(null);
  const [bodyElement, setBodyElement] = useState<HTMLDivElement | null>(null);
  const bodyRef = useCallback((node: HTMLDivElement | null) => {
    body.current = node;
    setBodyElement(node);
  }, []);
  const bodyWidth = useContainerSize(bodyElement)?.width ?? null;
  // Until measured the full layout is assumed, so a wide window never flashes the narrow one.
  const splitLayout = bodyWidth !== null && bodyWidth < SPLIT_LAYOUT_MIN_WIDTH;
  const inspectorOpen = inspectorPreference ?? !splitLayout;
  const setInspector = useCallback((next: boolean) => {
    setInspectorPreference(next);
    try {
      executionStorage.setItem(INSPECTOR_KEY, next ? "open" : "closed");
    } catch {
      /* A remembered panel state is a convenience only. */
    }
  }, []);
  const toggleInspector = () => setInspector(!inspectorOpen);
  // In a narrow window the open inspector hides the side panel: asking for one of its tabs
  // (⌥1, ⌘R on a layer, Ask agent) closes the inspector so the tab is actually on screen.
  const revealSidePanel = useCallback(
    (next: CanvasSideTab) => {
      setTab(next);
      if (splitLayout && inspectorOpen) setInspector(false);
    },
    [splitLayout, inspectorOpen, setInspector],
  );
  const handledPanelRequest = useRef(panelRequest?.nonce ?? 0);
  useEffect(() => {
    if (!panelRequest || panelRequest.nonce === handledPanelRequest.current) return;
    handledPanelRequest.current = panelRequest.nonce;
    if (panelRequest.kind === "layers" || panelRequest.kind === "rename") revealSidePanel("layers");
  }, [panelRequest, revealSidePanel]);
  const inspectorLabel = t(
    inspectorOpen ? "workspace:canvasHideInspector" : "workspace:canvasShowInspector",
  );
  const viewportElement = useCallback(
    () => body.current?.querySelector<HTMLElement>("[data-canvas-viewport]") ?? null,
    [],
  );
  const setArchived = useCanvasWorkArchiving(workId, () => query.refetch());
  const action = async (run: () => Promise<void>) => {
    try {
      await run();
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: t("workspace:canvasOperationFailed"),
        description: cause instanceof Error ? cause.message : undefined,
      });
    }
  };
  const exportJson = () =>
    action(async () => {
      const snapshot = await ensureNativeApi().canvas.get({ workId });
      downloadBlob(
        new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }),
        `${snapshot.title.replace(/[/\\]/g, "-")}.dak-canvas.json`,
      );
    });
  /** The page as PNG or the work as PDF: rendered under the app's progress toast. */
  const exportWork = (format: "png" | "pdf") =>
    runCanvasJob(
      t("workspace:canvasExporting"),
      async () => {
        const snapshot = await ensureNativeApi().canvas.get({ workId });
        const filename = snapshot.title.replace(/[/\\]/g, "-");
        const { exportCanvasPagePng, exportCanvasWorkPdf } = await import("~/lib/canvasExport");
        if (format === "png") {
          const selected = snapshot.pages.find((candidate) => candidate.id === page?.id);
          if (!selected) throw new Error(t("workspace:designLoadFailed"));
          downloadBlob(
            await exportCanvasPagePng(selected, await loadCanvasAssets(workId, snapshot.assets)),
            `${filename}-${selected.title.replace(/[/\\]/g, "-")}.png`,
          );
        } else
          downloadBlob(
            await exportCanvasWorkPdf(snapshot, await loadCanvasAssets(workId, snapshot.assets)),
            `${filename}.pdf`,
          );
        return 1;
      },
      {
        success: (files) => t("workspace:canvasExportedFiles", { count: files }),
        failure: (cause) => ({
          title: t("workspace:canvasExportFailed"),
          description: cause instanceof Error ? cause.message : undefined,
        }),
      },
    );

  // The work's own controls, at the end of the top bar.
  const actionsLabel = work ? t("workspace:canvasActions", { title: work.title }) : "";
  const actions = work ? (
    <>
      {activeChat && (
        <ChatHeaderButton
          tone="outline"
          onClick={() => {
            openCanvasPane(activeChat, work.id, page?.id);
            // Chats live at /$environmentId/$threadId; an env-less /$threadId route does
            // not exist and lands on the not-found screen.
            if (steerThreadRef)
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(steerThreadRef),
              });
            else void navigate({ to: "/" });
          }}
        >
          <CollapseToPaneIcon />
          {/* The icon alone in a narrow window, so the title keeps its room. */}
          <span className="max-md:sr-only">{t("workspace:canvasCollapseToChat")}</span>
        </ChatHeaderButton>
      )}
      <Menu>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={<ChatHeaderIconButton type="button" tone="surface" label={actionsLabel} />}
              >
                <MoreHorizontalIcon className="size-4" />
              </MenuTrigger>
            }
          />
          <TooltipPopup side="bottom">{actionsLabel}</TooltipPopup>
        </Tooltip>
        <ComposerPickerMenuPopup align="end">
          <MenuItem disabled={readOnly} onClick={() => setRenamingWork(true)}>
            {t("workspace:rename")}
          </MenuItem>
          <MenuItem onClick={() => setOrganizing(true)}>{t("workspace:canvasOrganize")}</MenuItem>
          <MenuSub>
            <MenuSubTrigger>{t("workspace:canvasExportMenu")}</MenuSubTrigger>
            <ComposerPickerMenuSubPopup>
              <MenuItem onClick={() => void exportWork("png")}>
                {t("workspace:canvasExportPng")}
              </MenuItem>
              <MenuItem onClick={() => void exportWork("pdf")}>
                {t("workspace:canvasExportPdf")}
              </MenuItem>
              <MenuItem onClick={() => void exportJson()}>{t("workspace:canvasExport")}</MenuItem>
            </ComposerPickerMenuSubPopup>
          </MenuSub>
          <MenuItem
            onClick={() =>
              void action(async () => {
                const copy = await ensureNativeApi().canvas.duplicate({
                  workId,
                  id: randomUUID(),
                  title: `${work.title.slice(0, 105)} ${t("workspace:canvasCopySuffix")}`,
                });
                await navigate({
                  to: "/design/$workId",
                  params: { workId: copy.id },
                  // The copy opens beside the chat the original was shown with,
                  // not a freshly minted or remembered other thread.
                  search: { page: undefined, chat: activeChat ?? undefined },
                });
              })
            }
          >
            {t("workspace:canvasDuplicate")}
          </MenuItem>
          <MenuItem
            disabled={readOnly && !work.archivedAt}
            // Archiving offers the app's compact Undo, as archiving a chat does.
            onClick={() => void setArchived(!work.archivedAt)}
          >
            {readOnly && !work.archivedAt
              ? t("workspace:canvasRestoreFolderFirst")
              : work.archivedAt
                ? t("workspace:canvasRestore")
                : t("workspace:canvasArchive")}
          </MenuItem>
        </ComposerPickerMenuPopup>
      </Menu>
    </>
  ) : null;

  /** The top bar: back, the title and the page picker on the left, `trailing` on the right. */
  const header = (trailing: ReactNode) => (
    <RouteSurfaceHeader>
      <div className="no-drag flex min-w-0 flex-1 items-center gap-1">
        <IconButton
          size="icon-sm"
          label={t("workspace:canvasAllWorks")}
          tooltip={t("workspace:canvasAllWorks")}
          tooltipSide="bottom"
          onClick={() => void navigate({ to: "/design" })}
        >
          <BackIcon className="size-4" />
        </IconButton>
        {work ? (
          <CanvasWorkTitle
            heading
            workId={work.id}
            title={work.title}
            editable={!readOnly}
            className="px-1 text-ui-lg font-medium"
            reload={() => query.refetch()}
          />
        ) : (
          <h1 className="truncate px-1 text-ui-lg font-medium">{t("workspace:canvasTitle")}</h1>
        )}
        {work && page && (
          <CanvasPageMenu work={work} pageId={page.id} onSelect={(id) => void selectPage(id)} />
        )}
        {work && (
          <CanvasHeaderStatus
            workId={work.id}
            readOnly={readOnly}
            connection={connection}
            onRestore={work.archivedAt ? () => setArchived(false) : undefined}
          />
        )}
      </div>
      {trailing ? (
        <div className="flex shrink-0 items-center gap-2 [-webkit-app-region:no-drag]">
          {trailing}
        </div>
      ) : null}
    </RouteSurfaceHeader>
  );

  return (
    <div className={cn(CHAT_MAIN_VIEWPORT_SHELL_CLASS_NAME, CHAT_MAIN_CONTENT_SURFACE_CLASS_NAME)}>
      <RouteInsetSurface>
        <RouteSurface>
          {!work || !page ? (
            <>
              {header(actions)}
              <CanvasStatus
                connection={connection}
                error={query.isError && !query.isFetching}
                deleted={deleted}
                onRetry={() => void query.refetch()}
              />
            </>
          ) : (
            <CanvasEditorProvider
              work={work}
              pageId={page.id}
              readOnly={readOnly}
              threadId={activeChat}
              onAskAgent={
                activeChat
                  ? (prompt) => {
                      revealSidePanel("chat");
                      askInChat(activeChat, prompt);
                    }
                  : null
              }
              onSelectPage={selectPage}
              onOpenLibrary={openLibrary}
            >
              {header(
                <>
                  <CanvasZoomMenu variant="topbar" viewportElement={viewportElement} />
                  <ChatHeaderIconButton
                    type="button"
                    tone="surface"
                    label={inspectorLabel}
                    tooltip={inspectorLabel}
                    aria-pressed={inspectorOpen}
                    data-canvas-inspector-toggle=""
                    className={cn(inspectorOpen && CHAT_SURFACE_CONTROL_ACTIVE_CLASS_NAME)}
                    onClick={toggleInspector}
                  >
                    {inspectorOpen ? (
                      <LayoutRightIcon className="size-4" />
                    ) : (
                      <LayoutAlignRightIcon className="size-4" />
                    )}
                  </ChatHeaderIconButton>
                  {actions}
                </>,
              )}
              {/* The editor fills the route's content card like any route body; its panels sit on
                  the card's own surface, and its corners follow the card's (the rail layout's
                  block radii), so the canvas never paints a square corner over the rounded edge. */}
              <div
                ref={bodyRef}
                className="flex min-h-0 flex-1 overflow-hidden rounded-[var(--app-rail-block-radii,0)] text-foreground"
              >
                <CanvasSidePanel
                  tab={tab}
                  onTab={setTab}
                  chatThreadId={activeChat}
                  commentCount={commentCount}
                  // In a narrow window the open inspector takes the panel's room.
                  hidden={uiHidden || (splitLayout && inspectorOpen)}
                  maxWidth={bodyWidth === null ? 560 : Math.floor(bodyWidth * SIDE_PANEL_MAX_SHARE)}
                  panels={{
                    chat: (
                      <CanvasChatPanel
                        work={work}
                        pageId={page.id}
                        readOnly={readOnly}
                        preferredThreadId={chatThreadId}
                        onActiveThreadChange={onActiveThreadChange}
                      />
                    ),
                    layers: (
                      <>
                        <CanvasPagesSection
                          work={work}
                          pageId={page.id}
                          onSelect={(id) => void selectPage(id)}
                          onRenameDone={() => viewportElement()?.focus({ preventScroll: true })}
                        />
                        <CanvasLayersPanel className="flex-1" />
                      </>
                    ),
                    comments: <CanvasCommentsPanel className="flex-1" />,
                  }}
                />
                <CanvasEditorSurface
                  inspector={inspectorOpen}
                  zoomInHeader
                  overlay={
                    <SteerAgentInput
                      threadRef={steerThreadRef}
                      placeholder={t("chat:steerAgentPlaceholder")}
                      className="rounded-xl border border-border bg-popover p-1.5 shadow-lg/5"
                    />
                  }
                />
                <CanvasCentreKeeper
                  inspectorShown={inspectorOpen && !uiHidden}
                  viewportElement={viewportElement}
                />
              </div>
            </CanvasEditorProvider>
          )}
          {work && (
            <CanvasWorkRenameDialog
              workId={work.id}
              title={work.title}
              open={renamingWork}
              onOpenChange={setRenamingWork}
              reload={() => query.refetch()}
            />
          )}
          {organizing && work && (
            <CanvasResourceDialog
              title={t("workspace:canvasOrganize")}
              initial={{ title: work.title, folderId: work.folderId, projectId: work.projectId }}
              folders={foldersQuery.data?.folders ?? []}
              work
              onClose={() => setOrganizing(false)}
              onSave={async (fields) => {
                await ensureNativeApi().canvas.update({ id: workId, ...fields });
                await query.refetch();
              }}
            />
          )}
        </RouteSurface>
      </RouteInsetSurface>
    </div>
  );
}
