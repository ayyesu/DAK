import { designSvgAttributeProblem, DESIGN_SVG_TAGS } from "@dak/shared/designCanvasSvg";
import { describe, expect, it } from "vite-plus/test";

import { CANVAS_SHAPE_TOOLS } from "../canvasStores";
import {
  CANVAS_LINE_MIN_BOX,
  isLineShape,
  lineDrag,
  lineEndpoints,
  shapeLayerMarkup,
  shapeLayerName,
  shapePreview,
} from "./canvasShapes";

const BOX = { left: 10, top: 20, width: 120, height: 80 };
const NO_FLIP = { x: false, y: false };

/** Every `name="value"` of every tag in a markup string. */
function attributesOf(markup: string) {
  const found: { tag: string; name: string; value: string }[] = [];
  for (const tag of markup.matchAll(/<([A-Za-z]+)((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/g)) {
    for (const attribute of tag[2]!.matchAll(/([\w:-]+)="([^"]*)"/g))
      found.push({ tag: tag[1]!, name: attribute[1]!, value: attribute[2]! });
  }
  return found;
}

describe("shapeLayerMarkup", () => {
  it.each(CANVAS_SHAPE_TOOLS)("makes %s from elements and attributes layers may hold", (tool) => {
    const markup = shapeLayerMarkup(tool, BOX, NO_FLIP);
    for (const { tag, name, value } of attributesOf(markup)) {
      expect(DESIGN_SVG_TAGS.has(tag), `<${tag}> is allowed`).toBe(true);
      // The root's own style is checked by the layer rules, not the SVG attribute table.
      if (tag === "svg" && name === "style") continue;
      expect(designSvgAttributeProblem(tag, name, value), `${tag} ${name}`).toBeNull();
    }
  });

  it("names the layer so the layers panel does not call it a Frame", () => {
    expect(shapeLayerMarkup("ellipse", BOX, NO_FLIP)).toContain('data-name="Ellipse"');
    expect(shapeLayerName("star")).toBe("Star");
  });

  it("paints closed shapes with currentColor so the inspector colour recolours them", () => {
    for (const tool of CANVAS_SHAPE_TOOLS.filter((shape) => !isLineShape(shape)))
      expect(shapeLayerMarkup(tool, BOX, NO_FLIP)).toContain('fill="currentColor"');
  });

  it("places the shape in its frame at the drawn size", () => {
    expect(shapeLayerMarkup("triangle", BOX, NO_FLIP)).toContain(
      "left:10px;top:20px;width:120px;height:80px",
    );
  });

  it("keeps every polygon corner inside its 100 x 100 box", () => {
    for (const tool of ["triangle", "diamond", "pentagon", "hexagon", "star"] as const) {
      const points = /points="([^"]+)"/.exec(shapeLayerMarkup(tool, BOX, NO_FLIP))![1]!;
      for (const pair of points.split(" ")) {
        const [x, y] = pair.split(",").map(Number) as [number, number];
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(100);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(100);
      }
    }
  });
});

describe("lines and arrows", () => {
  it("runs a line from the drag's start corner to the opposite one", () => {
    expect(lineEndpoints(BOX, NO_FLIP).from).toEqual({ x: 0, y: 0 });
    expect(lineEndpoints(BOX, NO_FLIP).to).toEqual({ x: 120, y: 80 });
    expect(lineEndpoints(BOX, { x: true, y: false }).from).toEqual({ x: 120, y: 0 });
  });

  it("gives a flat line a box thick enough to click, centred on the line", () => {
    const flat = lineEndpoints({ left: 0, top: 50, width: 100, height: 0 }, NO_FLIP);
    expect(flat.box.height).toBe(CANVAS_LINE_MIN_BOX);
    expect(flat.box.top).toBe(50 - CANVAS_LINE_MIN_BOX / 2);
    expect(flat.from.y).toBe(CANVAS_LINE_MIN_BOX / 2);
    expect(flat.to.y).toBe(CANVAS_LINE_MIN_BOX / 2);
  });

  it("snaps a shift-drag to 45 degrees and draws from the centre with alt", () => {
    const snapped = lineDrag({ x: 0, y: 0 }, { x: 100, y: 12 }, { shift: true, alt: false });
    expect(snapped.rect.height).toBe(0);
    const diagonal = lineDrag({ x: 0, y: 0 }, { x: 90, y: 100 }, { shift: true, alt: false });
    expect(Math.round(diagonal.rect.width)).toBe(Math.round(diagonal.rect.height));
    const centred = lineDrag({ x: 50, y: 50 }, { x: 70, y: 50 }, { shift: false, alt: true });
    expect(centred.rect).toMatchObject({ x: 30, width: 40 });
  });

  it("remembers a drag to the left or up as a flip", () => {
    expect(lineDrag({ x: 50, y: 50 }, { x: 10, y: 80 }, { shift: false, alt: false }).flip).toEqual(
      {
        x: true,
        y: false,
      },
    );
  });

  it("draws an arrowhead with the arrow", () => {
    expect(shapeLayerMarkup("arrow", BOX, NO_FLIP)).toMatch(
      /<path d="M [^"]+ L [^"]+ M [^"]+ L [^"]+ L/,
    );
    expect(shapeLayerMarkup("line", BOX, NO_FLIP)).toContain("<line ");
  });
});

describe("shapePreview", () => {
  it("previews a flat line in a box it can draw in", () => {
    const preview = shapePreview("line", { x: 5, y: 5, width: 80, height: 0 }, NO_FLIP);
    expect(preview.rect.height).toBe(CANVAS_LINE_MIN_BOX);
  });

  it("previews closed shapes in the dragged box", () => {
    const rect = { x: 1, y: 2, width: 30, height: 40 };
    expect(shapePreview("ellipse", rect, NO_FLIP).rect).toEqual(rect);
  });
});
