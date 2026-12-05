import { create } from "zustand";
import { useCallback, useMemo, useState } from "react";

import {
  canCreateProjectInEnvironment,
  findExistingAddProject,
  getAddProjectInitialQuery,
  getCloneDestinationPath,
  getCloneDirectoryName,
  normalizePastedCloneUrl,
  resolveAddProjectPath,
} from "@dak/client-runtime/operations/projects";
import { scopeProjectRef } from "@dak/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@dak/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  type EnvironmentId,
} from "@dak/contracts";

import { useNewProject } from "~/hooks/useNewProject";
import { stackedThreadToast, toastManager } from "~/components/ui/toast";
import { inferProjectTitleFromPath, resolveProjectPathForDispatch } from "~/lib/projectPaths";
import { newProjectId } from "~/lib/utils";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { useProjects, waitForProject } from "~/state/entities";
import { projectEnvironment } from "~/state/projects";
import { readEnvironmentScope } from "~/state/session";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { useAtomCommand } from "~/state/use-atom-command";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogDescription,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";

/**
 * The one place projects are created from: a name-only new repo, an existing
 * folder, or a clone — instead of three modes hidden inside the command
 * palette's search box. Entry points (sidebar empty state, no-projects hero,
 * draft picker) open it through this store; the palette flows remain as the
 * advanced path.
 */
const useCreateProjectDialogStore = create<{ open: boolean; setOpen: (open: boolean) => void }>(
  (set) => ({
    open: false,
    setOpen: (open) => set({ open }),
  }),
);

export function openCreateProjectDialog() {
  useCreateProjectDialogStore.getState().setOpen(true);
}

type Preset = "new" | "folder" | "clone";

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : "An error occurred.";
}

export function CreateProjectDialogHost() {
  const open = useCreateProjectDialogStore((state) => state.open);
  const setOpen = useCreateProjectDialogStore((state) => state.setOpen);
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const createNewProject = useNewProject();
  const handleNewThread = useNewThreadHandler();
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const cloneRepository = useAtomCommand(sourceControlEnvironment.cloneRepository, {
    reportFailure: false,
  });
  const startProjectClone = useAtomCommand(sourceControlEnvironment.startProjectClone, {
    reportFailure: false,
  });

  const candidates = useMemo(
    () =>
      environments.filter((environment) =>
        canCreateProjectInEnvironment(environment.connection.phase),
      ),
    [environments],
  );
  const [preset, setPreset] = useState<Preset>("new");
  const [environmentId, setEnvironmentId] = useState<EnvironmentId | null>(null);
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [createFolder, setCreateFolder] = useState(false);
  const [cloneUrl, setCloneUrl] = useState("");
  const [destination, setDestination] = useState("");
  const [publishGithub, setPublishGithub] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected =
    candidates.find((environment) => environment.environmentId === environmentId) ??
    candidates.find((environment) => environment.environmentId === primaryEnvironmentId) ??
    candidates[0];
  const envId = selected?.environmentId;
  const platform = selected?.serverConfig?.environment.platform.os ?? "darwin";
  const baseDirectory = selected?.serverConfig?.settings.addProjectBaseDirectory || undefined;
  const githubConfigured = useMemo(() => {
    const hosts = (
      selected?.serverConfig?.settings as
        | { github?: { hosts?: Record<string, unknown> } }
        | undefined
    )?.github?.hosts;
    return hosts !== undefined && Object.keys(hosts).length > 0;
  }, [selected]);

  const recentPaths = useMemo(() => {
    if (!envId) return [];
    const seen = new Set<string>();
    return projects
      .filter((project) => project.environmentId === envId)
      .flatMap((project) => [project.workspaceRoot])
      .filter((root) => (seen.has(root) ? false : (seen.add(root), true)))
      .slice(0, 5);
  }, [envId, projects]);

  const close = useCallback(() => {
    setOpen(false);
    setError(null);
  }, [setOpen]);

  const fail = useCallback((message: string) => {
    setError(message);
  }, []);

  const openDraft = useCallback(
    async (environmentIdValue: EnvironmentId, projectId: string) => {
      const projectRef = scopeProjectRef(environmentIdValue, projectId as never);
      await waitForProject(projectRef, 3_000).catch(() => null);
      await handleNewThread(projectRef);
    },
    [handleNewThread],
  );

  const submitFolderPath = useCallback(
    async (rawPath: string, createIfMissing: boolean): Promise<boolean> => {
      if (!envId) return false;
      const resolved = resolveAddProjectPath({
        rawPath,
        platform,
      });
      if (!resolved.ok) {
        setError(resolved.error);
        return false;
      }
      const existing = findExistingAddProject({
        projects,
        environmentId: envId,
        path: resolved.path,
      });
      if (existing) {
        toastManager.add(
          stackedThreadToast({
            type: "success",
            title: "Project already added",
            description: existing.title,
          }),
        );
        await openDraft(envId, existing.id);
        return true;
      }
      if (!readEnvironmentScope(envId, AuthOrchestrationOperateScope)) {
        setError("This connection cannot add projects.");
        return false;
      }
      const projectId = newProjectId();
      const result = await createProject({
        environmentId: envId,
        input: {
          projectId,
          title: inferProjectTitleFromPath(resolved.path),
          workspaceRoot: resolved.path,
          createWorkspaceRootIfMissing: createIfMissing,
          defaultModelSelection: null,
        },
      });
      if (result._tag === "Failure") {
        if (!isAtomCommandInterrupted(result)) fail(errorMessage(squashAtomCommandFailure(result)));
        return false;
      }
      await openDraft(envId, projectId);
      return true;
    },
    [createProject, envId, fail, openDraft, platform, projects],
  );

  const submit = useCallback(async () => {
    if (!envId || busy) return;
    setError(null);
    setBusy(true);
    try {
      if (preset === "new") {
        if (!name.trim()) {
          setError("Enter a project name.");
          return;
        }
        const created = await createNewProject({
          environmentId: envId,
          name: name.trim(),
          github: publishGithub ? { account: null } : null,
        });
        if (created) close();
        return;
      }
      if (preset === "folder") {
        if (!path.trim()) {
          setError("Enter a folder path, or pick a recent project.");
          return;
        }
        if (await submitFolderPath(path, createFolder)) close();
        return;
      }
      // Clone
      const remoteUrl = normalizePastedCloneUrl(cloneUrl);
      if (!remoteUrl) {
        setError("Paste a repository URL, e.g. https://github.com/owner/repo");
        return;
      }
      if (
        !readEnvironmentScope(envId, AuthOrchestrationOperateScope) ||
        !readEnvironmentScope(envId, AuthSourceControlWriteScope)
      ) {
        setError("This connection cannot clone projects.");
        return;
      }
      const base = getAddProjectInitialQuery(baseDirectory);
      const rawDestination =
        destination.trim() || getCloneDestinationPath(base, getCloneDirectoryName(remoteUrl));
      const resolved = resolveAddProjectPath({ rawPath: rawDestination, platform });
      if (!resolved.ok) {
        setError(resolved.error);
        return;
      }
      const destinationPath = resolveProjectPathForDispatch(resolved.path, null);
      const tracking =
        selected?.serverConfig?.environment.capabilities.projectCloneTracking === true;
      if (!tracking) {
        const cloneResult = await cloneRepository({
          environmentId: envId,
          input: { remoteUrl, destinationPath },
        });
        if (cloneResult._tag === "Failure") {
          if (!isAtomCommandInterrupted(cloneResult))
            fail(errorMessage(squashAtomCommandFailure(cloneResult)));
          return;
        }
        if (await submitFolderPath(cloneResult.value.cwd, false)) close();
        return;
      }
      const projectId = newProjectId();
      const startResult = await startProjectClone({
        environmentId: envId,
        input: {
          projectId,
          title: inferProjectTitleFromPath(destinationPath),
          createdAt: new Date().toISOString(),
          remoteUrl,
          destinationPath,
        },
      });
      if (startResult._tag === "Failure") {
        if (!isAtomCommandInterrupted(startResult))
          fail(errorMessage(squashAtomCommandFailure(startResult)));
        return;
      }
      close();
      await openDraft(envId, projectId);
    } finally {
      setBusy(false);
    }
  }, [
    baseDirectory,
    busy,
    cloneRepository,
    cloneUrl,
    close,
    createFolder,
    createNewProject,
    destination,
    envId,
    fail,
    name,
    openDraft,
    path,
    platform,
    preset,
    publishGithub,
    selected,
    startProjectClone,
    submitFolderPath,
  ]);

  const presets: ReadonlyArray<{ value: Preset; label: string }> = [
    { value: "new", label: "New Git repo" },
    { value: "folder", label: "Use a folder" },
    { value: "clone", label: "Clone" },
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Create project</DialogTitle>
          <DialogDescription>
            Start from a new Git repository, a folder you already have, or a clone.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4">
            {candidates.length > 1 ? (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Environment">
                {candidates.map((environment) => (
                  <Button
                    key={environment.environmentId}
                    size="sm"
                    variant={environment.environmentId === envId ? "default" : "outline"}
                    onClick={() => setEnvironmentId(environment.environmentId)}
                  >
                    {environment.label}
                  </Button>
                ))}
              </div>
            ) : null}
            {candidates.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No connected environment can create projects yet. Connect one in Settings →
                Connections, then come back.
              </p>
            ) : (
              <>
                <div className="flex gap-1.5" role="group" aria-label="Project kind">
                  {presets.map((option) => (
                    <Button
                      key={option.value}
                      size="sm"
                      className="flex-1"
                      variant={preset === option.value ? "default" : "outline"}
                      onClick={() => setPreset(option.value)}
                    >
                      {option.label}
                    </Button>
                  ))}
                </div>

                {preset === "new" ? (
                  <div className="space-y-3">
                    <label className="block space-y-1.5 text-sm font-medium">
                      Project name
                      <Input
                        autoFocus
                        value={name}
                        onChange={(event) => setName(event.currentTarget.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void submit();
                        }}
                        placeholder="marketing-site"
                      />
                    </label>
                    <p className="text-xs text-muted-foreground">
                      Created as a Git repository in DAK's projects folder on {selected?.label}.
                    </p>
                    <label className="flex items-center justify-between gap-3 text-sm">
                      <span>
                        Create private repository on GitHub
                        {!githubConfigured ? (
                          <span className="block text-xs font-normal text-muted-foreground">
                            Connect GitHub in Settings → Source control first.
                          </span>
                        ) : null}
                      </span>
                      <Switch
                        checked={publishGithub}
                        onCheckedChange={(checked) => setPublishGithub(Boolean(checked))}
                        aria-label="Create private repository on GitHub"
                      />
                    </label>
                  </div>
                ) : null}

                {preset === "folder" ? (
                  <div className="space-y-3">
                    <label className="block space-y-1.5 text-sm font-medium">
                      Folder path
                      <Input
                        autoFocus
                        value={path}
                        onChange={(event) => setPath(event.currentTarget.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void submit();
                        }}
                        placeholder="~/Development/my-project"
                      />
                    </label>
                    {recentPaths.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {recentPaths.map((root) => (
                          <Button
                            key={root}
                            size="xs"
                            variant="outline"
                            onClick={() => setPath(root)}
                          >
                            {inferProjectTitleFromPath(root)}
                          </Button>
                        ))}
                      </div>
                    ) : null}
                    <label className="flex items-center gap-2 text-sm">
                      <Switch
                        checked={createFolder}
                        onCheckedChange={(checked) => setCreateFolder(Boolean(checked))}
                        aria-label="Create folder if it does not exist"
                      />
                      Create the folder if it does not exist
                    </label>
                  </div>
                ) : null}

                {preset === "clone" ? (
                  <div className="space-y-3">
                    <label className="block space-y-1.5 text-sm font-medium">
                      Repository URL
                      <Input
                        autoFocus
                        value={cloneUrl}
                        onChange={(event) => setCloneUrl(event.currentTarget.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") void submit();
                        }}
                        placeholder="https://github.com/owner/repo or owner/repo"
                      />
                    </label>
                    <label className="block space-y-1.5 text-sm font-medium">
                      Destination
                      <Input
                        value={destination}
                        onChange={(event) => setDestination(event.currentTarget.value)}
                        placeholder={getCloneDestinationPath(
                          getAddProjectInitialQuery(baseDirectory),
                          getCloneDirectoryName(cloneUrl),
                        )}
                      />
                    </label>
                  </div>
                ) : null}

                {error ? (
                  <p className="text-sm text-destructive" role="alert">
                    {error}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <p className="me-auto min-w-0 text-xs text-muted-foreground">
            New threads use {selected?.label ?? "this environment"}'s default model and workspace
            {preset === "new" ? " · Git repo with a first commit" : ""}.
          </p>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={busy || candidates.length === 0}>
            {busy ? "Creating…" : "Create project"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
