// FILE: wsTransportEvents.ts
// Purpose: Minimal DAK shim for canvas transport state listeners.
// Layer: Web transport utility

export type WsTransportState = "connecting" | "open" | "closed" | "incompatible" | "disposed";

let latestTransportState: WsTransportState | null = "open";
const listeners = new Set<(state: WsTransportState) => void>();

export function readLatestWsTransportState(): WsTransportState | null {
  return latestTransportState;
}

export function emitWsTransportState(state: WsTransportState): void {
  latestTransportState = state;
  for (const listener of listeners) listener(state);
}

export function addWsTransportStateListener(
  listener: (state: WsTransportState) => void,
  options?: { readonly replayCurrent?: boolean },
): () => void {
  if (options?.replayCurrent && latestTransportState) listener(latestTransportState);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
