import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type CanvasWork,
  type ModelSelection,
  type ProjectId,
  type ThreadId,
} from "@dak/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { getProviderInstanceOptions, resolveNewChatDefault, useAppSettings } from "~/appSettings";
import { useTranslation } from "~/i18n";
import { ensureHomeChatProject } from "~/lib/chatProjects";
import {
  resolveNewThreadRuntimeMode,
  resolvePreferredComposerModelSelection,
  useComposerDraftStore,
} from "~/lib/canvasComposerShim";
import { canvasThreadRef } from "~/lib/canvasThreadRef";
import { createDraftThread } from "~/lib/draftThreadCreate";
import { ChevronDownIcon, PlusSignIcon, Tick02Icon } from "~/lib/icons";
import { ensureNativeApi } from "~/nativeApi";
import { useRightPanelStore } from "~/rightPanelStore";
import { useStore } from "~/store";
import { createSidebarThreadSummariesSelector } from "~/storeSelectors";
import { useWorkspacePathsStore } from "~/workspacePathsStore";
import { ComposerPickerMenuPopup } from "../chat/ComposerPickerMenuPopup";
import { SidechatDockPane } from "../chat/SidechatDockPane";
import { useCanvasSidechatStore } from "./canvasSidechatStore";
import { resolveCanvasChatThread } from "./canvasChatThread";
import { useAgentActivity } from "./canvasStores";
import { CanvasAgentIndicator } from "./editor/CanvasAgentActivity";
import { Button } from "../ui/button";
import { IconButton } from "../ui/icon-button";
import { Menu, MenuItem, MenuTrigger } from "../ui/menu";

/**
 * The full-size canvas keeps a real chat beside it. The chat is a normal durable thread; the
 * canvas only remembers which one is shown (in its dock state) and links it to the page.
 */
export function CanvasChatPanel({
  work,
  pageId,
  readOnly,
  preferredThreadId,
  onActiveThreadChange,
}: {
  work: CanvasWork;
  pageId: string;
  readOnly: boolean;
  preferredThreadId: ThreadId | undefined;
  onActiveThreadChange: (threadId: ThreadId | null) => void;
}) {
  const { t } = useTranslation();
  const { settings } = useAppSettings();
  const hostId = work.id;
  const ref = useMemo(() => canvasThreadRef(hostId), [hostId]);
  const summaries = useStore(useMemo(() => createSidebarThreadSummariesSelector(), []));
  const hydrated = useStore((state) => state.threadsHydrated);
  const drafts = useComposerDraftStore((state) => state.draftThreadsByThreadKey);
  const existing = useMemo(
    () =>
      new Set<ThreadId>([
        ...summaries.map((thread) => thread.id as ThreadId),
        ...Object.keys(drafts).map((key) => key.slice(key.indexOf(":") + 1) as ThreadId),
      ]),
    [drafts, summaries],
  );
  const linked = work.chats
    .filter((chat) => existing.has(chat.threadId))
    .toSorted((a, b) => b.usedAt.localeCompare(a.usedAt));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const creating = useRef(false);
  const initialized = useRef(false);
  const rememberedThread = useCanvasSidechatStore((state) => state.threadByHost[hostId]);
  // The thread this design was opened from wins over the remembered one, from
  // the first render: otherwise the bind effect below links the design to the
  // remembered (other) thread before init gets to correct it.
  const activeThread = resolveCanvasChatThread({
    preferredThreadId,
    rememberedThreadId: rememberedThread,
    existingThreadIds: existing,
    linkedThreadIds: linked.map((chat) => chat.threadId),
    threadsHydrated: hydrated,
  });
  const activeExists = activeThread !== null && existing.has(activeThread);
  useEffect(
    () => onActiveThreadChange(activeExists ? activeThread : null),
    [activeExists, activeThread, onActiveThreadChange],
  );
  const selectChat = (threadId: ThreadId) => {
    useCanvasSidechatStore.getState().setThread(hostId, threadId);
    if (ref) useRightPanelStore.getState().show(ref);
  };
  const create = async () => {
    if (creating.current || readOnly) return;
    creating.current = true;
    setBusy(true);
    setError(null);
    try {
      const state = useStore.getState();
      const associated = state.projects.find((project) => project.id === work.projectId);
      const projectId =
        associated?.id ?? (await ensureHomeChatProject(useWorkspacePathsStore.getState()));
      if (!projectId) throw new Error(t("workspace:canvasChatUnavailable"));
      const scopedProjectId = projectId as ProjectId;
      const draft = useComposerDraftStore.getState();
      const modelSelection = resolvePreferredComposerModelSelection({
        draft: {
          modelSelectionByProvider: draft.stickyModelSelectionByProvider,
          activeProvider: draft.stickyActiveProvider,
        },
        threadModelSelection: null,
        projectModelSelection: (associated?.defaultModelSelection as ModelSelection | null) ?? null,
        newChatDefault: resolveNewChatDefault(settings),
        resolveProviderForInstanceId: (id) =>
          getProviderInstanceOptions(settings).find((instance) => instance.instanceId === id)
            ?.provider,
      }) as ModelSelection | null;
      const threadId = createDraftThread({
        projectId: scopedProjectId,
        prompt: "",
        modelSelection: modelSelection ?? undefined,
        runtimeMode: resolveNewThreadRuntimeMode(),
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        envMode: "local",
      });
      selectChat(threadId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("workspace:canvasChatUnavailable"));
    } finally {
      creating.current = false;
      setBusy(false);
    }
  };
  const createRef = useRef(create);
  createRef.current = create;
  useEffect(() => {
    if (!hydrated || initialized.current || readOnly) return;
    // Threads are hydrated, so a preferred thread missing from `existing` is
    // gone or foreign: fall through to the remembered/linked chat. A present
    // preferred thread is selected (and remembered) before anything else.
    initialized.current = true;
    if (preferredThreadId && existing.has(preferredThreadId)) return selectChat(preferredThreadId);
    if (activeExists) return;
    const latest = linked[0]?.threadId;
    if (latest) selectChat(latest);
    else void createRef.current();
  });
  /**
   * The chat linked to this design. It stays mounted when the page changes (the agent being
   * followed to another page, say): the link follows the page in the background instead of
   * replacing the chat with "Linking…" and losing its composer and scroll.
   */
  const [ready, setReady] = useState<ThreadId | null>(null);
  const { threads: workingThreads } = useAgentActivity(work.id);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!activeThread || readOnly || !activeExists) return;
    let stale = false;
    setError(null);
    void ensureNativeApi()
      .canvas.bindChat({ workId: work.id, pageId, threadId: activeThread })
      .then(() => {
        if (!stale) setReady(activeThread);
      })
      .catch((cause: unknown) => {
        if (!stale)
          setError(cause instanceof Error ? cause.message : t("workspace:canvasChatUnavailable"));
      });
    return () => {
      stale = true;
    };
    // Agent edits change the work's chats and updatedAt; they must not rebind.
  }, [activeExists, activeThread, pageId, readOnly, retry, work.id, t]);

  if (readOnly)
    return (
      <p className="m-auto p-6 text-center text-ui-sm text-muted-foreground">
        {t("workspace:canvasArchivedChatHint")}
      </p>
    );
  const pane =
    activeThread && activeExists
      ? {
          id: `canvas-sidechat:${hostId}`,
          kind: "sidechat" as const,
          environmentId: ref?.environmentId ?? null,
          threadId: activeThread,
        }
      : null;
  const title = (id: ThreadId) =>
    summaries.find((thread) => thread.id === id)?.title || t("workspace:canvasNewChat");
  // Opened from a thread (dock expand, preview card): that thread is the
  // design's chat, full stop. Offering the switcher or a new chat here would
  // leave two threads able to drive the same canvas — the main thread behind
  // the design and whichever other thread the panel was switched to — which
  // is how duplicate designs and split context happen. The switcher remains
  // for designs opened from the library, which have no originating thread.
  const fixedToOpeningThread = preferredThreadId !== undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* The 32px panel header: the chat switcher and a "+" for a new chat. */}
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border ps-1.5 pe-2">
        {fixedToOpeningThread ? (
          <span className="flex min-w-0 items-center gap-1.5 ps-1">
            <span className="truncate">
              {activeThread ? title(activeThread) : t("workspace:canvasChats")}
            </span>
            <CanvasAgentIndicator
              active={activeThread !== null && workingThreads.includes(activeThread)}
              scope="work"
            />
          </span>
        ) : (
          <>
            <Menu>
              <MenuTrigger render={<Button variant="ghost" size="xs" className="min-w-0" />}>
                <span className="truncate">
                  {activeThread ? title(activeThread) : t("workspace:canvasChats")}
                </span>
                <CanvasAgentIndicator
                  active={activeThread !== null && workingThreads.includes(activeThread)}
                  scope="work"
                />
                <ChevronDownIcon className="size-3" />
              </MenuTrigger>
              <ComposerPickerMenuPopup align="start">
                {linked.length === 0 && (
                  <MenuItem disabled>{t("workspace:canvasNoChats")}</MenuItem>
                )}
                {linked.map((chat) => {
                  const isActive = chat.threadId === activeThread;
                  return (
                    <MenuItem key={chat.threadId} onClick={() => selectChat(chat.threadId)}>
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="truncate">{title(chat.threadId)}</span>
                        <CanvasAgentIndicator
                          active={workingThreads.includes(chat.threadId)}
                          scope="work"
                        />
                        {isActive ? (
                          <Tick02Icon className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : null}
                      </span>
                    </MenuItem>
                  );
                })}
              </ComposerPickerMenuPopup>
            </Menu>
            <IconButton
              className="ms-auto -me-1"
              disabled={busy}
              label={t("workspace:canvasNewChat")}
              tooltip={t("workspace:canvasNewChat")}
              onClick={() => void create()}
            >
              <PlusSignIcon />
            </IconButton>
          </>
        )}
      </div>
      {pane && ready === pane.threadId ? (
        <>
          {/* A failed re-bind (page switch) must not replace a working chat: the pane stays
              mounted and usable, with the error and its retry above it. */}
          {error ? (
            <div
              className="flex items-center gap-2 border-b border-border px-3 py-1.5 text-ui-sm text-destructive"
              role="alert"
            >
              <p className="min-w-0 flex-1 truncate">{error}</p>
              <Button variant="outline" size="xs" onClick={() => setRetry((value) => value + 1)}>
                {t("workspace:designRetry")}
              </Button>
            </div>
          ) : null}
          {/* The pane fills the room under the thread bar, not the whole panel: its `h-full`
              would otherwise overflow by the bar's height and push the composer out of view. */}
          <div className="min-h-0 flex-1 overflow-hidden">
            <SidechatDockPane
              pane={pane}
              runtimeMode="live"
              isFocusedPane
              threadExists={pane.threadId !== null && existing.has(pane.threadId)}
            />
          </div>
        </>
      ) : error ? (
        <div className="space-y-3 p-4 text-ui-sm text-destructive" role="alert">
          <p>{error}</p>
          <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>
            {t("workspace:designRetry")}
          </Button>
        </div>
      ) : (
        // Distinguish "waiting for the thread list" from "linking this chat to the page": a
        // stuck bind should read as a linking problem, not as an endless load spinner.
        <p className="p-4 text-ui-sm text-muted-foreground" role="status">
          {pane ? t("workspace:canvasChatLinking") : t("workspace:designLoading")}
        </p>
      )}
    </div>
  );
}
