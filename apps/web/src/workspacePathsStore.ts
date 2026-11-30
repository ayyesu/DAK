// FILE: workspacePathsStore.ts
// Purpose: Minimal DAK shim for workspace path state used by copied canvas editor.
// Layer: Web UI state

import { create } from "zustand";

export interface ServerWorkspacePaths {
  homeDir?: string | null;
  chatWorkspaceRoot?: string | null;
  studioWorkspaceRoot?: string | null;
  groupsWorkspaceRoot?: string | null;
}

interface WorkspacePathsStoreState extends Required<ServerWorkspacePaths> {
  setHomeDir: (homeDir: string | null | undefined) => void;
  setChatWorkspaceRoot: (chatWorkspaceRoot: string | null | undefined) => void;
  setStudioWorkspaceRoot: (studioWorkspaceRoot: string | null | undefined) => void;
  setGroupsWorkspaceRoot: (groupsWorkspaceRoot: string | null | undefined) => void;
  setServerWorkspacePaths: (paths: ServerWorkspacePaths) => void;
}

const normalize = (value: string | null | undefined) => {
  if (value === undefined) return undefined;
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
};

export const useWorkspacePathsStore = create<WorkspacePathsStoreState>((set) => ({
  homeDir: null,
  chatWorkspaceRoot: null,
  studioWorkspaceRoot: null,
  groupsWorkspaceRoot: null,
  setHomeDir: (homeDir) =>
    set((state) => {
      const next = normalize(homeDir);
      return next === undefined || next === state.homeDir ? state : { homeDir: next };
    }),
  setChatWorkspaceRoot: (chatWorkspaceRoot) =>
    set((state) => {
      const next = normalize(chatWorkspaceRoot);
      return next === undefined || next === state.chatWorkspaceRoot
        ? state
        : { chatWorkspaceRoot: next };
    }),
  setStudioWorkspaceRoot: (studioWorkspaceRoot) =>
    set((state) => {
      const next = normalize(studioWorkspaceRoot);
      return next === undefined || next === state.studioWorkspaceRoot
        ? state
        : { studioWorkspaceRoot: next };
    }),
  setGroupsWorkspaceRoot: (groupsWorkspaceRoot) =>
    set((state) => {
      const next = normalize(groupsWorkspaceRoot);
      return next === undefined || next === state.groupsWorkspaceRoot
        ? state
        : { groupsWorkspaceRoot: next };
    }),
  setServerWorkspacePaths: (paths) =>
    set((state) => {
      const next: Partial<WorkspacePathsStoreState> = {};
      const homeDir = normalize(paths.homeDir);
      const chatWorkspaceRoot = normalize(paths.chatWorkspaceRoot);
      const studioWorkspaceRoot = normalize(paths.studioWorkspaceRoot);
      const groupsWorkspaceRoot = normalize(paths.groupsWorkspaceRoot);
      if (homeDir !== undefined && homeDir !== state.homeDir) next.homeDir = homeDir;
      if (chatWorkspaceRoot !== undefined && chatWorkspaceRoot !== state.chatWorkspaceRoot)
        next.chatWorkspaceRoot = chatWorkspaceRoot;
      if (studioWorkspaceRoot !== undefined && studioWorkspaceRoot !== state.studioWorkspaceRoot)
        next.studioWorkspaceRoot = studioWorkspaceRoot;
      if (groupsWorkspaceRoot !== undefined && groupsWorkspaceRoot !== state.groupsWorkspaceRoot)
        next.groupsWorkspaceRoot = groupsWorkspaceRoot;
      return Object.keys(next).length > 0 ? next : state;
    }),
}));
