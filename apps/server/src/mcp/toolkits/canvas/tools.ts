import {
  CanvasBindChatInput,
  CanvasCreateInput,
  CanvasEditLayersInput,
  CanvasEditResult,
  CanvasId,
  CanvasListInput,
  CanvasListResult,
  CanvasResource,
  CanvasResourceUpdateInput,
  CanvasRestoreTurnInput,
  CanvasTurnActivityInput,
  CanvasTurnActivityResult,
  CanvasWork,
  CanvasWorkInput,
  DesignFrameId,
  DesignLayerId,
  OrchestratorMcpFailure,
} from "@dak/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as CanvasChangeBus from "../../../canvas/CanvasChangeBus.ts";
import * as ServerConfig from "../../../config.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  ServerConfig.ServerConfig,
  CanvasChangeBus.CanvasChangeBus,
];

const shared = {
  failure: OrchestratorMcpFailure,
  dependencies,
};

const GuideTool = Tool.make("dak_canvas_guide", {
  ...shared,
  description:
    "Read the DAK design-canvas guide before creating or editing a design. It explains the document model, frames, layers, and how changes reach the reader.",
  parameters: Schema.Struct({}),
  success: Schema.String,
}).annotate(Tool.Readonly, true);

const ListTool = Tool.make("dak_canvas_list", {
  ...shared,
  description:
    "List design canvases in this environment. Filter by project, folder, or title; omit everything to see the current library.",
  parameters: CanvasListInput,
  success: CanvasListResult,
}).annotate(Tool.Readonly, true);

const GetTool = Tool.make("dak_canvas_get", {
  ...shared,
  description: "Read one design canvas, including its pages, frames, and layer tree.",
  parameters: CanvasWorkInput,
  success: CanvasWork,
}).annotate(Tool.Readonly, true);

const CreateTool = Tool.make("dak_canvas_create", {
  ...shared,
  description:
    "Create a design canvas. Choose a stable id and title; pages and frames are added with later edit tools.",
  parameters: CanvasCreateInput,
  success: CanvasWork,
}).annotate(Tool.Destructive, true);

const UpdateTool = Tool.make("dak_canvas_update", {
  ...shared,
  description: "Rename, move, archive, or change the project of a canvas or folder.",
  parameters: CanvasResourceUpdateInput,
  success: CanvasResource,
}).annotate(Tool.Destructive, true);

const EditLayersTool = Tool.make("dak_canvas_edit_layers", {
  ...shared,
  description:
    "Create, update, reorder, or delete layers inside one frame. The frame revision returned here is the one to use for later edits.",
  parameters: CanvasEditLayersInput,
  success: CanvasEditResult,
}).annotate(Tool.Destructive, true);

const BindChatTool = Tool.make("dak_canvas_bind_chat", {
  ...shared,
  description: "Link a canvas page to a thread so the design appears in that conversation.",
  parameters: CanvasBindChatInput,
  success: CanvasWork,
}).annotate(Tool.Destructive, true);

const TurnActivityTool = Tool.make("dak_canvas_turn_activity", {
  ...shared,
  description: "List design canvases a thread's agent changed, newest first.",
  parameters: CanvasTurnActivityInput,
  success: CanvasTurnActivityResult,
}).annotate(Tool.Readonly, true);

const RestoreTurnTool = Tool.make("dak_canvas_restore_turn", {
  ...shared,
  description: "Undo every frame change one agent turn made to a canvas.",
  parameters: CanvasRestoreTurnInput,
  success: CanvasWork,
}).annotate(Tool.Destructive, true);

/**
 * Screenshots are registered as an image tool. A live editor answers render
 * requests over the canvas event stream; the handler below reports clearly when
 * none is connected rather than returning a placeholder image.
 */
export const CanvasScreenshotTool = Tool.make("dak_canvas_screenshot", {
  ...shared,
  description:
    "Ask a connected design editor for a screenshot of a frame, or for measured layer boxes. Requires an open editor on this environment.",
  parameters: Schema.Struct({
    workId: CanvasId,
    pageId: CanvasId,
    frameId: Schema.NullOr(DesignFrameId),
    maxSide: Schema.Int.check(Schema.isBetween({ minimum: 64, maximum: 4096 })),
    layerId: Schema.optional(DesignLayerId),
    scale: Schema.optional(Schema.Literals([1, 2])),
    includeImage: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({
    screenshot: Schema.Struct({
      mimeType: Schema.Literal("image/png"),
      data: Schema.String,
      width: Schema.Int,
      height: Schema.Int,
    }),
  }),
}).annotate(Tool.Title, "Canvas screenshot");

export type CanvasScreenshotInput = Tool.Parameters<typeof CanvasScreenshotTool>;

export const CanvasToolkit = Toolkit.make(
  GuideTool,
  ListTool,
  GetTool,
  CreateTool,
  UpdateTool,
  EditLayersTool,
  BindChatTool,
  TurnActivityTool,
  RestoreTurnTool,
);

export const CanvasScreenshotToolkit = Toolkit.make(CanvasScreenshotTool);
