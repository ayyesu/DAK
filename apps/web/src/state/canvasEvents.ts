// FILE: canvasEvents.ts
// Purpose: The canvas event stream reaches the app through an atom, which only holds its latest
//          value. If the server delivers two events before a subscriber reads, the first would
//          be lost, and a lost final edit leaves a design stale. The stream is therefore
//          accumulated into numbered batches, and each subscriber keeps a cursor and takes every
//          event after it.
// Layer: Canvas data
// Exports: CANVAS_EVENT_BUFFER, CanvasEventBatch, CanvasEventCursor, emptyCanvasEventBatch,
//          appendCanvasEvent, takeNewCanvasEvents

import type { CanvasStreamEvent } from "@dak/contracts";

/** Events a batch remembers; a subscriber reads far more often than this many arrive. */
export const CANVAS_EVENT_BUFFER = 64;

/**
 * The stream so far. `epoch` names one run of the stream (a reconnect starts a new one and
 * the sequence starts again); `seq` counts its events; `recent` holds the latest of them.
 */
export interface CanvasEventBatch {
  readonly epoch: number;
  readonly seq: number;
  readonly recent: ReadonlyArray<{ readonly seq: number; readonly event: CanvasStreamEvent }>;
}

/** The last batch position a subscriber has handled. */
export interface CanvasEventCursor {
  readonly epoch: number;
  readonly seq: number;
}

export const emptyCanvasEventBatch = (epoch: number): CanvasEventBatch => ({
  epoch,
  seq: 0,
  recent: [],
});

export function appendCanvasEvent(
  batch: CanvasEventBatch,
  event: CanvasStreamEvent,
): CanvasEventBatch {
  const seq = batch.seq + 1;
  const kept = batch.recent.length >= CANVAS_EVENT_BUFFER ? batch.recent.slice(1) : batch.recent;
  return { epoch: batch.epoch, seq, recent: [...kept, { seq, event }] };
}

/** The events of `batch` after `cursor`, in order, and the cursor that now covers them. */
export function takeNewCanvasEvents(
  batch: CanvasEventBatch,
  cursor: CanvasEventCursor,
): { readonly events: CanvasStreamEvent[]; readonly cursor: CanvasEventCursor } {
  const sameRun = batch.epoch === cursor.epoch;
  if (sameRun && batch.seq === cursor.seq) return { events: [], cursor };
  const from = sameRun ? cursor.seq : 0;
  return {
    events: batch.recent.filter((item) => item.seq > from).map((item) => item.event),
    cursor: { epoch: batch.epoch, seq: batch.seq },
  };
}
