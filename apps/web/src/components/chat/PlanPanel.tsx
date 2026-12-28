import type { EnvironmentId, ScopedThreadRef } from "@dak/contracts";

import { ProposedPlanCard } from "./ProposedPlanCard";
import { Spinner } from "../ui/spinner";

/**
 * The thread's current proposed plan in the right panel, auto-opened while
 * the agent works on it (the same plan also renders inline in the
 * transcript). While a plan turn is still running and no plan artifact has
 * landed yet, the panel waits here so the work is visible from the start.
 */
export function PlanPanel({
  planMarkdown,
  environmentId,
  threadRef,
  cwd,
  workspaceRoot,
  onApproveAndExecute,
  onRequestChanges,
}: {
  planMarkdown: string | null;
  environmentId: EnvironmentId;
  threadRef?: ScopedThreadRef | undefined;
  cwd: string | undefined;
  workspaceRoot: string | undefined;
  onApproveAndExecute?: (() => Promise<void> | void) | undefined;
  onRequestChanges?: (() => void) | undefined;
}) {
  if (planMarkdown === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
        <Spinner aria-hidden="true" />
        <p className="text-sm text-muted-foreground">The agent is preparing the plan…</p>
      </div>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <ProposedPlanCard
        planMarkdown={planMarkdown}
        environmentId={environmentId}
        threadRef={threadRef}
        cwd={cwd}
        workspaceRoot={workspaceRoot}
        onApproveAndExecute={onApproveAndExecute}
        onRequestChanges={onRequestChanges}
      />
    </div>
  );
}
