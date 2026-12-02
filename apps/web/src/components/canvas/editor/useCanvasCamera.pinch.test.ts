import { describe, expect, it } from "vite-plus/test";

import { applyPinchCamera } from "./useCanvasCamera";

describe("applyPinchCamera", () => {
  const origin = { left: 100, top: 50 };

  it("pans by the midpoint delta", () => {
    const view = { x: 10, y: 20, zoom: 1 };
    const last = { x: 200, y: 100, distance: 100 };
    const next = { x: 230, y: 90, distance: 100 };
    expect(applyPinchCamera(view, last, next, origin)).toEqual({ x: 40, y: 10, zoom: 1 });
  });

  it("zooms around the midpoint when the pinch distance changes", () => {
    const view = { x: 0, y: 0, zoom: 2 };
    const last = { x: 200, y: 150, distance: 100 };
    const next = { x: 200, y: 150, distance: 200 };
    const result = applyPinchCamera(view, last, next, origin);
    // zoom doubles (factor 2) around viewport point (100,100) in screen coords
    expect(result.zoom).toBeCloseTo(4);
    expect(result.x).toBeCloseTo(-100);
    expect(result.y).toBeCloseTo(-100);
  });

  it("does not zoom when a pinch distance is zero", () => {
    const view = { x: 10, y: 20, zoom: 1.5 };
    const last = { x: 200, y: 100, distance: 0 };
    const next = { x: 210, y: 110, distance: 50 };
    expect(applyPinchCamera(view, last, next, origin)).toEqual({ x: 20, y: 30, zoom: 1.5 });
  });
});
