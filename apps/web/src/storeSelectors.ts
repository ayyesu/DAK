// FILE: storeSelectors.ts
// Purpose: Minimal DAK compatibility selectors for copied canvas editor.
// Layer: Web UI state selectors

import type { AppState, SidebarThreadSummary } from "./store";

export function createSidebarThreadSummariesSelector(): (
  state: AppState,
) => readonly SidebarThreadSummary[] {
  let previousThreadIds: readonly string[] | undefined;
  let previousSummaryById: Record<string, SidebarThreadSummary> | undefined;
  let previous: readonly SidebarThreadSummary[] = [];
  return (state) => {
    const threadIds = state.threadIds ?? [];
    const summaryById = state.sidebarThreadSummaryById ?? {};
    if (threadIds === previousThreadIds && summaryById === previousSummaryById) return previous;
    previousThreadIds = threadIds;
    previousSummaryById = summaryById;
    previous = threadIds.flatMap((id) => {
      const summary = summaryById[id];
      return summary ? [summary] : [];
    });
    return previous;
  };
}
