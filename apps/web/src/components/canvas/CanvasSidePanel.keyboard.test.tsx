// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { CanvasSidePanel } from "./CanvasSidePanel";

const mocks = vi.hoisted(() => ({
  camera: {
    get: vi.fn(() => ({ x: 0, y: 0, zoom: 1 })),
    preview: vi.fn(),
    commit: vi.fn(),
  },
}));

vi.mock("./editor/CanvasEditorContext", () => ({
  useCanvasEditor: () => ({ camera: mocks.camera }),
}));
vi.mock("~/store", () => ({ useStore: () => null }));

let root: Root;
let container: HTMLDivElement;

async function renderPanel(maxWidth?: number) {
  await act(() =>
    root.render(
      <CanvasSidePanel
        tab="layers"
        onTab={() => undefined}
        commentCount={0}
        hidden={false}
        {...(maxWidth === undefined ? {} : { maxWidth })}
        panels={{ chat: null, layers: null, comments: null }}
      />,
    ),
  );
}

async function press(key: string) {
  const separator = container.querySelector('[role="separator"]') as HTMLElement;
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  await act(() => separator.dispatchEvent(event));
  return event;
}

function currentWidth() {
  return Number(container.querySelector('[role="separator"]')?.getAttribute("aria-valuenow"));
}

function lastPreviewX() {
  const calls = mocks.camera.preview.mock.calls;
  return (calls.at(-1)?.[0] as { x?: number } | undefined)?.x;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(Element.prototype, "getAnimations", {
    configurable: true,
    value: () => [],
  });
  localStorage.clear();
  vi.clearAllMocks();
  mocks.camera.get.mockReturnValue({ x: 0, y: 0, zoom: 1 });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("canvas side panel keyboard resizing", () => {
  it("resizes with arrows, Home and End through settle", async () => {
    await renderPanel();
    expect(currentWidth()).toBe(240);

    expect((await press("ArrowLeft")).defaultPrevented).toBe(true);
    expect(currentWidth()).toBe(224);
    expect(lastPreviewX()).toBe(16);

    expect((await press("ArrowRight")).defaultPrevented).toBe(true);
    expect(currentWidth()).toBe(240);
    expect(lastPreviewX()).toBe(-16);

    expect((await press("Home")).defaultPrevented).toBe(true);
    expect(currentWidth()).toBe(200);
    expect(lastPreviewX()).toBe(40);

    expect((await press("End")).defaultPrevented).toBe(true);
    expect(currentWidth()).toBe(560);
    expect(lastPreviewX()).toBe(-360);

    expect((container.querySelector("aside") as HTMLElement).style.width).toBe("560px");
    expect(localStorage.getItem("dak:canvas-left-width:layers")).toBe("560");
    expect(mocks.camera.commit).toHaveBeenCalled();
  });

  it("caps the panel to maxWidth", async () => {
    await renderPanel(300);
    const separator = container.querySelector('[role="separator"]') as HTMLElement;

    expect(currentWidth()).toBe(240);
    expect(separator.getAttribute("aria-valuemax")).toBe("300");

    expect((await press("End")).defaultPrevented).toBe(true);
    expect(currentWidth()).toBe(300);
    expect(separator.getAttribute("aria-valuemax")).toBe("300");
  });
});
