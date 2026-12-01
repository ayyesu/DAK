import { describe, expect, it } from "vite-plus/test";

import { clampLibraryOffset } from "./CanvasLibraryView";

describe("clampLibraryOffset", () => {
  it("keeps an offset that is still within range", () => {
    expect(clampLibraryOffset(50, 120, 50)).toBe(50);
  });

  it("moves back to the last page when offset is past the end", () => {
    expect(clampLibraryOffset(100, 51, 50)).toBe(50);
    expect(clampLibraryOffset(100, 50, 50)).toBe(0);
  });

  it("returns zero for empty results or a zero offset", () => {
    expect(clampLibraryOffset(50, 0, 50)).toBe(0);
    expect(clampLibraryOffset(0, 25, 50)).toBe(0);
  });
});
