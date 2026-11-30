import type { ProjectId, ScopedThreadRef } from "@dak/contracts";
import { useMemo } from "react";

import { useRightPanelStore } from "~/rightPanelStore";
import { canvasEnvironment } from "~/state/canvas";
import { useEnvironmentQuery } from "~/state/query";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";

export interface CanvasDesignPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  threadRef: ScopedThreadRef;
  projectId: ProjectId;
  projectName: string;
}

/** Chooses a design in the active project and opens it beside the thread. */
export function CanvasDesignPicker({
  open,
  onOpenChange,
  threadRef,
  projectId,
  projectName,
}: CanvasDesignPickerProps) {
  const query = useEnvironmentQuery(
    useMemo(
      () =>
        canvasEnvironment.list({
          environmentId: threadRef.environmentId,
          input: { projectId, limit: 100 },
        }),
      [projectId, threadRef.environmentId],
    ),
  );
  const works = query.data?.works ?? [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Open a design in {projectName}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {works.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>No designs yet</EmptyTitle>
                <EmptyDescription>
                  Ask the agent to create one, then open it from here.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="flex flex-col gap-1">
              {works.map((work) => (
                <button
                  key={work.id}
                  type="button"
                  className="rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                  onClick={() => {
                    useRightPanelStore.getState().openCanvas(threadRef, {
                      documentId: work.id,
                      projectId,
                      title: work.title,
                    });
                    onOpenChange(false);
                  }}
                >
                  {work.title}
                </button>
              ))}
            </div>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
