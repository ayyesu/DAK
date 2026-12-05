import { describe, expect, it } from "vite-plus/test";

import { CanvasHistory, CanvasHistoryRecorder, type CanvasHistoryStep } from "./canvasHistory";

const step = (frameId: string): CanvasHistoryStep => ({
  undo: [{ kind: "selection", items: [{ kind: "frame", frameId }] }],
  redo: [{ kind: "selection", items: [] }],
});

const deferred = () => {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
};

describe("CanvasHistoryRecorder.runExclusive", () => {
  it("serializes overlapping batches into separate undo groups", async () => {
    const history = new CanvasHistory();
    const recorder = new CanvasHistoryRecorder(history);
    const gate = deferred();

    const first = recorder.runExclusive(async () => {
      recorder.record("p1", step("a"));
      await gate.promise;
      recorder.record("p1", step("b"));
    });
    const second = recorder.runExclusive(async () => {
      recorder.record("p1", step("c"));
    });

    // Let both batches start: the second must wait for the first, not join its group.
    await Promise.resolve();
    await Promise.resolve();
    expect(recorder.inBatch).toBe(true);
    gate.release();
    await Promise.all([first, second]);

    expect(recorder.inBatch).toBe(false);
    const secondEntry = history.takeUndo();
    const firstEntry = history.takeUndo();
    expect(firstEntry?.steps).toEqual([step("a"), step("b")]);
    expect(secondEntry?.steps).toEqual([step("c")]);
  });

  it("joins a batch started inside another instead of queueing behind it", async () => {
    const history = new CanvasHistory();
    const recorder = new CanvasHistoryRecorder(history);

    await recorder.runExclusive(async () => {
      recorder.record("p1", step("a"));
      await recorder.runExclusive(async () => {
        recorder.record("p1", step("b"));
      });
    });

    expect(history.takeUndo()?.steps).toEqual([step("a"), step("b")]);
    expect(history.canUndo).toBe(false);
  });

  it("keeps inBatch false outside a batch, so standalone selections record nothing", () => {
    const recorder = new CanvasHistoryRecorder(new CanvasHistory());
    expect(recorder.inBatch).toBe(false);
  });
});
