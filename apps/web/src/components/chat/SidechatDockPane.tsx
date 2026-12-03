import type { EnvironmentId, ThreadId } from "@dak/contracts";
import { useTranslation } from "~/i18n";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import ChatView from "../ChatView";

type SidechatPane = {
  id?: string;
  threadId?: string | null;
  environmentId?: EnvironmentId | null;
  kind?: string;
};

/**
 * Embeds the DAK chat surface as the canvas dock's side chat.
 *
 * The wrapper is a flex column because `ChatView`'s root sizes itself with `flex-1`; in a plain
 * block it collapsed to its header's height, and the composer (docked `absolute bottom-0` in that
 * root) landed on top of the title row. `embedded` drops the chat's own title bar, which the
 * canvas's panel header already provides.
 */
export function SidechatDockPane({
  pane,
  runtimeMode: _runtimeMode,
  isFocusedPane: _isFocusedPane = false,
  threadExists = true,
}: {
  pane?: SidechatPane;
  runtimeMode?: "live" | "preview";
  isFocusedPane?: boolean;
  threadExists?: boolean;
}) {
  const { t } = useTranslation();
  const environmentId =
    pane?.environmentId ?? (appAtomRegistry.get(primaryEnvironmentIdAtom) as EnvironmentId | null);
  if (!pane?.threadId) {
    return <p className="p-4 text-sm text-muted-foreground">{t("workspace:canvasNoSideChat")}</p>;
  }
  if (!threadExists || !environmentId) {
    return (
      <p className="p-4 text-sm text-muted-foreground" role="status">
        {t("workspace:canvasSideChatLoading")}
      </p>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ChatView
        environmentId={environmentId}
        threadId={pane.threadId as ThreadId}
        routeKind="server"
        embedded
      />
    </div>
  );
}

export function useSidechatDockPanePruning(_input: unknown): void {
  // DAK's canvas dock manages pane lifetime in its own store; nothing to prune here.
}
