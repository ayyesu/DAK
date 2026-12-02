// @effect-diagnostics nodeBuiltinImport:off -- The fixture creates real temporary state directories.
import { ThreadId, type OrchestrationV2DomainEvent } from "@dak/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { canvasTurnEndedThread, endCanvasAgentTurn } from "./canvasTurnCleanup.ts";
import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";

const threadId = ThreadId.make("thread-canvas-cleanup");

const runEvent = (type: string, status: string) =>
  ({ type, threadId, payload: { status } }) as OrchestrationV2DomainEvent;

it("recognizes only terminal run updates as the end of a canvas turn", () => {
  for (const status of ["completed", "interrupted", "failed", "cancelled", "rolled_back"])
    expect(canvasTurnEndedThread(runEvent("run.updated", status))).toBe(threadId);

  for (const status of ["preparing", "queued", "starting", "running", "waiting"])
    expect(canvasTurnEndedThread(runEvent("run.updated", status))).toBeNull();

  expect(canvasTurnEndedThread(runEvent("message.updated", "completed"))).toBeNull();
});

it.effect("clears live canvas activity once and tolerates a repeated turn end", () =>
  Effect.gen(function* () {
    const baseDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "dak-canvas-cleanup-"));
    const stateDir = NodePath.join(baseDir, "userdata");
    try {
      makeCanvasLibraryStore(stateDir).recordAgentActivity({
        workId: "work-cleanup",
        pageId: "page-main",
        frameIds: ["frame-1"],
        threadId,
        expiresAt: "2099-01-01T00:00:00.000Z",
        kind: "edit",
      });

      expect(yield* endCanvasAgentTurn(stateDir, threadId)).toBe(1);
      expect(yield* endCanvasAgentTurn(stateDir, threadId)).toBe(0);
    } finally {
      NodeFS.rmSync(baseDir, { recursive: true, force: true });
    }
  }),
);
