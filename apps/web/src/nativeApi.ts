import { WS_METHODS, type ContextMenuItem, type EnvironmentId } from "@dak/contracts";
import type { EnvironmentUnaryRpcTag } from "@dak/client-runtime/rpc";
import {
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@dak/client-runtime/state/runtime";
import {
  type CanvasAddFontInput,
  type CanvasAssetData,
  type CanvasAssetInput,
  type CanvasBindChatInput,
  type CanvasChatSelectionInput,
  type CanvasCommentChangeInput,
  type CanvasCopyAssetsInput,
  type CanvasCopyAssetsResult,
  type CanvasCreateInput,
  type CanvasDuplicateInput,
  type CanvasEditLayersInput,
  type CanvasEditResult,
  type CanvasFolder,
  type CanvasFontCatalog,
  type CanvasImportImageInput,
  type CanvasListInput,
  type CanvasListResult,
  type CanvasPageChangeInput,
  type CanvasPageLayoutInput,
  type CanvasResource,
  type CanvasDeleteInput,
  type CanvasResourceUpdateInput,
  type CanvasRestoreFramesInput,
  type CanvasRestoreTurnInput,
  type CanvasStreamEvent,
  type CanvasSubmitRenderInput,
  type CanvasSubmitRenderResult,
  type CanvasTurnActivityInput,
  type CanvasTurnActivityResult,
  type CanvasWork,
  type CanvasWorkInput,
} from "@dak/contracts";
import { AsyncResult } from "effect/reactivity";

import { connectionAtomRuntime } from "./connection/runtime";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { canvasEnvironment } from "./state/canvas";
import { takeNewCanvasEvents, type CanvasEventCursor } from "./state/canvasEvents";

let currentEnvironmentId: EnvironmentId | null = null;

/** Binds the imperative canvas bridge to the environment hosting the open editor. */
export function setCanvasNativeApiEnvironment(environmentId: EnvironmentId): void {
  currentEnvironmentId = environmentId;
  rememberCanvasEnvironment(environmentId);
}

let canvasEnvironments: readonly EnvironmentId[] = [];
const canvasEnvironmentListeners = new Set<() => void>();

/** Every environment a canvas has been bound to, so the app listens to each of them. */
function rememberCanvasEnvironment(environmentId: EnvironmentId): void {
  if (canvasEnvironments.includes(environmentId)) return;
  canvasEnvironments = [...canvasEnvironments, environmentId];
  // Called while a component renders: tell subscribers after it, not during it.
  queueMicrotask(() => {
    for (const listener of canvasEnvironmentListeners) listener();
  });
}

/** The environment canvas calls go to (the last one a canvas bound), or null before any. */
export const getCanvasNativeApiEnvironment = (): EnvironmentId | null => currentEnvironmentId;

export const getCanvasEnvironments = (): readonly EnvironmentId[] => canvasEnvironments;

export function subscribeCanvasEnvironments(listener: () => void): () => void {
  canvasEnvironmentListeners.add(listener);
  return () => {
    canvasEnvironmentListeners.delete(listener);
  };
}

function requireEnvironment(): EnvironmentId {
  if (!currentEnvironmentId) throw new Error("Design environment is not available.");
  return currentEnvironmentId;
}

const command = <TTag extends EnvironmentUnaryRpcTag>(label: string, tag: TTag) =>
  createEnvironmentRpcCommand(connectionAtomRuntime, { label: `canvas-api:${label}`, tag });

const commands = {
  list: command("list", WS_METHODS.canvasList),
  get: command("get", WS_METHODS.canvasGet),
  getAsset: command("get-asset", WS_METHODS.canvasGetAsset),
  copyAssets: command("copy-assets", WS_METHODS.canvasCopyAssets),
  create: command("create", WS_METHODS.canvasCreate),
  createFolder: command("create-folder", WS_METHODS.canvasCreateFolder),
  update: command("update", WS_METHODS.canvasUpdate),
  delete: command("delete", WS_METHODS.canvasDelete),
  duplicate: command("duplicate", WS_METHODS.canvasDuplicate),
  changePages: command("change-pages", WS_METHODS.canvasChangePages),
  bindChat: command("bind-chat", WS_METHODS.canvasBindChat),
  layout: command("layout", WS_METHODS.canvasLayout),
  editLayers: command("edit-layers", WS_METHODS.canvasEditLayers),
  restoreFrames: command("restore-frames", WS_METHODS.canvasRestoreFrames),
  changeComments: command("change-comments", WS_METHODS.canvasChangeComments),
  importImage: command("import-image", WS_METHODS.canvasImportImage),
  fontCatalog: command("font-catalog", WS_METHODS.canvasFontCatalog),
  addFont: command("add-font", WS_METHODS.canvasAddFont),
  turnActivity: command("turn-activity", WS_METHODS.canvasTurnActivity),
  restoreTurn: command("restore-turn", WS_METHODS.canvasRestoreTurn),
  submitRender: command("submit-render", WS_METHODS.canvasSubmitRender),
  setChatSelection: command("set-chat-selection", WS_METHODS.canvasSetChatSelection),
};

async function invoke<I, A>(
  target: {
    run: (
      registry: typeof appAtomRegistry,
      input: { environmentId: EnvironmentId; input: I },
    ) => Promise<unknown>;
  },
  input: I,
): Promise<A> {
  const result = (await target.run(appAtomRegistry, {
    environmentId: requireEnvironment(),
    input,
  })) as { _tag: string; value?: A; cause?: unknown };
  if (result._tag === "Success") return result.value as A;
  throw squashAtomCommandFailure({ cause: result.cause as never });
}

function showContextMenu<T extends string>(
  items: readonly ContextMenuItem<T>[],
  position?: { x: number; y: number },
): Promise<T | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    Object.assign(menu.style, {
      position: "fixed",
      zIndex: "10000",
      minWidth: "180px",
      padding: "4px",
      borderRadius: "8px",
      border: "1px solid rgba(128,128,128,0.35)",
      background: "var(--background, #fff)",
      color: "var(--foreground, #111)",
      boxShadow: "0 8px 30px rgba(0,0,0,0.18)",
      left: `${position?.x ?? 0}px`,
      top: `${position?.y ?? 0}px`,
    });
    const finish = (value: T | null) => {
      menu.remove();
      document.removeEventListener("pointerdown", onOutside, true);
      resolve(value);
    };
    const onOutside = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node)) finish(null);
    };
    for (const item of items) {
      if (item.separatorBefore) {
        const separator = document.createElement("div");
        separator.setAttribute("role", "separator");
        Object.assign(separator.style, {
          height: "1px",
          margin: "4px 0",
          background: "rgba(128,128,128,0.25)",
        });
        menu.append(separator);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", item.header ? "presentation" : "menuitem");
      button.textContent = item.checked ? `✓ ${item.label}` : item.label;
      button.disabled = item.disabled === true || item.header === true;
      Object.assign(button.style, {
        display: "block",
        width: "100%",
        textAlign: "left",
        border: "0",
        background: "transparent",
        color: item.destructive ? "#ef4444" : "inherit",
        padding: "6px 8px",
        borderRadius: "4px",
        cursor: item.disabled || item.header ? "default" : "pointer",
      });
      if (!button.disabled) button.addEventListener("click", () => finish(item.id));
      menu.append(button);
    }
    document.body.append(menu);
    queueMicrotask(() => document.addEventListener("pointerdown", onOutside, true));
  });
}

const api = {
  canvas: {
    onEvent: (
      listener: (event: CanvasStreamEvent) => void,
      environmentId: EnvironmentId = requireEnvironment(),
    ) => {
      const atom = canvasEnvironment.events({ environmentId, input: {} });
      // The atom holds the latest batch of events; the cursor turns it into the events this
      // listener has not seen, so two events that arrive together are both delivered.
      let cursor: CanvasEventCursor = { epoch: -1, seq: 0 };
      let replaying = true;
      const unsubscribe = appAtomRegistry.subscribe(
        atom,
        (result) => {
          if (!AsyncResult.isSuccess(result)) return;
          // A stream kept from an earlier subscriber already delivered what it holds.
          if (replaying) {
            cursor = { epoch: result.value.epoch, seq: result.value.seq };
            return;
          }
          const taken = takeNewCanvasEvents(result.value, cursor);
          cursor = taken.cursor;
          for (const event of taken.events) listener(event);
        },
        { immediate: true },
      );
      replaying = false;
      appAtomRegistry.mount(atom);
      return () => {
        unsubscribe();
      };
    },
    list: (input: CanvasListInput) =>
      invoke<CanvasListInput, CanvasListResult>(commands.list, input),
    get: (input: CanvasWorkInput) => invoke<CanvasWorkInput, CanvasWork>(commands.get, input),
    getAsset: (input: CanvasAssetInput) =>
      invoke<CanvasAssetInput, CanvasAssetData>(commands.getAsset, input),
    copyAssets: (input: CanvasCopyAssetsInput) =>
      invoke<CanvasCopyAssetsInput, CanvasCopyAssetsResult>(commands.copyAssets, input),
    create: (input: CanvasCreateInput) =>
      invoke<CanvasCreateInput, CanvasWork>(commands.create, input),
    createFolder: (input: CanvasCreateInput) =>
      invoke<CanvasCreateInput, CanvasFolder>(commands.createFolder, input),
    update: (input: CanvasResourceUpdateInput) =>
      invoke<CanvasResourceUpdateInput, CanvasResource>(commands.update, input),
    delete: (input: CanvasDeleteInput) => invoke<CanvasDeleteInput, void>(commands.delete, input),
    duplicate: (input: CanvasDuplicateInput) =>
      invoke<CanvasDuplicateInput, CanvasWork>(commands.duplicate, input),
    changePages: (input: CanvasPageChangeInput) =>
      invoke<CanvasPageChangeInput, CanvasWork>(commands.changePages, input),
    bindChat: (input: CanvasBindChatInput) =>
      invoke<CanvasBindChatInput, CanvasWork>(commands.bindChat, input),
    layout: (input: CanvasPageLayoutInput) =>
      invoke<CanvasPageLayoutInput, CanvasWork>(commands.layout, input),
    editLayers: (input: CanvasEditLayersInput) =>
      invoke<CanvasEditLayersInput, CanvasEditResult>(commands.editLayers, input),
    restoreFrames: (input: CanvasRestoreFramesInput) =>
      invoke<CanvasRestoreFramesInput, CanvasWork>(commands.restoreFrames, input),
    changeComments: (input: CanvasCommentChangeInput) =>
      invoke<CanvasCommentChangeInput, CanvasWork>(commands.changeComments, input),
    importImage: (input: CanvasImportImageInput) =>
      invoke<CanvasImportImageInput, CanvasWork>(commands.importImage, input),
    fontCatalog: () => invoke<Record<string, never>, CanvasFontCatalog>(commands.fontCatalog, {}),
    addFont: (input: CanvasAddFontInput) =>
      invoke<CanvasAddFontInput, CanvasWork>(commands.addFont, input),
    turnActivity: (input: CanvasTurnActivityInput) =>
      invoke<CanvasTurnActivityInput, CanvasTurnActivityResult>(commands.turnActivity, input),
    restoreTurn: (input: CanvasRestoreTurnInput) =>
      invoke<CanvasRestoreTurnInput, CanvasWork>(commands.restoreTurn, input),
    submitRender: (input: CanvasSubmitRenderInput) =>
      invoke<CanvasSubmitRenderInput, CanvasSubmitRenderResult>(commands.submitRender, input),
    setChatSelection: (input: CanvasChatSelectionInput) =>
      invoke<CanvasChatSelectionInput, void>(commands.setChatSelection, input),
  },
  contextMenu: {
    show: showContextMenu,
  },
  dialogs: {
    confirm: (message: string) =>
      Promise.resolve(typeof window === "undefined" ? false : window.confirm(message)),
  },
};

export function readNativeApi(): typeof api {
  return api;
}

export function ensureNativeApi(): typeof api {
  return api;
}
