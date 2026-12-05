import { OrchestratorMcpFailure } from "@dak/contracts";
import * as Effect from "effect/Effect";

import { canvasImageAsset } from "../../../canvas/canvasAssets.ts";
import * as CanvasChangeBus from "../../../canvas/CanvasChangeBus.ts";
import {
  canvasSelectedItems,
  readCanvasChatSelection,
} from "../../../canvas/canvasChatSelection.ts";
import { makeCanvasFontService } from "../../../canvas/canvasFonts.ts";
import { makeCanvasLibraryStore } from "../../../canvas/canvasLibraryStore.ts";
import { requestCanvasRender } from "../../../canvas/canvasRenderRequests.ts";
import * as ServerConfig from "../../../config.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { type CanvasScreenshotInput, CanvasScreenshotToolkit, CanvasToolkit } from "./tools.ts";

const GUIDE = `DAK design canvases are the Design feature: documents held on the server that the user can open, edit, comment on, and keep.

When to use it. Use a canvas when the visual is the deliverable: designing, redesigning, or mocking up a website, landing page, marketing site, app screen or flow, UI, poster, flyer, brand board, or slide layout. Use html_render only for a chart, table, or diagram that illustrates a reply. If the user asks you to design something, do not answer with html_render or loose HTML files, and do not ask which tool to use.

Workflow. Call dak_canvas_list to see whether a fitting design exists, or dak_canvas_create with a stable id and a real title (not "Untitled"). Add each screen or section as a frame with dak_canvas_put_frame, then link its page to this thread with dak_canvas_bind_chat so the reader sees the design beside the conversation. Refine with dak_canvas_edit_layers one visual group at a time, and use dak_canvas_font_catalog before choosing type. Every layer edit returns a new frame revision, so use the latest revision for the next edit. When an editor is connected, check your work with dak_canvas_screenshot. If the user then wants the design built as code, implement it in the project from the canvas.

Changes reach Electron and browser clients over the canvas event stream.`;

type CanvasStore = ReturnType<typeof makeCanvasLibraryStore>;

const toFailure = (cause: unknown) =>
  new OrchestratorMcpFailure({
    code: "orchestration_error",
    message:
      cause instanceof Error && cause.message.trim().length > 0
        ? cause.message
        : "Canvas operation failed.",
  });

const withStore = <A>(run: (store: CanvasStore) => Promise<A>) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return yield* Effect.tryPromise(() => run(makeCanvasLibraryStore(config.stateDir))).pipe(
      Effect.mapError(toFailure),
    );
  });

const withFonts = <A>(run: (fonts: ReturnType<typeof makeCanvasFontService>) => Promise<A>) =>
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return yield* Effect.tryPromise(() =>
      run(makeCanvasFontService({ stateDir: config.stateDir })),
    ).pipe(Effect.mapError(toFailure));
  });

const handlers = {
  dak_canvas_guide: McpToolAccess.reads(() => Effect.succeed(GUIDE)),
  dak_canvas_list: McpToolAccess.reads((input) => withStore((store) => store.list(input))),
  dak_canvas_get: McpToolAccess.reads((input) => withStore((store) => store.get(input.workId))),
  dak_canvas_create: McpToolAccess.writes((input) => withStore((store) => store.create(input))),
  dak_canvas_update: McpToolAccess.writes((input) => withStore((store) => store.update(input))),
  dak_canvas_edit_layers: McpToolAccess.writes((input) =>
    withStore((store) => store.editLayers(input)),
  ),
  dak_canvas_bind_chat: McpToolAccess.writes((input) =>
    withStore((store) => store.bindChat(input)),
  ),
  dak_canvas_turn_activity: McpToolAccess.reads((input) =>
    withStore(async (store) => ({ activities: await store.turnActivity(input.threadId) })),
  ),
  dak_canvas_restore_turn: McpToolAccess.writes((input) =>
    withStore((store) => store.restoreTurn(input)),
  ),
  dak_canvas_inspect: McpToolAccess.reads((input) => withStore((store) => store.get(input.workId))),
  dak_canvas_create_folder: McpToolAccess.writes((input) =>
    withStore((store) => store.createFolder(input)),
  ),
  dak_canvas_duplicate: McpToolAccess.writes((input) =>
    withStore((store) => store.duplicate(input)),
  ),
  dak_canvas_pages: McpToolAccess.writes((input) => withStore((store) => store.changePages(input))),
  dak_canvas_layout: McpToolAccess.writes((input) => withStore((store) => store.layout(input))),
  dak_canvas_put_frame: McpToolAccess.writes((input) =>
    withStore((store) => store.putFrame(input)),
  ),
  dak_canvas_restore_frames: McpToolAccess.writes((input) =>
    withStore((store) => store.restoreFrames(input)),
  ),
  dak_canvas_comments: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const threadId = scope.thread?.threadId;
      if (!threadId)
        return yield* Effect.fail(
          new OrchestratorMcpFailure({
            code: "capability_denied",
            message: "Only an agent running in a DAK thread can post canvas comments.",
          }),
        );
      return yield* withStore((store) => store.changeComments(input, { kind: "agent", threadId }));
    }),
  ),
  dak_canvas_import_asset: McpToolAccess.writes((input) =>
    withStore((store) => store.putAssets(input.workId, [canvasImageAsset(input)])),
  ),
  dak_canvas_font_catalog: McpToolAccess.reads(() => withFonts((fonts) => fonts.catalog())),
  dak_canvas_add_font: McpToolAccess.writes((input) =>
    Effect.gen(function* () {
      const uploads = yield* withFonts((fonts) => fonts.download(input.family));
      return yield* withStore((store) => store.putAssets(input.workId, uploads));
    }),
  ),
  dak_canvas_read_selection: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const selection = readCanvasChatSelection(input.threadId);
      if (!selection) return { workId: null, pageId: null, items: [] };
      const work = yield* withStore((store) => store.get(selection.workId));
      return {
        workId: work.id,
        pageId: selection.pageId,
        items: canvasSelectedItems(work, selection),
      };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof CanvasToolkit.tools>;

const screenshotHandler = McpToolAccess.writes((input: CanvasScreenshotInput) =>
  Effect.gen(function* () {
    const bus = yield* CanvasChangeBus.CanvasChangeBus;
    const { png, width, height } = yield* Effect.tryPromise(() =>
      requestCanvasRender(
        (event) => {
          Effect.runFork(bus.publish(event));
        },
        {
          workId: input.workId,
          pageId: input.pageId,
          frameId: input.frameId,
          maxSide: input.maxSide,
          ...(input.layerId === undefined ? {} : { layerId: input.layerId }),
          ...(input.scale === undefined ? {} : { scale: input.scale }),
        },
      ),
    ).pipe(Effect.mapError(toFailure));
    return {
      screenshot: {
        mimeType: "image/png" as const,
        data: png,
        width,
        height,
      },
    };
  }),
);

export const layer = McpToolAccess.toLayer(CanvasToolkit, handlers);

export const screenshotLayer = McpToolAccess.toLayer(CanvasScreenshotToolkit, {
  dak_canvas_screenshot: screenshotHandler,
});
