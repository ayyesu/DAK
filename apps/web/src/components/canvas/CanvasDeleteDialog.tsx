// FILE: CanvasDeleteDialog.tsx
// Purpose: The confirmation before a design is deleted for good. It names the design, says what
//          goes with it, points to Archive as the way to keep it, and warns while an agent is
//          still editing it. The delete itself stays with the library (it owns the list).
// Layer: Canvas library UI

import type { CanvasWorkSummary } from "@dak/contracts";
import { useTranslation } from "~/i18n";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { useActiveAgentPages } from "./canvasStores";

export function CanvasDeleteDialog({
  work,
  busy,
  disabled = false,
  onConfirm,
  onClose,
}: {
  /** The design to delete; null keeps the dialog closed. */
  work: Pick<CanvasWorkSummary, "id" | "title" | "pageCount" | "archivedAt"> | null;
  busy: boolean;
  /** Deleting is unavailable (the connection is down); the dialog still opens and closes. */
  disabled?: boolean;
  onConfirm: (workId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const agentWorking = useActiveAgentPages(work?.id ?? "").size > 0;
  return (
    <AlertDialog
      open={work !== null}
      onOpenChange={(open) => {
        // The dialog cannot be dismissed while the delete is running.
        if (!open && !busy) onClose();
      }}
    >
      <AlertDialogPopup data-canvas-delete-dialog="">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("workspace:canvasDeleteTitle", { title: work?.title ?? "" })}
          </AlertDialogTitle>
          <AlertDialogDescription className="whitespace-pre-line">
            {[
              t("workspace:canvasDeleteDescription", { count: work?.pageCount ?? 0 }),
              agentWorking ? t("workspace:canvasDeleteAgentWorking") : null,
              work && !work.archivedAt ? t("workspace:canvasDeleteArchiveHint") : null,
            ]
              .filter(Boolean)
              .join("\n\n")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={busy} />}>
            {t("workspace:canvasDeleteCancel")}
          </AlertDialogClose>
          <Button
            variant="destructive"
            disabled={busy || disabled || work === null}
            data-canvas-delete-confirm=""
            onClick={() => work && onConfirm(work.id)}
          >
            {t("workspace:canvasDeleteConfirm")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
