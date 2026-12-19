import { memo, useEffect, useMemo, useState, useId } from "react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@dak/client-runtime/state/runtime";
import { AuthFilesystemWriteScope, type EnvironmentId, type ScopedThreadRef } from "@dak/contracts";
import {
  buildProposedPlanMarkdownFilename,
  downloadPlanAsTextFile,
  normalizePlanMarkdownForExport,
  proposedPlanTitle,
  splitPlanMarkdownIntoSections,
  stripDisplayedPlanMarkdown,
} from "../../proposedPlan";
import ChatMarkdown from "../ChatMarkdown";
import { ChevronDownIcon, EllipsisIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { cn } from "~/lib/utils";
import { Badge } from "../ui/badge";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { projectEnvironment } from "~/state/projects";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useAtomCommand } from "~/state/use-atom-command";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";

const EMPTY_EXPANDED_SECTIONS: ReadonlySet<number> = new Set();

export const ProposedPlanCard = memo(function ProposedPlanCard({
  planMarkdown,
  environmentId,
  threadRef,
  cwd,
  workspaceRoot,
  // Present only on the latest actionable plan: deciding here sends the
  // follow-up turn immediately instead of making the user retype it.
  onApproveAndExecute,
  onRequestChanges,
}: {
  planMarkdown: string;
  environmentId: EnvironmentId;
  threadRef?: ScopedThreadRef | undefined;
  cwd: string | undefined;
  workspaceRoot: string | undefined;
  onApproveAndExecute?: (() => Promise<void> | void) | undefined;
  onRequestChanges?: (() => void) | undefined;
}) {
  // Every section starts folded; readers open the parts they want to review.
  const [expandedSections, setExpandedSections] = useState<ReadonlySet<number>>(
    EMPTY_EXPANDED_SECTIONS,
  );
  const [isApproving, setIsApproving] = useState(false);
  const canWriteFiles = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const [isSaveDialogOpen, setIsSaveDialogOpen] = useState(false);
  const [savePath, setSavePath] = useState("");
  const [isSavingToWorkspace, setIsSavingToWorkspace] = useState(false);
  const writeProjectFile = useAtomCommand(projectEnvironment.writeFile, {
    reportFailure: false,
  });
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: "plan",
    onError: (error) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Could not copy plan",
          description: error instanceof Error ? error.message : "An error occurred while copying.",
        }),
      );
    },
  });
  const savePathInputId = useId();
  const title = proposedPlanTitle(planMarkdown) ?? "Proposed plan";
  const { preamble, sections } = useMemo(
    () => splitPlanMarkdownIntoSections(stripDisplayedPlanMarkdown(planMarkdown)),
    [planMarkdown],
  );
  useEffect(() => {
    setExpandedSections(EMPTY_EXPANDED_SECTIONS);
  }, [planMarkdown]);
  const downloadFilename = buildProposedPlanMarkdownFilename(planMarkdown);
  const saveContents = normalizePlanMarkdownForExport(planMarkdown);

  const toggleSection = (index: number) => {
    setExpandedSections((current) => {
      const next = new Set(current);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  };

  const handleApproveAndExecute = () => {
    if (!onApproveAndExecute || isApproving) return;
    setIsApproving(true);
    void Promise.resolve(onApproveAndExecute()).finally(() => {
      setIsApproving(false);
    });
  };

  const handleDownload = () => {
    downloadPlanAsTextFile(downloadFilename, saveContents);
  };

  const handleCopyPlan = () => {
    copyToClipboard(saveContents);
  };

  const openSaveDialog = () => {
    if (!canWriteFiles) return;
    if (!workspaceRoot) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: "Workspace path is unavailable",
          description: "This thread does not have a workspace path to save into.",
        }),
      );
      return;
    }
    setSavePath((existing) => (existing.length > 0 ? existing : downloadFilename));
    setIsSaveDialogOpen(true);
  };

  const handleSaveToWorkspace = () => {
    const relativePath = savePath.trim();
    if (!workspaceRoot || !readEnvironmentScope(environmentId, AuthFilesystemWriteScope)) {
      return;
    }
    if (!relativePath) {
      toastManager.add({
        type: "warning",
        title: "Enter a workspace path",
      });
      return;
    }

    setIsSavingToWorkspace(true);
    void (async () => {
      const result = await writeProjectFile({
        environmentId,
        input: {
          cwd: workspaceRoot,
          relativePath,
          contents: saveContents,
        },
      });
      setIsSavingToWorkspace(false);
      if (result._tag === "Success") {
        setIsSaveDialogOpen(false);
        toastManager.add({
          type: "success",
          title: "Plan saved to workspace",
          description: result.value.relativePath,
        });
        return;
      }
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not save plan",
            description: error instanceof Error ? error.message : "An error occurred while saving.",
          }),
        );
      }
    })();
  };

  return (
    <div className="rounded-3xl border border-border/80 bg-card/70 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Badge variant="secondary">Plan</Badge>
          {/* Same heading level as the message author headings in the timeline,
              so a plan's own headings nest beneath it in the outline. */}
          <h3 className="truncate text-sm font-medium text-foreground">{title}</h3>
        </div>
        <Menu>
          <MenuTrigger
            render={<Button aria-label="Plan actions" size="icon-xs" variant="outline" />}
          >
            <EllipsisIcon aria-hidden="true" className="size-4" />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={handleCopyPlan}>
              {isCopied ? "Copied!" : "Copy to clipboard"}
            </MenuItem>
            <MenuItem onClick={handleDownload}>Download as markdown</MenuItem>
            <MenuItem
              onClick={openSaveDialog}
              disabled={!canWriteFiles || !workspaceRoot || isSavingToWorkspace}
            >
              Save to workspace
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
      <div className="mt-4">
        {preamble.length > 0 ? (
          <ChatMarkdown
            text={preamble}
            cwd={cwd}
            environmentId={environmentId}
            threadRef={threadRef}
            isStreaming={false}
            headingLevelOffset={3}
          />
        ) : null}
        {sections.length > 0 ? (
          <>
            <div className="flex items-center justify-end gap-1">
              <Button
                size="xs"
                variant="ghost"
                data-scroll-anchor-ignore
                onClick={() =>
                  setExpandedSections(new Set(sections.map((_, index) => index)))
                }
              >
                Expand all
              </Button>
              <Button
                size="xs"
                variant="ghost"
                data-scroll-anchor-ignore
                onClick={() => setExpandedSections(EMPTY_EXPANDED_SECTIONS)}
              >
                Collapse all
              </Button>
            </div>
            <div className="mt-1 divide-y divide-border/60">
              {sections.map((section, index) => {
                const expanded = expandedSections.has(index);
                return (
                  <div key={`${index}:${section.heading}`}>
                    <button
                      type="button"
                      className="flex w-full cursor-pointer items-center gap-2 rounded-md py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      aria-expanded={expanded}
                      data-scroll-anchor-ignore
                      onClick={() => toggleSection(index)}
                    >
                      <ChevronDownIcon
                        aria-hidden="true"
                        className={cn(
                          "size-4 shrink-0 text-muted-foreground transition-transform",
                          !expanded && "-rotate-90",
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                        {section.heading}
                      </span>
                    </button>
                    {expanded && section.body.length > 0 ? (
                      <div className="pb-3 pl-6">
                        <ChatMarkdown
                          text={section.body}
                          cwd={cwd}
                          environmentId={environmentId}
                          threadRef={threadRef}
                          isStreaming={false}
                          headingLevelOffset={3}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
      {onApproveAndExecute || onRequestChanges ? (
        <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-border/60 pt-4">
          {onRequestChanges ? (
            <Button
              variant="outline"
              size="sm"
              data-scroll-anchor-ignore
              disabled={isApproving}
              onClick={onRequestChanges}
            >
              Request changes
            </Button>
          ) : null}
          {onApproveAndExecute ? (
            <Button
              size="sm"
              data-scroll-anchor-ignore
              disabled={isApproving}
              onClick={handleApproveAndExecute}
            >
              {isApproving ? "Sending..." : "Approve and execute"}
            </Button>
          ) : null}
        </div>
      ) : null}

      <Dialog
        open={isSaveDialogOpen}
        onOpenChange={(open) => {
          if (!isSavingToWorkspace) {
            setIsSaveDialogOpen(open);
          }
        }}
      >
        <DialogPopup className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Save plan to workspace</DialogTitle>
            <DialogDescription>
              Enter a path relative to <code>{workspaceRoot ?? "the workspace"}</code>.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <label htmlFor={savePathInputId} className="grid gap-1.5">
              <span className="text-xs font-medium text-foreground">Workspace path</span>
              <Input
                id={savePathInputId}
                value={savePath}
                onChange={(event) => setSavePath(event.target.value)}
                placeholder={downloadFilename}
                spellCheck={false}
                disabled={isSavingToWorkspace}
              />
            </label>
          </DialogPanel>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsSaveDialogOpen(false)}
              disabled={isSavingToWorkspace}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={() => void handleSaveToWorkspace()}
              disabled={!canWriteFiles || isSavingToWorkspace}
            >
              {isSavingToWorkspace ? "Saving..." : "Save"}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
});
