// @vitest-environment jsdom

import type { ThreadId } from "@dak/contracts";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { t } from "~/i18n";
import { useCanvasActivityStore } from "../canvasStores";
import { CanvasAgentCursors } from "./CanvasAgentCursors";

type Editor = ComponentProps<typeof CanvasAgentCursors>["editor"];

const FRAME = { id: "f1", x: 100, y: 50, width: 400, height: 300 };

const editorFor = (pageId: string) =>
  ({
    work: { id: "w" },
    page: { id: pageId },
    frame: (id: string) => (id === FRAME.id ? FRAME : undefined),
    elementFor: () => null,
    camera: { get: () => ({ x: 0, y: 0, zoom: 1 }) },
  }) as unknown as Editor;

const activity = (
  threadId: string,
  options: { kind?: "read" | "write" | "edit" | "delete"; ended?: boolean; pageId?: string } = {},
) =>
  useCanvasActivityStore.getState().record({
    type: "activity",
    workId: "w",
    pageId: options.pageId ?? "p",
    frameIds: ["f1"],
    threadId: threadId as ThreadId,
    expiresAt: new Date(Date.now() + 10_000).toISOString(),
    ...(options.kind ? { kind: options.kind } : {}),
    ...(options.ended ? { ended: true } : {}),
  } as never);

let root: Root;
let host: HTMLDivElement;
let surface: HTMLDivElement;
// Refs are stable in the app; a new object each render would re-run the effect for no reason.
const hostRef = { current: null as HTMLElement | null };
const surfaceRef = { current: null as HTMLElement | null };

const cursors = () => [...host.querySelectorAll<HTMLElement>("[data-canvas-agent-cursor]")];

async function mount(pageId = "p") {
  await act(() =>
    root.render(
      <CanvasAgentCursors editor={editorFor(pageId)} container={hostRef} viewport={surfaceRef} />,
    ),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  // Reduced motion: the pointer jumps, which makes where it lands exact.
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  useCanvasActivityStore.setState({ frames: {}, layers: {} });
  host = document.createElement("div");
  surface = document.createElement("div");
  hostRef.current = host;
  surfaceRef.current = surface;
  document.body.append(host, surface);
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await act(() => root.unmount());
  host.remove();
  surface.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("CanvasAgentCursors", () => {
  it("shows a pointer where the agent works, labelled with what it is doing", async () => {
    await mount();
    await act(() => activity("agent-1", { kind: "edit" }));

    const [cursor] = cursors();
    expect(cursors()).toHaveLength(1);
    // A whole frame: near its top-left corner (a fifth of its width and 15% of its height in).
    expect(cursor?.style.getPropertyValue("--agent-x")).toBe("180");
    expect(cursor?.style.getPropertyValue("--agent-y")).toBe("95");
    expect(cursor?.style.opacity).toBe("1");
    expect(cursor?.textContent).toBe(
      `${t("workspace:canvasAgentCursorName")} · ${t("workspace:canvasAgentCursorEditing")}`,
    );
  });

  it("gives each agent its own pointer, number and hue", async () => {
    await mount();
    await act(() => activity("agent-1", { kind: "read" }));
    // Time is frozen here; a later event is one that arrived after the first.
    await act(() => vi.advanceTimersByTimeAsync(5));
    await act(() => activity("agent-2", { kind: "write" }));

    const [first, second] = cursors();
    expect(cursors()).toHaveLength(2);
    expect(first?.textContent).toContain(t("workspace:canvasAgentCursorName"));
    expect(second?.textContent).toContain(t("workspace:canvasAgentCursorNameN", { n: 2 }));
    expect(first?.style.filter).toContain("hue-rotate(0deg)");
    expect(second?.style.filter).toContain("hue-rotate(70deg)");
  });

  it("lets the pointer rest after the last hop, then fades it away and removes it", async () => {
    await mount();
    await act(() => activity("agent-1", { kind: "edit" }));
    const [cursor] = cursors();

    // Its turn ends: the entries go, so it lingers briefly and fades.
    await act(() => activity("agent-1", { ended: true }));
    await act(() => vi.advanceTimersByTimeAsync(160));
    expect(cursor?.style.opacity).toBe("1");
    await act(() => vi.advanceTimersByTimeAsync(800));
    expect(cursor?.style.opacity).toBe("0");
    await act(() => vi.advanceTimersByTimeAsync(400));
    expect(cursors()).toHaveLength(0);
  });

  it("shows no pointer for what was already there when the canvas opened", async () => {
    activity("agent-1", { kind: "edit" });
    await mount();
    expect(cursors()).toHaveLength(0);
  });

  it("does not carry a pointer to another page, and shows the new page's own", async () => {
    await mount("p");
    await act(() => activity("agent-1", { kind: "edit" }));
    expect(cursors()).toHaveLength(1);

    await mount("other");
    expect(cursors()).toHaveLength(0);

    await act(() => vi.advanceTimersByTimeAsync(5));
    await act(() => activity("agent-1", { kind: "edit", pageId: "other" }));
    expect(cursors()).toHaveLength(1);
  });

  it("skips a frame it cannot find instead of throwing", async () => {
    await mount();
    await act(() =>
      useCanvasActivityStore.getState().record({
        type: "activity",
        workId: "w",
        pageId: "p",
        frameIds: ["missing"],
        threadId: "agent-1" as ThreadId,
        expiresAt: new Date(Date.now() + 10_000).toISOString(),
        kind: "edit",
      } as never),
    );
    expect(cursors().every((cursor) => cursor.style.opacity !== "1")).toBe(true);
  });
});
