import { Check as CheckIcon } from "lucide-react";
import { cn } from "~/lib/utils";
import { ComposerPickerMenuPopup } from "../chat/ComposerPickerMenuPopup";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuTrigger } from "../ui/menu";

export interface ComputerChoice {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly available: boolean;
  readonly reconnectable?: boolean;
}

export function useWorkspaceComputers() {
  const computers: ComputerChoice[] = [
    { id: "local", label: "This computer", detail: "Local", available: true },
  ];
  return {
    computers,
    sessions: [],
    localId: "local",
    currentId: "local",
    navigate: (_path: string) => undefined,
    reconnect: async (_environmentId: string) => undefined,
  };
}

export function ComputerPicker({
  computers,
  value,
  disabled,
  onChange,
  onManage,
  purpose = "Computer",
  triggerClassName,
}: {
  computers: readonly ComputerChoice[];
  value: string;
  disabled?: boolean;
  onChange: (id: string) => void;
  onManage?: () => void;
  onReconnect?: (environmentId: string) => Promise<void>;
  purpose?: string;
  triggerClassName?: string;
}) {
  const selected = computers.find((computer) => computer.id === value);
  if (!onManage && computers.length === 1) {
    return <span className="text-sm text-foreground">{selected?.label}</span>;
  }
  return (
    <Menu>
      <MenuTrigger render={<Button variant="ghost" size="sm" disabled={disabled} />}>
        <span className="min-w-0 truncate">{selected?.label ?? "Computer unavailable"}</span>
      </MenuTrigger>
      <ComposerPickerMenuPopup align="start" side="bottom" className="w-64">
        <p className="px-2 py-1.5 text-xs text-muted-foreground">{purpose}</p>
        {computers.map((computer) => (
          <MenuItem
            key={computer.id}
            disabled={!computer.available}
            onClick={() => onChange(computer.id)}
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{computer.label}</span>
              <span className="truncate text-xs text-muted-foreground">{computer.detail}</span>
            </span>
            {computer.id === value ? <CheckIcon className="size-3.5 shrink-0" /> : null}
          </MenuItem>
        ))}
        {onManage ? <MenuItem onClick={onManage}>Connect a computer…</MenuItem> : null}
      </ComposerPickerMenuPopup>
    </Menu>
  );
}

/** Simplified computer chip for the copied canvas route. */
export function WorkspaceSurfaceComputerPicker({ path }: { path: string }) {
  const { computers, currentId } = useWorkspaceComputers();
  return (
    <span className={cn("min-w-0")} data-canvas-computer-path={path}>
      <ComputerPicker computers={computers} value={currentId} onChange={() => undefined} />
    </span>
  );
}

export function SettingsComputerPicker(_props: { section: string }) {
  return null;
}

export function NewChatComputerPicker() {
  return null;
}

export function ChatComputerLabel() {
  return null;
}
