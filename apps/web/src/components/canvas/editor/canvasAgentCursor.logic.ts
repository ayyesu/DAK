// FILE: canvasAgentCursor.logic.ts
// Purpose: The rules behind an agent's live cursor on the canvas, apart from the DOM: where the
//          pointer goes for a read, write, edit or delete, how long a hop takes and which way it
//          curves, how a burst of edits is thinned to a few hops, and when an agent counts as
//          still present. The cursor itself is drawn by CanvasAgentCursors.
// Layer: Canvas editor UI logic
// Exports: MAX_HOPS_PER_EVENT, MAX_QUEUED_HOPS, CURSOR_MIN_LINGER_MS, CURSOR_MAX_LINGER_MS,
//          hopDuration, easeInOutCubic, arcPoint, targetPoint, clipRect, planHops, agentHue,
//          lastLiveExpiry, lingerMs, cursorVerbKey

import type { CanvasAgentActivityKind } from "../canvasStores";

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };

/** One event can touch many layers; the pointer visits at most this many, ending on the last. */
export const MAX_HOPS_PER_EVENT = 6;
/** Hops waiting behind the one in flight; a faster agent than the pointer drops the oldest. */
export const MAX_QUEUED_HOPS = 12;
/** After its last hop the pointer stays at least this long, so a short burst is still seen. */
export const CURSOR_MIN_LINGER_MS = 800;
/** ...and at most this long once the agent's activity lease has run out or runs far on. */
export const CURSOR_MAX_LINGER_MS = 3000;

/** Longer hops take longer, within a range that never feels sluggish or teleporting. */
export function hopDuration(distancePx: number): number {
  const distance = Number.isFinite(distancePx) ? Math.max(0, distancePx) : 0;
  return Math.round(Math.min(800, 220 + distance * 0.45));
}

export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

/**
 * A point along a gentle arc from `from` to `to` (a quadratic curve bending to one side by an
 * eighth of the distance, at most 60 units), so the pointer moves like a hand and not a ruler.
 */
export function arcPoint(from: Point, to: Point, t: number): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return { x: from.x, y: from.y };
  const bend = Math.min(60, length / 8);
  const control = {
    x: (from.x + to.x) / 2 - (dy / length) * bend,
    y: (from.y + to.y) / 2 + (dx / length) * bend,
  };
  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * control.y + t * t * to.y,
  };
}

/**
 * Where the pointer rests on what the agent touched: the middle of a layer, and for a whole
 * frame (which can be enormous) near its top-left corner, where its label sits.
 */
export function targetPoint(rect: Rect, wholeFrame: boolean): Point {
  return wholeFrame
    ? { x: rect.x + Math.min(rect.width * 0.2, 120), y: rect.y + Math.min(rect.height * 0.15, 90) }
    : { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

/** `rect` cut to `outer`, or null when nothing of it is inside. */
export function clipRect(rect: Rect, outer: Rect): Rect | null {
  const x = Math.max(rect.x, outer.x);
  const y = Math.max(rect.y, outer.y);
  const right = Math.min(rect.x + rect.width, outer.x + outer.width);
  const bottom = Math.min(rect.y + rect.height, outer.y + outer.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

/** Thins a burst of hops to MAX_HOPS_PER_EVENT: the first ones, then the last. */
export function planHops<T>(hops: readonly T[]): T[] {
  if (hops.length <= MAX_HOPS_PER_EVENT) return [...hops];
  return [...hops.slice(0, MAX_HOPS_PER_EVENT - 1), hops[hops.length - 1] as T];
}

/** Agents on one canvas are told apart by hue: the first keeps the agent colour. */
export const agentHue = (index: number): number => (index * 70) % 360;

type PageLayers = Readonly<
  Record<
    string,
    Readonly<Record<string, { readonly threadId: string; readonly expiresAt: number }>>
  >
>;

/** When this agent's latest activity on the page stops counting as live, or null if none does. */
export function lastLiveExpiry(layers: PageLayers, threadId: string, now: number): number | null {
  let latest: number | null = null;
  for (const entries of Object.values(layers))
    for (const entry of Object.values(entries))
      if (entry.threadId === threadId && entry.expiresAt > now)
        latest = latest === null ? entry.expiresAt : Math.max(latest, entry.expiresAt);
  return latest;
}

/** How long a pointer that has finished its hops stays before it fades away. */
export function lingerMs(expiry: number | null, now: number): number {
  if (expiry === null) return CURSOR_MIN_LINGER_MS;
  return Math.min(CURSOR_MAX_LINGER_MS, Math.max(CURSOR_MIN_LINGER_MS, expiry - now));
}

const VERB_KEYS: Readonly<Record<CanvasAgentActivityKind, string>> = {
  read: "workspace:canvasAgentCursorReading",
  write: "workspace:canvasAgentCursorWriting",
  edit: "workspace:canvasAgentCursorEditing",
  delete: "workspace:canvasAgentCursorDeleting",
};

export const cursorVerbKey = (kind: CanvasAgentActivityKind): string => VERB_KEYS[kind];
