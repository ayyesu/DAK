// FILE: wsNativeApi.ts
// Purpose: Minimal DAK shim for canvas capability listeners.
// Layer: Web transport utility

type WsCapabilities = readonly string[] | null;

let latestCapabilities: WsCapabilities = null;
const listeners = new Set<(capabilities: WsCapabilities) => void>();

export function readWsServerCapabilities(): WsCapabilities {
  return latestCapabilities;
}

export function setWsServerCapabilities(capabilities: WsCapabilities): void {
  latestCapabilities = capabilities;
  for (const listener of listeners) listener(capabilities);
}

export function onWsServerCapabilitiesChange(
  listener: (capabilities: WsCapabilities) => void,
  options?: { readonly replayCurrent?: boolean },
): () => void {
  if (options?.replayCurrent) listener(latestCapabilities);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
