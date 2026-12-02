// FILE: CanvasAgentCursors.tsx
// Purpose: An agent at work shows up on the canvas as a live pointer, like a collaborator you
//          are watching: it glides to the layer it reads, writes, edits or deletes, rests there
//          with a small label (who, and doing what), taps with a ripple when it changes
//          something, and fades away when its turn is over. Several agents each get their own
//          pointer and hue. Driven by the same activity store as the reveal flashes, drawn outside
//          React, so an agent's edits never re-render the canvas. Reduced motion jumps instead of
//          gliding and skips the ripple.
// Layer: Canvas editor UI
// Exports: CanvasAgentCursors

import type { ThreadId } from "@dak/contracts";
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { t } from "~/i18n";
import {
  canvasActivityKey,
  FRAME_ACTIVITY_KEY,
  useCanvasActivityStore,
  type CanvasAgentActivityKind,
} from "../canvasStores";
import { removedLayerRect } from "./CanvasAgentActivity";
import type { CanvasEditorApi } from "./CanvasEditorContext";
import {
  agentHue,
  arcPoint,
  clipRect,
  cursorVerbKey,
  easeInOutCubic,
  hopDuration,
  lastLiveExpiry,
  lingerMs,
  MAX_QUEUED_HOPS,
  planHops,
  targetPoint,
  type Point,
  type Rect,
} from "./canvasAgentCursor.logic";
import { elementBox, screenToWorldRect } from "./canvasMeasure";

/** The pointer fades in and out over this long, like the outline and the rain. */
const FADE_MS = 400;
/** A pause between hops, shorter when more are waiting. */
const HOLD_MS = 160;
const HOLD_BUSY_MS = 60;
/** A pointer entering from nowhere starts this far (canvas units) from where it lands. */
const ENTRY_OFFSET: Point = { x: -120, y: -80 };

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const ARROW_PATH = "M1.5 1.2 L1.5 15.6 L5.4 12.2 L8.1 18.4 L10.7 17.3 L8.1 11.2 L13.4 11.2 Z";

type Hop = { frameId: string; layerId: string; kind: CanvasAgentActivityKind };

type Cursor = {
  threadId: string;
  index: number;
  element: HTMLElement;
  label: HTMLElement;
  ripple: HTMLElement;
  x: number;
  y: number;
  placed: boolean;
  moving: boolean;
  queue: Hop[];
  frame: number;
  hold: ReturnType<typeof setTimeout> | undefined;
  hide: ReturnType<typeof setTimeout> | undefined;
  remove: ReturnType<typeof setTimeout> | undefined;
};

function buildElement(doc: Document, threadId: string, hue: number) {
  const element = doc.createElement("div");
  element.dataset.canvasAgentCursor = threadId;
  element.className =
    "pointer-events-none absolute transition-opacity duration-400 ease-out motion-reduce:transition-none";
  Object.assign(element.style, {
    left: "calc(var(--canvas-x) + var(--agent-x, 0) * 1px * var(--canvas-zoom))",
    top: "calc(var(--canvas-y) + var(--agent-y, 0) * 1px * var(--canvas-zoom))",
    opacity: "0",
    // Hue-shifted so a second agent never looks like the first; the shadow keeps it readable
    // over any frame colour.
    filter: `hue-rotate(${hue}deg) drop-shadow(0 1px 2px rgb(0 0 0 / 0.35))`,
  });

  const ripple = doc.createElement("span");
  ripple.className =
    "absolute -translate-1/2 size-7 rounded-full border-2 border-(--canvas-agent) opacity-0";
  ripple.style.left = "0";
  ripple.style.top = "0";

  const arrow = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  arrow.setAttribute("width", "18");
  arrow.setAttribute("height", "20");
  arrow.setAttribute("viewBox", "0 0 18 20");
  arrow.setAttribute("aria-hidden", "true");
  arrow.style.display = "block";
  // The tip of the arrow is the point it stands for.
  arrow.style.margin = "-1px 0 0 -1px";
  const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ARROW_PATH);
  path.setAttribute("fill", "var(--canvas-agent)");
  path.setAttribute("stroke", "white");
  path.setAttribute("stroke-width", "1.4");
  path.setAttribute("stroke-linejoin", "round");
  arrow.append(path);

  const label = doc.createElement("span");
  label.className =
    "absolute left-3.5 top-4 whitespace-nowrap rounded-full bg-(--canvas-agent) px-2 py-0.5 text-[11px] leading-4 font-medium text-white";

  element.append(ripple, arrow, label);
  return { element, label, ripple };
}

/**
 * An agent's live pointer on the canvas, for every agent working on the current page. Rendered
 * into `container` (a layer over the canvas that clips at its edges); nothing in React.
 */
export function CanvasAgentCursors({
  editor,
  container,
  viewport,
  resolveName,
}: {
  editor: Pick<CanvasEditorApi, "work" | "page" | "elementFor" | "frame" | "camera">;
  container: RefObject<HTMLElement | null>;
  viewport: RefObject<HTMLElement | null>;
  /** What to call an agent (its provider or model); without it, "Agent", "Agent 2", ... */
  resolveName?: (threadId: ThreadId) => string | undefined;
}) {
  const latest = useRef(editor);
  const names = useRef(resolveName);
  useLayoutEffect(() => {
    latest.current = editor;
    names.current = resolveName;
  });
  const workId = editor.work.id;
  const pageId = editor.page.id;

  useEffect(() => {
    const host = container.current;
    if (!host) return;
    const cursors = new Map<string, Cursor>();
    /** Agents in the order they first appeared on this page: their number and hue. */
    const order: string[] = [];
    const seen = new Map<string, number>();

    const place = (cursor: Cursor, x: number, y: number) => {
      cursor.x = x;
      cursor.y = y;
      cursor.element.style.setProperty("--agent-x", String(x));
      cursor.element.style.setProperty("--agent-y", String(y));
    };

    const nameFor = (cursor: Cursor) =>
      names.current?.(cursor.threadId as ThreadId) ??
      (cursor.index === 0
        ? t("workspace:canvasAgentCursorName")
        : t("workspace:canvasAgentCursorNameN", { n: cursor.index + 1 }));

    const rectFor = (hop: Hop): { rect: Rect; whole: boolean } | null => {
      const { elementFor, frame: frameOf, camera } = latest.current;
      const frame = frameOf(hop.frameId);
      const surface = viewport.current;
      if (!frame || !surface) return null;
      const frameRect = { x: frame.x, y: frame.y, width: frame.width, height: frame.height };
      if (hop.layerId === FRAME_ACTIVITY_KEY) return { rect: frameRect, whole: true };
      let rect: Rect | null = null;
      if (hop.kind === "delete") {
        const known = removedLayerRect(hop.frameId, hop.layerId);
        if (known) rect = { ...known, x: frame.x + known.x, y: frame.y + known.y };
      } else {
        const layer = elementFor({ kind: "layer", frameId: hop.frameId, layerId: hop.layerId });
        const box = layer ? elementBox(layer, surface.getBoundingClientRect()) : null;
        rect = box ? screenToWorldRect(box, camera.get()) : null;
      }
      const shown = rect ? clipRect(rect, frameRect) : null;
      return shown ? { rect: shown, whole: false } : null;
    };

    const tap = (cursor: Cursor) => {
      if (reducedMotion() || typeof cursor.ripple.animate !== "function") return;
      cursor.ripple.animate(
        [
          { opacity: 0.8, transform: "translate(-50%, -50%) scale(0.3)" },
          { opacity: 0, transform: "translate(-50%, -50%) scale(1.5)" },
        ],
        { duration: 520, easing: "ease-out" },
      );
    };

    const scheduleHide = (cursor: Cursor) => {
      clearTimeout(cursor.hide);
      const now = Date.now();
      const layers = useCanvasActivityStore.getState().layers[canvasActivityKey(workId, pageId)];
      const delay = lingerMs(lastLiveExpiry(layers ?? {}, cursor.threadId, now), now);
      cursor.hide = setTimeout(() => {
        cursor.element.style.opacity = "0";
        cursor.remove = setTimeout(() => {
          cursor.element.remove();
          cursors.delete(cursor.threadId);
        }, FADE_MS);
      }, delay);
    };

    const step = (cursor: Cursor): void => {
      const hop = cursor.queue.shift();
      if (!hop) {
        cursor.moving = false;
        scheduleHide(cursor);
        return;
      }
      const target = rectFor(hop);
      if (!target) return step(cursor);
      const to = targetPoint(target.rect, target.whole);
      cursor.label.textContent = `${nameFor(cursor)} · ${t(cursorVerbKey(hop.kind))}`;
      if (!cursor.placed) {
        place(cursor, to.x + ENTRY_OFFSET.x, to.y + ENTRY_OFFSET.y);
        cursor.placed = true;
      }
      cursor.element.style.opacity = "1";
      const arrive = () => {
        if (hop.kind !== "read") tap(cursor);
        cursor.hold = setTimeout(
          () => step(cursor),
          cursor.queue.length > 0 ? HOLD_BUSY_MS : HOLD_MS,
        );
      };
      if (reducedMotion()) {
        place(cursor, to.x, to.y);
        arrive();
        return;
      }
      const from = { x: cursor.x, y: cursor.y };
      const zoom = latest.current.camera.get().zoom;
      const duration = hopDuration(Math.hypot(to.x - from.x, to.y - from.y) * zoom);
      const started = performance.now();
      const frame = (now: number) => {
        const progress = Math.min(1, (now - started) / duration);
        const point = arcPoint(from, to, easeInOutCubic(progress));
        place(cursor, point.x, point.y);
        if (progress < 1) cursor.frame = requestAnimationFrame(frame);
        else arrive();
      };
      cursor.frame = requestAnimationFrame(frame);
    };

    const ensure = (threadId: string) => {
      const existing = cursors.get(threadId);
      if (existing) {
        clearTimeout(existing.hide);
        clearTimeout(existing.remove);
        existing.hide = undefined;
        existing.remove = undefined;
        return existing;
      }
      let index = order.indexOf(threadId);
      if (index < 0) index = order.push(threadId) - 1;
      const parts = buildElement(host.ownerDocument, threadId, agentHue(index));
      host.append(parts.element);
      const cursor: Cursor = {
        threadId,
        index,
        ...parts,
        x: 0,
        y: 0,
        placed: false,
        moving: false,
        queue: [],
        frame: 0,
        hold: undefined,
        hide: undefined,
        remove: undefined,
      };
      cursors.set(threadId, cursor);
      return cursor;
    };

    const enqueue = (threadId: string, hops: Hop[]) => {
      const cursor = ensure(threadId);
      cursor.queue.push(...planHops(hops));
      if (cursor.queue.length > MAX_QUEUED_HOPS)
        cursor.queue.splice(0, cursor.queue.length - MAX_QUEUED_HOPS);
      if (!cursor.moving) {
        cursor.moving = true;
        step(cursor);
      }
    };

    const dispose = (cursor: Cursor) => {
      cancelAnimationFrame(cursor.frame);
      clearTimeout(cursor.hold);
      clearTimeout(cursor.hide);
      clearTimeout(cursor.remove);
      cursor.element.remove();
    };

    const clearAll = () => {
      for (const cursor of cursors.values()) dispose(cursor);
      cursors.clear();
      order.length = 0;
    };

    const snapshot = (state: ReturnType<typeof useCanvasActivityStore.getState>) => {
      seen.clear();
      for (const [frameId, layers] of Object.entries(
        state.layers[canvasActivityKey(workId, pageId)] ?? {},
      ))
        for (const [layerId, entry] of Object.entries(layers))
          seen.set(`${frameId}/${layerId}`, entry.at);
    };

    const run = (state: ReturnType<typeof useCanvasActivityStore.getState>) => {
      const key = canvasActivityKey(workId, pageId);
      const now = Date.now();
      const fresh = new Map<string, { at: number; hop: Hop }[]>();
      for (const [frameId, layers] of Object.entries(state.layers[key] ?? {}))
        for (const [layerId, entry] of Object.entries(layers)) {
          const seenKey = `${frameId}/${layerId}`;
          if ((seen.get(seenKey) ?? 0) >= entry.at) continue;
          seen.set(seenKey, entry.at);
          // Only what arrives while the canvas is open gets a pointer.
          if (now - entry.at > 1000) continue;
          const list = fresh.get(entry.threadId) ?? [];
          list.push({ at: entry.at, hop: { frameId, layerId, kind: entry.kind } });
          fresh.set(entry.threadId, list);
        }
      for (const [threadId, list] of fresh) {
        const hops = list.sort((a, b) => a.at - b.at).map((item) => item.hop);
        // After the frame has rendered the change the event follows.
        requestAnimationFrame(() => enqueue(threadId, hops));
      }
      // An agent whose turn ended (its entries are gone) stops resting on the canvas.
      const layers = state.layers[key] ?? {};
      for (const cursor of cursors.values())
        if (
          !cursor.moving &&
          cursor.hide === undefined &&
          lastLiveExpiry(layers, cursor.threadId, now) === null
        )
          scheduleHide(cursor);
    };

    snapshot(useCanvasActivityStore.getState());
    const unsubscribe = useCanvasActivityStore.subscribe(run);
    return () => {
      unsubscribe();
      clearAll();
    };
    // Another page is another room: the effect runs again, so nobody's pointer follows you there
    // and what that page already shows does not get one.
  }, [container, viewport, workId, pageId]);

  return null;
}
