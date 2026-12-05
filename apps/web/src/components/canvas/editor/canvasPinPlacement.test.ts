import { describe, expect, it } from "vite-plus/test";

import { fitCardInViewport } from "./canvasPinPlacement";

const viewport = { left: 0, top: 0, right: 800, bottom: 600 };

describe("fitCardInViewport", () => {
  it("does not move a card that already fits", () => {
    expect(fitCardInViewport({ left: 100, top: 100, right: 372, bottom: 300 }, viewport)).toEqual({
      x: 0,
      y: 0,
    });
  });

  it("shifts a card open at the right edge back inside", () => {
    // A pin at x=700 opens its card to the right: 700 + 272 wide.
    expect(fitCardInViewport({ left: 700, top: 100, right: 972, bottom: 300 }, viewport)).toEqual({
      x: -180,
      y: 0,
    });
  });

  it("shifts a card open at the bottom edge back inside", () => {
    expect(fitCardInViewport({ left: 100, top: 500, right: 372, bottom: 700 }, viewport)).toEqual({
      x: 0,
      y: -108,
    });
  });

  it("aligns a card wider than the viewport to the margin", () => {
    expect(fitCardInViewport({ left: 50, top: 10, right: 950, bottom: 100 }, viewport)).toEqual({
      x: -42,
      y: 0,
    });
  });
});
