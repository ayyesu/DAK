import type { ProjectId, ScopedThreadRef } from "@dak/contracts";
import { useMemo } from "react";

import { useTranslation } from "~/i18n";
import { useRightPanelStore } from "~/rightPanelStore";
import { canvasEnvironment } from "~/state/canvas";
import { useEnvironmentQuery } from "~/state/query";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Skeleton } from "../ui/skeleton";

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
  const { t } = useTranslation();
  // Nothing has arrived yet: say so, rather than claiming there are no designs.
  const loading = query.data === null && query.error === null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("workspace:canvasPickerTitle", { projectName })}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {loading ? (
            <div
              role="status"
              aria-label={t("workspace:designLoading")}
              className="flex flex-col gap-1"
            >
              {["1", "2", "3"].map((key) => (
                <Skeleton key={key} className="h-8 w-full rounded-md" />
              ))}
            </div>
          ) : query.error !== null ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 py-6 text-center text-ui-sm text-destructive"
            >
              <p>{t("workspace:designLoadFailed")}</p>
              <Button variant="outline" size="sm" onClick={query.refresh}>
                {t("workspace:designRetry")}
              </Button>
            </div>
          ) : works.length === 0 ? (
            <Empty>
              <EmptyHeader>
                <EmptyTitle>{t("workspace:canvasPickerEmpty")}</EmptyTitle>
                <EmptyDescription>{t("workspace:canvasPickerEmptyHint")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ul className="flex max-h-[min(24rem,60vh)] flex-col gap-1 overflow-y-auto">
              {works.map((work) => (
                <li key={work.id}>
                  <button
                    type="button"
                    className="w-full truncate rounded-md px-2 py-1.5 text-start text-ui-sm outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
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
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
