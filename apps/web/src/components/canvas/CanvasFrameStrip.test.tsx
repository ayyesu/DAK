// @vitest-environment jsdom

import type { DesignFrame } from "@dak/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { CanvasFrameStrip, canvasFrameStripScale } from "./CanvasFrameStrip";

vi.mock("./editor/CanvasFramePreview", () => ({ CanvasFramePreview: () => null }));

const THUMB_HEIGHT = 112;
const FRAME_GAP = 18;
const MORE_TILE_RESERVED = 36 + FRAME_GAP;

let observers: ResizeObserverCallback[] = [];
let root: Root;
let container: HTMLDivElement;

function frame(id: string, width: number, height: number): DesignFrame {
  return {
    id,
    title: id,
    x: 0,
    y: 0,
    width,
    height,
    revision: 1,
    layers: { roots: [], nodes: [] },
  };
}

async function renderStrip(frames: DesignFrame[], width: number) {
  await act(() => root.render(<CanvasFrameStrip frames={frames} onOpenFrame={() => undefined} />));
  const entry = { contentRect: { width, height: THUMB_HEIGHT } } as ResizeObserverEntry;
  await act(() => {
    for (const callback of observers) callback([entry], {} as ResizeObserver);
  });
}

function widths() {
  return Array.from(container.querySelectorAll("button[aria-label]")).map((button) =>
    Number.parseFloat((button as HTMLButtonElement).style.width),
  );
}

beforeEach(() => {
  observers = [];
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        observers.push(callback);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("canvasFrameStripScale", () => {
  it("fits frames to the measured width at normal card widths", async () => {
    const frames = [frame("wide", 120, 80), frame("second", 120, 80)];
    const expected = canvasFrameStripScale(frames, 0, 268);

    await renderStrip(frames, 268);

    expect(expected).toBeCloseTo((268 - FRAME_GAP) / 240);
    expect(widths()).toEqual([120 * expected, 120 * expected]);
  });

  it("keeps thumbnails positive in narrow containers", async () => {
    const frames = [frame("wide", 120, 80), frame("second", 120, 80)];

    await renderStrip(frames, 40);

    const expected = canvasFrameStripScale(frames, 0, 40);
    expect(expected).toBeGreaterThan(0);
    expect(widths()).toEqual([120 * expected, 120 * expected]);
  });

  it("clamps thumbnails to zero when the container is too narrow", async () => {
    const frames = [frame("wide", 120, 80), frame("second", 120, 80)];

    await renderStrip(frames, 10);

    expect(canvasFrameStripScale(frames, 0, 10)).toBe(0);
    expect(widths()).toEqual([0, 0]);
  });

  it("reserves room for the overflow tile with additional frames", async () => {
    const frames = [
      frame("one", 100, 80),
      frame("two", 100, 80),
      frame("three", 100, 80),
      frame("four", 100, 80),
      frame("five", 100, 80),
    ];
    const shown = frames.slice(0, 3);
    const expected = canvasFrameStripScale(shown, MORE_TILE_RESERVED, 268);

    await renderStrip(frames, 268);

    expect(container.querySelector('[data-canvas-strip-more="2"]')).not.toBeNull();
    expect(
      Array.from(container.querySelectorAll("button[aria-label]")).map((button) =>
        button.getAttribute("aria-label"),
      ),
    ).toEqual(["one", "two", "three", expect.any(String)]);
    expect(widths().slice(0, 3)).toEqual([100 * expected, 100 * expected, 100 * expected]);
  });
});
