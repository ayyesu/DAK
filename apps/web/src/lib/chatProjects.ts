// FILE: chatProjects.ts
// Purpose: Minimal DAK shim for resolving a home chat project for copied canvas editor.
// Layer: Web orchestration helper

import type { ProjectId } from "@dak/contracts";
import { readProjects } from "../state/entities";

export type ServerWorkspacePaths = {
  homeDir?: string | null;
  chatWorkspaceRoot?: string | null;
  studioWorkspaceRoot?: string | null;
  groupsWorkspaceRoot?: string | null;
};

export async function ensureHomeChatProject(
  _paths: ServerWorkspacePaths,
): Promise<ProjectId | null> {
  try {
    const projects = readProjects();
    const chat = projects.find((project: any) => project?.kind === "chat" || project?.isHomeChat);
    if (chat?.id) return chat.id as ProjectId;
    const first = projects[0] as any;
    if (first?.id) return first.id as ProjectId;
  } catch {
    // ignore
  }
  return null;
}

export function prewarmHomeChatProject(_paths: ServerWorkspacePaths): void {}

export function isHomeChatContainerProject(
  _project: unknown,
  _paths: ServerWorkspacePaths,
): boolean {
  return false;
}
