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
});
