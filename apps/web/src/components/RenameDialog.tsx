import { useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";

export interface RenameDialogProps {
  open: boolean;
  title: string;
  description?: string;
  initialValue: string;
  allowEmpty?: boolean | undefined;
  placeholder?: string | undefined;
  maxLength?: number | undefined;
  saveLabel?: string | undefined;
  inputType?: "text" | "datetime-local" | undefined;
  isValueValid?: ((value: string) => boolean) | undefined;
  onOpenChange: (open: boolean) => void;
  onSave: (next: string) => Promise<void> | void;
}

export function RenameDialog({
  open,
  title,
  description,
  initialValue,
  allowEmpty = false,
  placeholder,
  maxLength,
  saveLabel = "Save",
  inputType = "text",
  isValueValid,
  onOpenChange,
  onSave,
}: RenameDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <RenameDialogForm
          inputLabel={title}
          initialValue={initialValue}
          allowEmpty={allowEmpty}
          placeholder={placeholder}
          maxLength={maxLength}
          saveLabel={saveLabel}
          inputType={inputType}
          isValueValid={isValueValid}
          onOpenChange={onOpenChange}
          onSave={onSave}
        />
      </DialogPopup>
    </Dialog>
  );
}

function RenameDialogForm({
  inputLabel,
  initialValue,
  allowEmpty,
  placeholder,
  maxLength,
  saveLabel,
  inputType,
  isValueValid,
  onOpenChange,
  onSave,
}: Omit<RenameDialogProps, "open" | "title" | "description"> & { inputLabel: string }) {
  const [value, setValue] = useState(initialValue);
  const [isSaving, setIsSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const trimmed = value.trim();
  const canSave =
    (allowEmpty || trimmed.length > 0) && (isValueValid?.(trimmed) ?? true) && !isSaving;

  async function handleSubmit() {
    if (!canSave) return;
    setIsSaving(true);
    try {
      await onSave(trimmed);
      onOpenChange(false);
    } catch {
      // Keep the dialog open with the typed value so the user can retry.
      setIsSaving(false);
    }
  }

  return (
    <>
      <DialogPanel>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void handleSubmit();
          }}
        >
          <Input
            nativeInput
            ref={inputRef}
            aria-label={inputLabel}
            type={inputType}
            size="lg"
            value={value}
            placeholder={placeholder}
            maxLength={maxLength}
            disabled={isSaving}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                onOpenChange(false);
              }
            }}
          />
        </form>
      </DialogPanel>
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={isSaving}>
          Cancel
        </Button>
        <Button size="sm" onClick={() => void handleSubmit()} disabled={!canSave}>
          {isSaving ? "Saving…" : saveLabel}
        </Button>
      </DialogFooter>
    </>
  );
}
