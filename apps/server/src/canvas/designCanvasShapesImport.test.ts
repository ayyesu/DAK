import { describe, expect, it } from "vite-plus/test";

import { importDesignLayers } from "./designCanvasLayers.ts";

const shapes = [
  [
    "ellipse",
    `<svg data-name="Ellipse" data-shape="ellipse" role="img" aria-label="Ellipse" viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;left:10px;top:20px;width:120px;height:80px;display:block;overflow:visible;color:#d9d9d9"><ellipse cx="50" cy="50" rx="50" ry="50" fill="currentColor"/></svg>`,
  ],
  [
    "line",
    `<svg data-name="Line" data-shape="line" role="img" aria-label="Line" viewBox="0 0 120 16" preserveAspectRatio="none" style="position:absolute;left:10px;top:20px;width:120px;height:16px;display:block;overflow:visible;color:#1e1e1e"><line x1="0" y1="8" x2="120" y2="8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`,
  ],
  [
    "arrow",
    `<svg data-name="Arrow" data-shape="arrow" role="img" aria-label="Arrow" viewBox="0 0 120 80" preserveAspectRatio="none" style="position:absolute;left:10px;top:20px;width:120px;height:80px;display:block;overflow:visible;color:#1e1e1e"><path d="M 0 0 L 120 80 M 111.4 69.3 L 120 80 L 109.4 77.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`,
  ],
] as const;

describe("importDesignLayers shape markup", () => {
  it.each(shapes)("accepts %s shape markup", (_name, markup) => {
    const parsed = importDesignLayers(markup);
    expect(parsed.nodes[0]?.type).toBe("element");
    expect(parsed.roots).toHaveLength(1);
  });

  it("accepts flat line boxes", () => {
    const parsed = importDesignLayers(
      `<svg data-name="Line" data-shape="line" role="img" aria-label="Line" viewBox="0 0 100 16" preserveAspectRatio="none" style="position:absolute;left:0px;top:0px;width:100px;height:16px;display:block;overflow:visible;color:#1e1e1e"><line x1="0" y1="8" x2="100" y2="8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`,
    );
    expect(parsed.nodes[0]?.type).toBe("element");
  });
});
