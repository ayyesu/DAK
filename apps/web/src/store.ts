// FILE: store.ts
// Purpose: Minimal DAK compatibility store shim for copied canvas editor.
// Layer: Web UI state

import { create } from "zustand";

export type ThreadId = string;
export type ProjectId = string;

export interface SidebarThreadSummary {
  id: ThreadId;
  projectId: ProjectId | null;
  title?: string | null;
  provider?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  archivedAt?: string | null;
  lastVisitedAt?: string | null;
  latestUserMessageAt?: string | null;
  isPinned?: boolean;
  parentThreadId?: ThreadId | null;
  snoozedUntil?: string | null;
  sidechatSourceThreadId?: ThreadId | null;
  modelSelection?: {
    provider?: string | null;
    model?: string | null;
    instanceId?: string | null;
  } | null;
  latestTurn?: { turnId?: string | null; status?: string | null } | null;
  session?: { status?: string | null } | null;
  [key: string]: unknown;
}

export interface ProjectLike {
  id: ProjectId;
  name?: string | null;
  remoteName?: string | null;
  kind?: string | null;
  cwd?: string | null;
  [key: string]: unknown;
}

export interface AppState {
  projects: ProjectLike[];
  threadIds: ThreadId[];
  threadsHydrated: boolean;
  sidebarThreadSummaryById: Record<string, SidebarThreadSummary>;
  threadShellById: Record<string, SidebarThreadSummary>;
  [key: string]: unknown;
}

const initialState: AppState = {
  projects: [],
  threadIds: [],
  threadsHydrated: true,
  sidebarThreadSummaryById: {},
  threadShellById: {},
};

export const useStore = create<AppState>(() => initialState);

export function StoreProvider({ children }: { children: any }) {
  return children;
}
