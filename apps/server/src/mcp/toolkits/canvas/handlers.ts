import { OrchestratorMcpFailure } from "@dak/contracts";
import * as Effect from "effect/Effect";

import * as CanvasChangeBus from "../../../canvas/CanvasChangeBus.ts";
import { makeCanvasLibraryStore } from "../../../canvas/canvasLibraryStore.ts";
import { requestCanvasRender } from "../../../canvas/canvasRenderRequests.ts";
import * as ServerConfig from "../../../config.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { type CanvasScreenshotInput, CanvasScreenshotToolkit, CanvasToolkit } from "./tools.ts";

const GUIDE = `DAK design canvases are documents held on the server. Create a canvas with a stable id, then edit its pages and frames. A frame holds a tree of layers; every layer edit returns a new frame revision, so use the latest revision for the next edit. Link a page to a thread with dak_canvas_bind_chat so the reader sees the design beside the conversation. Electron and browser clients receive changes over the canvas event stream; a connected editor can answer screenshot requests.`;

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
