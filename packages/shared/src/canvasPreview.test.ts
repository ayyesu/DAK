import { describe, expect, it } from "vite-plus/test";

import { readCanvasPreviewReference } from "./canvasPreview.ts";
import { canvasPreviewFromToolItem } from "./toolOutput.ts";

const reference = {
  workId: "work-1",
  pageId: "page-1",
  frameId: "frame-1",
  title: "Marketing site",
  frameTitle: "Homepage hero",
  width: 1440,
  height: 900,
};

describe("readCanvasPreviewReference", () => {
  it("keeps a well-formed reference and defaults blank titles", () => {
    expect(readCanvasPreviewReference(reference)).toEqual(reference);
    expect(readCanvasPreviewReference({ ...reference, title: "  ", frameTitle: "" })).toEqual({
      ...reference,
      title: "Design",
      frameTitle: "Frame",
    });
  });

  it("rejects references without bounded ids or a positive size", () => {
    expect(readCanvasPreviewReference({ ...reference, workId: "" })).toBeUndefined();
    expect(readCanvasPreviewReference({ ...reference, frameId: 4 })).toBeUndefined();
    expect(readCanvasPreviewReference({ ...reference, width: 0 })).toBeUndefined();
    expect(readCanvasPreviewReference({ ...reference, height: Number.NaN })).toBeUndefined();
    expect(readCanvasPreviewReference(undefined)).toBeUndefined();
  });

  it("clamps oversized frame sides", () => {
    expect(readCanvasPreviewReference({ ...reference, width: 99_999 })?.width).toBe(16_384);
  });
});

describe("canvasPreviewFromToolItem", () => {
  const output = JSON.stringify({ canvasPreview: reference, message: "Shown above your reply." });

  it("reads the reference only from the preview tool's own completed output", () => {
    expect(canvasPreviewFromToolItem({ toolName: "mcp__dak__dak_canvas_preview", output })).toEqual(
      reference,
    );
    expect(
      canvasPreviewFromToolItem({ toolName: "mcp__dak__html_render", output }),
    ).toBeUndefined();
    expect(
      canvasPreviewFromToolItem({
        toolName: "mcp__dak__dak_canvas_preview",
        output: JSON.stringify({ canvasPreview: reference, isError: true }),
      }),
    ).toBeUndefined();
  });

  it("reads a reference nested in a Code Mode execute result, and no other tool's", () => {
    const nested = { shown: { canvasPreview: reference } };
    expect(canvasPreviewFromToolItem({ toolName: "execute", output: nested })).toEqual(reference);
    expect(
      canvasPreviewFromToolItem({ toolName: "execute", output: JSON.stringify(nested) }),
    ).toEqual(reference);
    expect(canvasPreviewFromToolItem({ toolName: "bash", output: nested })).toBeUndefined();
  });
});
