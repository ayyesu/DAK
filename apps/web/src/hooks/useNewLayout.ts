import * as Schema from "effect/Schema";
import { useLocalStorage } from "./useLocalStorage";

/**
 * The Graphite stage layout, behind a device-local switch (off by default).
 * Stored per device like the theme halves: it must never ride along with the
 * shared client settings, and no contract change is needed to ship it.
 *
 * The boot script in index.html and the pre-React palette read the same
 * localStorage key / data attribute directly rather than importing this hook.
 */
const NEW_LAYOUT_STORAGE_KEY = "dak:new-layout:v1";

export function useNewLayoutEnabled(): readonly [
  boolean,
  (value: boolean | ((val: boolean) => boolean)) => void,
] {
  return useLocalStorage(NEW_LAYOUT_STORAGE_KEY, false, Schema.Boolean);
}
