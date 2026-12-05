import { assert, describe, it } from "@effect/vitest";

import { CanvasToolkit } from "./canvas/tools.ts";
import { HtmlToolkit } from "./html/tools.ts";

// Agents choose between html_render and the Design canvas from tool names and
// descriptions alone (and, in harnesses that defer MCP tools, from keyword
// search over them). These tests keep both sides pointing at each other.
describe("visual tool routing descriptions", () => {
  const html = HtmlToolkit.tools;
  const canvas = CanvasToolkit.tools;

  it("tells html tools they are not for design deliverables", () => {
    for (const tool of [html.html_render, html.html_preview]) {
      assert.include(tool.description ?? "", "Design canvas");
      assert.include(tool.description ?? "", "dak_canvas_guide");
    }
  });

  it("makes the canvas entry points findable by design vocabulary", () => {
    for (const tool of [canvas.dak_canvas_guide, canvas.dak_canvas_create]) {
      const description = (tool.description ?? "").toLowerCase();
      assert.include(description, "design");
      assert.include(description, "website");
    }
    assert.include(canvas.dak_canvas_guide.description ?? "", "html_render");
    assert.include(canvas.dak_canvas_create.description ?? "", "dak_canvas_guide");
  });
});
