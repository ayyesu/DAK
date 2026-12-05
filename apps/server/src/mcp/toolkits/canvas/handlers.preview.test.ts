import { describe, expect, it } from "vite-plus/test";

import { resolveCanvasPreviewFrame } from "./handlers.ts";

type Work = Parameters<typeof resolveCanvasPreviewFrame>[0];

const work = {
  cover: { pageId: "p2", frameId: "f-cover" },
  pages: [
    {
      id: "p1",
      frames: [
        { id: "f1", title: "First" },
        { id: "f2", title: "Second" },
      ],
    },
    {
      id: "p2",
      frames: [
        { id: "f3", title: "Other" },
        { id: "f-cover", title: "Cover" },
      ],
    },
  ],
} as unknown as Work;

describe("resolveCanvasPreviewFrame", () => {
  it("defaults to the first page's first frame", () => {
    const { page, frame } = resolveCanvasPreviewFrame(work, {});
    expect(page.id).toBe("p1");
    expect(frame.id).toBe("f1");
  });

  it("falls back to the chat's bound page, then the page's cover frame", () => {
    const bound = resolveCanvasPreviewFrame(work, { boundPageId: "p2" });
    expect(bound.page.id).toBe("p2");
    expect(bound.frame.id).toBe("f-cover");
  });

  it("honours explicit page and frame ids", () => {
    const { page, frame } = resolveCanvasPreviewFrame(work, { pageId: "p1", frameId: "f2" });
    expect(page.id).toBe("p1");
    expect(frame.id).toBe("f2");
  });

  it("refuses unknown pages and frames instead of previewing the wrong thing", () => {
    expect(() => resolveCanvasPreviewFrame(work, { pageId: "nope" })).toThrow("page not found");
    expect(() => resolveCanvasPreviewFrame(work, { frameId: "nope" })).toThrow("frame not found");
  });
});
