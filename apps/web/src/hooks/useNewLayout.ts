import * as Schema from "effect/Schema";
import { useLocalStorage } from "./useLocalStorage";

/**
 * The Graphite stage layout, behind a device-local switch (off by default).
 * Stored per device like the theme halves: it must never ride along with the
 * shared client settings, and no contract change is needed to ship it.
 */
export const NEW_LAYOUT_STORAGE_KEY = "dak:new-layout:v1";

export function useNewLayoutEnabled(): readonly [
  boolean,
  (value: boolean | ((val: boolean) => boolean)) => void,
] {
  return useLocalStorage(NEW_LAYOUT_STORAGE_KEY, false, Schema.Boolean);
}

/** Synchronous read for boot-time and palette paths that run before React. */
export function readNewLayoutEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return JSON.parse(window.localStorage.getItem(NEW_LAYOUT_STORAGE_KEY) ?? "false") === true;
  } catch {
    return false;
  }
}
