import { WS_METHODS } from "@dak/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@dak/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

/**
 * Canvas RPC bindings shared by the docked editor and the agent's design tools.
 * These are thin transport wrappers; the design document lives on the server.
 */
export const canvasEnvironment = {
  events: createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
    label: "environment-data:canvas:events",
    tag: WS_METHODS.subscribeCanvasEvents,
    idleTtlMs: 5 * 60_000,
  }),
  activity: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:canvas:activity",
    tag: WS_METHODS.canvasTurnActivity,
    staleTimeMs: 5_000,
    idleTtlMs: 60_000,
  }),
  list: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:canvas:list",
    tag: WS_METHODS.canvasList,
    staleTimeMs: 10_000,
    idleTtlMs: 5 * 60_000,
  }),
  get: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:canvas:get",
    tag: WS_METHODS.canvasGet,
    staleTimeMs: 10_000,
    idleTtlMs: 5 * 60_000,
  }),
  getAsset: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:canvas:get-asset",
    tag: WS_METHODS.canvasGetAsset,
    staleTimeMs: 30_000,
    idleTtlMs: 5 * 60_000,
  }),
  fontCatalog: createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
    label: "environment-data:canvas:font-catalog",
    tag: WS_METHODS.canvasFontCatalog,
    staleTimeMs: 60_000,
    idleTtlMs: 10 * 60_000,
  }),
  restoreTurn: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:restore-turn",
    tag: WS_METHODS.canvasRestoreTurn,
  }),
  create: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:create",
    tag: WS_METHODS.canvasCreate,
  }),
  update: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:update",
    tag: WS_METHODS.canvasUpdate,
  }),
  duplicate: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:duplicate",
    tag: WS_METHODS.canvasDuplicate,
  }),
  changePages: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:change-pages",
    tag: WS_METHODS.canvasChangePages,
  }),
  bindChat: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:bind-chat",
    tag: WS_METHODS.canvasBindChat,
  }),
  layout: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:layout",
    tag: WS_METHODS.canvasLayout,
  }),
  editLayers: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:edit-layers",
    tag: WS_METHODS.canvasEditLayers,
  }),
  restoreFrames: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:restore-frames",
    tag: WS_METHODS.canvasRestoreFrames,
  }),
  changeComments: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:change-comments",
    tag: WS_METHODS.canvasChangeComments,
  }),
  importImage: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:import-image",
    tag: WS_METHODS.canvasImportImage,
  }),
  copyAssets: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:copy-assets",
    tag: WS_METHODS.canvasCopyAssets,
  }),
  addFont: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:add-font",
    tag: WS_METHODS.canvasAddFont,
  }),
  submitRender: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:submit-render",
    tag: WS_METHODS.canvasSubmitRender,
  }),
  setChatSelection: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:canvas:set-chat-selection",
    tag: WS_METHODS.canvasSetChatSelection,
  }),
};
