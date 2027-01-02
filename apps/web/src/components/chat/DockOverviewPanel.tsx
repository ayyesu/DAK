import {
  EditorId,
  type EnvironmentId,
  type ProjectScript,
  type ResolvedKeybindingsConfig,
  type ScopedThreadRef,
} from "@dak/contracts";
import { scopeThreadRef } from "@dak/client-runtime/environment";
import { FlagIcon, FolderIcon, GitBranchIcon, MonitorIcon, SquareTerminalIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useDakProjectFileScripts } from "../../hooks/useDakProjectFileScripts";
import { useEnvironmentMachines } from "../../state/environments";
import { useProject, useThreadShell, useThreadShells } from "../../state/entities";
import { useRightPanelStore } from "../../rightPanelStore";
import { ProjectFavicon } from "../ProjectFavicon";
import ProjectScriptsControl, {
  type NewProjectScriptInput,
  type ProjectScriptActionResult,
} from "../ProjectScriptsControl";
import { PullRequestGlyph } from "~/components/pullRequest/pullRequestIcons";
import { resolveSidebarThreadStatus } from "../Sidebar.logic";
import { OpenInPicker } from "./OpenInPicker";

const AGENT_STATUS_LABELS = {
  approval: "Approval needed",
  input: "Input needed",
  failed: "Failed",
  limited: "Usage limit",
  working: "Working",
  waiting: "Waiting on background work",
  ready: "Finished",
} as const;

function Section({
  title,
  icon,
  children,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="border-b border-border/60 px-5 py-4">
      <div className="mb-3 flex items-center gap-2 text-muted-foreground">
        {icon}
        <h3 className="font-mono text-2xs font-semibold tracking-widest uppercase">{title}</h3>
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-sm font-medium text-foreground">{children}</dd>
    </>
  );
}

function formatSeconds(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`;
}

function basenameOf(path: string): string {
  const trimmed = path.replace(/[/\\]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

export interface DockOverviewPanelProps {
  threadRef: ScopedThreadRef;
  gitCwd: string | null;
  keybindings: ResolvedKeybindingsConfig;
  availableEditors: ReadonlyArray<EditorId>;
  showOpenInPicker: boolean;
  activeProjectScripts: ReadonlyArray<ProjectScript> | undefined;
  preferredScriptId: string | null;
  onRunProjectScript: (script: ProjectScript) => void;
  onAddProjectScript: (input: NewProjectScriptInput) => Promise<ProjectScriptActionResult>;
  onUpdateProjectScript: (
    scriptId: string,
    input: NewProjectScriptInput,
  ) => Promise<ProjectScriptActionResult>;
  onDeleteProjectScript: (scriptId: string) => Promise<ProjectScriptActionResult>;
  onOpenThread: (threadId: ScopedThreadRef) => void;
}

/**
 * The dock's Overview tab: goal progress, workspace facts, the linked pull
 * request, project scripts and live subagents — each section only when its
 * data exists, so the tab never shows invented state.
 */
export function DockOverviewPanel(props: DockOverviewPanelProps) {
  const shell = useThreadShell(props.threadRef);
  const project = useProject(
    shell ? { environmentId: shell.environmentId, projectId: shell.projectId } : null,
  );
  const machines = useEnvironmentMachines();
  const allThreads = useThreadShells();
  const fileScripts = useDakProjectFileScripts(
    props.threadRef.environmentId,
    props.activeProjectScripts ? props.gitCwd : null,
  );

  if (!shell) return null;

  const goal = shell.goal;
  const goalPercent =
    goal?.tokensUsed !== undefined && goal.tokenBudget
      ? Math.min(100, Math.round((goal.tokensUsed / goal.tokenBudget) * 100))
      : null;
  const pullRequest = shell.linkedPullRequest ?? shell.branchPullRequest ?? null;
  const machine = machines.get(shell.environmentId);
  const worktree = shell.worktreePath ? basenameOf(shell.worktreePath) : null;
  const subagents = allThreads.filter(
    (thread) =>
      thread.lineage.parentThreadId === shell.id &&
      thread.lineage.relationshipToParent === "subagent",
  );

  const openPullRequest = () => {
    if (!pullRequest) return;
    useRightPanelStore.getState().openPullRequest(props.threadRef, {
      projectId: pullRequest.projectId,
      repository: pullRequest.repository,
      number: pullRequest.number,
      url: pullRequest.url,
    });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-4" data-dock-overview="true">
      {goal ? (
        <Section title="Goal" icon={<FlagIcon aria-hidden className="size-3.5" />}>
          <p className="text-sm font-semibold text-foreground">{goal.objective}</p>
          {goalPercent !== null ? (
            <div
              className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuenow={goalPercent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Goal token usage"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{ width: `${goalPercent}%` }}
              />
            </div>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">
            {[
              goalPercent !== null ? `${goalPercent}% of token budget` : null,
              goal.timeUsedSeconds !== undefined ? formatSeconds(goal.timeUsedSeconds) : null,
              goal.checks !== undefined ? `${goal.checks} unmet checks` : null,
              `Status: ${goal.status}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </Section>
      ) : null}

      <Section title="Workspace" icon={<FolderIcon aria-hidden className="size-3.5" />}>
        <dl className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
          {project ? (
            <Row label="Project">
              <span className="inline-flex items-center gap-1.5">
                <ProjectFavicon project={project} className="size-4 shrink-0" />
                {project.title}
              </span>
            </Row>
          ) : null}
          {shell.branch ? (
            <Row label="Branch">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <GitBranchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate font-mono text-xs">{shell.branch}</span>
              </span>
            </Row>
          ) : null}
          {worktree ? <Row label="Worktree">{worktree}</Row> : null}
          {machine ? (
            <Row label="Machine">
              <span className="inline-flex items-center gap-1.5">
                <MonitorIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                {machine}
              </span>
            </Row>
          ) : null}
          {props.showOpenInPicker ? (
            <Row label="Open in">
              <OpenInPicker
                keybindings={props.keybindings}
                environmentId={props.threadRef.environmentId as EnvironmentId}
                availableEditors={props.availableEditors}
                openInCwd={props.gitCwd}
                displayMode="panel"
              />
            </Row>
          ) : null}
        </dl>
      </Section>

      {pullRequest ? (
        <Section
          title={`Pull request #${pullRequest.number}`}
          icon={<PullRequestGlyph.pullRequest />}
        >
          <dl className="grid grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2">
            <Row label="Repository">{pullRequest.repository}</Row>
            <Row label="Pull request">
              <button
                type="button"
                onClick={openPullRequest}
                className="cursor-pointer font-medium text-primary hover:underline"
              >
                #{pullRequest.number} — open details
              </button>
            </Row>
          </dl>
        </Section>
      ) : null}

      {props.activeProjectScripts ? (
        <Section
          title="Project scripts"
          icon={<SquareTerminalIcon aria-hidden className="size-3.5" />}
        >
          <ProjectScriptsControl
            environmentId={props.threadRef.environmentId}
            displayMode="panel"
            scripts={props.activeProjectScripts}
            fileScripts={fileScripts}
            preferredScriptId={props.preferredScriptId}
            onRunScript={props.onRunProjectScript}
            onAddScript={props.onAddProjectScript}
            onUpdateScript={props.onUpdateProjectScript}
            onDeleteScript={props.onDeleteProjectScript}
          />
        </Section>
      ) : null}

      {subagents.length > 0 ? (
        <Section title="Agents" icon={<MonitorIcon aria-hidden className="size-3.5" />}>
          <ul className="flex flex-col gap-1">
            {subagents.map((agent) => (
              <li key={agent.id}>
                <button
                  type="button"
                  onClick={() => props.onOpenThread(scopeThreadRef(agent.environmentId, agent.id))}
                  className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-muted/60"
                >
                  <span className="grid size-6 shrink-0 place-items-center rounded-md bg-primary/15 text-2xs font-bold text-primary">
                    {agent.title.trim().charAt(0).toUpperCase() || "A"}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                    {agent.title}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {AGENT_STATUS_LABELS[resolveSidebarThreadStatus(agent)]}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
