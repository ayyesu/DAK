import type { EnvironmentId, ThreadId } from "@dak/contracts";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import ChatView from "../ChatView";

type SidechatPane = {
  id?: string;
  threadId?: string | null;
  environmentId?: EnvironmentId | null;
  kind?: string;
};

/** Embeds the DAK chat surface as the canvas dock's side chat. */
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
  const environmentId =
    pane?.environmentId ?? (appAtomRegistry.get(primaryEnvironmentIdAtom) as EnvironmentId | null);
  if (!pane?.threadId) {
    return <p className="p-4 text-sm text-muted-foreground">No side chat selected.</p>;
  }
  if (!threadExists || !environmentId) {
    return (
      <p className="p-4 text-sm text-muted-foreground" role="status">
        Loading side chat.
      </p>
    );
  }
  return (
    <div className="h-full min-h-0 overflow-hidden">
      <ChatView
        environmentId={environmentId}
        threadId={pane.threadId as ThreadId}
        routeKind="server"
        // The canvas owns the window's title bar; the chat is a panel inside it.
        embedded
      />
    </div>
  );
}

export function useSidechatDockPanePruning(_input: unknown): void {
  // DAK's canvas dock manages pane lifetime in its own store; nothing to prune here.
}
