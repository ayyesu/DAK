import type { CanvasStreamEvent } from "@dak/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  appendCanvasEvent,
  CANVAS_EVENT_BUFFER,
  emptyCanvasEventBatch,
  takeNewCanvasEvents,
} from "./canvasEvents";

const event = (workId: string) => ({ type: "changed", scope: "work", workId }) as CanvasStreamEvent;

describe("canvas event batches", () => {
  it("delivers every event of a batch that grew by two between reads", () => {
    const start = emptyCanvasEventBatch(1);
    const cursor = { epoch: 1, seq: 0 };
    const batch = appendCanvasEvent(appendCanvasEvent(start, event("a")), event("b"));
    const taken = takeNewCanvasEvents(batch, cursor);
    expect(taken.events).toEqual([event("a"), event("b")]);
    expect(taken.cursor).toEqual({ epoch: 1, seq: 2 });
  });

  it("delivers nothing twice", () => {
    const batch = appendCanvasEvent(emptyCanvasEventBatch(1), event("a"));
    const first = takeNewCanvasEvents(batch, { epoch: 1, seq: 0 });
    const again = takeNewCanvasEvents(batch, first.cursor);
    expect(again.events).toEqual([]);
    const next = appendCanvasEvent(batch, event("b"));
    expect(takeNewCanvasEvents(next, again.cursor).events).toEqual([event("b")]);
  });

  it("starts over when the stream restarts", () => {
    const old = { epoch: 1, seq: 40 };
    const restarted = appendCanvasEvent(emptyCanvasEventBatch(2), event("a"));
    const taken = takeNewCanvasEvents(restarted, old);
    expect(taken.events).toEqual([event("a")]);
    expect(taken.cursor).toEqual({ epoch: 2, seq: 1 });
  });

  it("keeps only the latest events once the buffer is full", () => {
    let batch = emptyCanvasEventBatch(1);
    for (let index = 0; index < CANVAS_EVENT_BUFFER + 5; index += 1)
      batch = appendCanvasEvent(batch, event(String(index)));
    expect(batch.recent).toHaveLength(CANVAS_EVENT_BUFFER);
    expect(batch.seq).toBe(CANVAS_EVENT_BUFFER + 5);
    expect(takeNewCanvasEvents(batch, { epoch: 1, seq: batch.seq - 1 }).events).toEqual([
      event(String(CANVAS_EVENT_BUFFER + 4)),
    ]);
  });
});

describe("takeNewCanvasEvents overflow", () => {
  it("asks for a full refresh when more arrived than the batch remembers", () => {
    let batch = emptyCanvasEventBatch(1);
    for (let index = 0; index < CANVAS_EVENT_BUFFER + 10; index++)
      batch = appendCanvasEvent(batch, { type: "changed" } as CanvasStreamEvent);
    const taken = takeNewCanvasEvents(batch, { epoch: 1, seq: 0 });

    expect(taken.events[0]).toEqual({ type: "changed" });
    expect(taken.events).toHaveLength(CANVAS_EVENT_BUFFER + 1);
  });

  it("does not ask for one when nothing was lost", () => {
    let batch = emptyCanvasEventBatch(1);
    for (let index = 0; index < 5; index++)
      batch = appendCanvasEvent(batch, { type: "changed" } as CanvasStreamEvent);
    expect(takeNewCanvasEvents(batch, { epoch: 1, seq: 2 }).events).toHaveLength(3);
  });
});
