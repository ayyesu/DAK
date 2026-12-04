// @effect-diagnostics nodeBuiltinImport:off -- The test fixture creates a real temporary directory.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ThreadId } from "@dak/contracts";
import { expect, it } from "@effect/vitest";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { canvasTurnContext } from "./canvasTurnContext.ts";

const withStateDir = async (run: (stateDir: string) => Promise<void>) => {
  const stateDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "dak-canvas-context-"));
  try {
    await run(stateDir);
  } finally {
    NodeFS.rmSync(stateDir, { recursive: true, force: true });
  }
};

it.layer(NodeServices.layer)("canvas turn context", (it) => {
  it("describes a linked design with current tool names", async () => {
    const threadId = ThreadId.make("thread-canvas-context");
    await withStateDir(async (stateDir) => {
      const store = makeCanvasLibraryStore(stateDir);
      await store.create({ id: "work-context", title: "Untitled canvas" });
      await store.bindChat({
        workId: "work-context",
        pageId: "page-main",
        threadId,
      });

      const context = await canvasTurnContext(stateDir, threadId);

      expect(context).toContain("<dak_canvas_context>");
      expect(context).toContain("dak_canvas_guide");
      expect(context).toContain("dak_canvas_get");
      expect(context).toContain("dak_canvas_edit_layers");
      expect(context).toContain("Untitled");
      expect(context).not.toContain("Pro");
    });
  });

  it("stays empty when a thread has no canvas binding or selection", async () => {
    await withStateDir(async (stateDir) => {
      expect(await canvasTurnContext(stateDir, ThreadId.make("thread-unlinked"))).toBe("");
    });
  });

  it("summarizes open comments and page count without leaking comment text", async () => {
    const threadId = ThreadId.make("thread-canvas-comments");
    await withStateDir(async (stateDir) => {
      const store = makeCanvasLibraryStore(stateDir);
      await store.create({ id: "work-comments", title: "Marketing site" });
      await store.bindChat({
        workId: "work-comments",
        pageId: "page-main",
        threadId,
      });
      await store.putFrame({
        workId: "work-comments",
        pageId: "page-main",
        frame: {
          id: "frame-secret",
          title: "Hero",
          html: "<div>Hero</div>",
          css: "",
          width: 320,
          height: 200,
          expectedRevision: 0,
        },
      });
      await store.changeComments(
        {
          workId: "work-comments",
          pageId: "page-main",
          operation: {
            type: "create",
            threadId: "comment-1",
            messageId: "message-1",
            frameId: "frame-secret",
            layerId: null,
            x: 10,
            y: 20,
            text: "Make the hero warmer please",
          },
        },
        { kind: "user" },
      );

      const context = await canvasTurnContext(stateDir, threadId);

      expect(context).toContain("1 open comment thread");
      expect(context).toContain("dak_canvas_comments");
      // Counts only: names, IDs and comment bodies stay out of the system-side context.
      expect(context).not.toContain("Make the hero warmer");
      expect(context).not.toContain("frame-secret");
    });
  });
});
