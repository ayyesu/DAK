// FILE: appSettings.ts
// Purpose: Minimal DAK shim for copied canvas editor settings helpers.
// Layer: Web settings compatibility

import { useMemo } from "react";
import type { ProviderInstanceId } from "@dak/contracts";
import { usePrimarySettings } from "./hooks/useSettings";

export interface ProviderInstanceOption {
  readonly instanceId: ProviderInstanceId | string;
  readonly provider: string;
  readonly driver: string;
  readonly label: string;
  readonly accentColor?: string;
  readonly enabled: boolean;
  readonly isDefault: boolean;
  readonly supported: true;
}

export interface NewChatDefault {
  readonly defaultProvider: string;
  readonly defaultProviderInstanceId: ProviderInstanceId | string | null;
}

export function useAppSettings(): { settings: any } {
  const settings = usePrimarySettings();
  return useMemo(() => ({ settings }), [settings]);
}

export function getProviderInstanceOptions(settings: any): ProviderInstanceOption[] {
  const providerInstances = settings?.providerInstances;
  if (!providerInstances || typeof providerInstances !== "object") return [];
  const out: ProviderInstanceOption[] = [];
  for (const [instanceId, value] of Object.entries(providerInstances as Record<string, any>)) {
    if (!value || typeof value !== "object") continue;
    const provider = String(value.driver ?? value.provider ?? instanceId);
    out.push({
      instanceId,
      provider,
      driver: String(value.driver ?? provider),
      label: String(value.displayName ?? value.label ?? provider),
      ...(typeof value.accentColor === "string" ? { accentColor: value.accentColor } : {}),
      enabled: value.enabled !== false,
      isDefault: Boolean(value.isDefault),
      supported: true,
    });
  }
  return out;
}

export function resolveNewChatDefault(settings: any): NewChatDefault {
  const defaultProvider = String(settings?.defaultProvider ?? "codex");
  const raw = settings?.defaultProviderInstanceId;
  const defaultProviderInstanceId = typeof raw === "string" && raw.trim().length > 0 ? raw : null;
  return { defaultProvider, defaultProviderInstanceId };
}
