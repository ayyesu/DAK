// FILE: canvasShapes.ts
// Purpose: The shapes the draw tools make besides the rectangle (ellipse, triangle, diamond,
//          pentagon, hexagon, star, line, arrow): their geometry, the inline SVG a drawn shape is
//          stored as, and the outline the gesture previews while dragging. Pure, no DOM.
// Layer: Canvas editor logic
// Exports: lineDrag, shapeLayerName, isLineShape, shapeLabelKey, shapeLayerMarkup, shapePreview, lineEndpoints, CANVAS_LINE_MIN_BOX

import type { CanvasShapeTool } from "../canvasStores";

/** A flat line still needs a box to select it by: it is at least this thick, centred on the line. */
export const CANVAS_LINE_MIN_BOX = 16;
const SHAPE_FILL = "#d9d9d9";
const LINE_COLOR = "#1e1e1e";
const LINE_WIDTH = 2;
const ARROW_HEAD = 12;
const ARROW_HEAD_ANGLE = (28 * Math.PI) / 180;

export type ShapeBox = { left: number; top: number; width: number; height: number };

const round = (value: number) => Math.round(value * 10) / 10;

/** A regular polygon's corners (first corner up when `up`, else on the right), fitted to 0–100. */
function regularPolygon(sides: number, up: boolean): string {
  const start = up ? -Math.PI / 2 : 0;
  const corners = Array.from({ length: sides }, (_, index) => {
    const angle = start + (index * 2 * Math.PI) / sides;
    return { x: Math.cos(angle), y: Math.sin(angle) };
  });
  return fitPoints(corners);
}

/** A five-pointed star's ten corners, fitted to 0–100. */
function star(): string {
  const corners = Array.from({ length: 10 }, (_, index) => {
    const angle = -Math.PI / 2 + (index * Math.PI) / 5;
    const radius = index % 2 === 0 ? 1 : 0.382;
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  });
  return fitPoints(corners);
}

function fitPoints(points: readonly { x: number; y: number }[]): string {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const width = Math.max(...xs) - minX;
  const height = Math.max(...ys) - minY;
  return points
    .map(
      (point) =>
        `${round(((point.x - minX) / width) * 100)},${round(((point.y - minY) / height) * 100)}`,
    )
    .join(" ");
}

type Filled = { name: string; label: string; points: string | null };

/** Closed shapes, painted with `currentColor` so the inspector's colour recolours them. */
const FILLED: Readonly<Partial<Record<CanvasShapeTool, Filled>>> = {
  ellipse: { name: "Ellipse", label: "workspace:canvasToolEllipse", points: null },
  triangle: {
    name: "Triangle",
    label: "workspace:canvasToolTriangle",
    points: "50,0 100,100 0,100",
  },
  diamond: {
    name: "Diamond",
    label: "workspace:canvasToolDiamond",
    points: "50,0 100,50 50,100 0,50",
  },
  pentagon: {
    name: "Pentagon",
    label: "workspace:canvasToolPentagon",
    points: regularPolygon(5, true),
  },
  hexagon: {
    name: "Hexagon",
    label: "workspace:canvasToolHexagon",
    points: regularPolygon(6, false),
  },
  star: { name: "Star", label: "workspace:canvasToolStar", points: star() },
};

const LINES: Readonly<Partial<Record<CanvasShapeTool, { name: string; label: string }>>> = {
  line: { name: "Line", label: "workspace:canvasToolLine" },
  arrow: { name: "Arrow", label: "workspace:canvasToolArrow" },
};

/** The translation key of a shape tool's label. */
export function shapeLabelKey(tool: CanvasShapeTool): string {
  return (FILLED[tool] ?? LINES[tool])!.label;
}

/** The layer name a drawn shape gets in the layers panel. */
export function shapeLayerName(tool: CanvasShapeTool): string {
  return (FILLED[tool] ?? LINES[tool])!.name;
}

export const isLineShape = (tool: CanvasShapeTool) => tool === "line" || tool === "arrow";

/**
 * Where a line or arrow runs inside its box: from the pointer-down corner to the opposite one.
 * `flipX`/`flipY` say the drag went left or up. A flat drag runs along the middle of a box that
 * is at least {@link CANVAS_LINE_MIN_BOX} thick, so it can still be clicked.
 */
export function lineEndpoints(
  box: ShapeBox,
  flip: { x: boolean; y: boolean },
): { box: ShapeBox; from: { x: number; y: number }; to: { x: number; y: number } } {
  const flatX = box.height < 2;
  const flatY = box.width < 2;
  const width = flatY ? CANVAS_LINE_MIN_BOX : Math.max(box.width, 1);
  const height = flatX ? CANVAS_LINE_MIN_BOX : Math.max(box.height, 1);
  const placed: ShapeBox = {
    left: flatY ? box.left - (width - box.width) / 2 : box.left,
    top: flatX ? box.top - (height - box.height) / 2 : box.top,
    width,
    height,
  };
  const x1 = flatY ? width / 2 : flip.x ? width : 0;
  const x2 = flatY ? width / 2 : flip.x ? 0 : width;
  const y1 = flatX ? height / 2 : flip.y ? height : 0;
  const y2 = flatX ? height / 2 : flip.y ? 0 : height;
  return { box: placed, from: { x: x1, y: y1 }, to: { x: x2, y: y2 } };
}

/**
 * The box and direction of a line or arrow dragged from `start` to `point`. Shift snaps the angle
 * to a multiple of 45°; Alt draws it from the centre outward (both combine).
 */
export function lineDrag(
  start: { x: number; y: number },
  point: { x: number; y: number },
  modifiers: { shift: boolean; alt: boolean },
): {
  rect: { x: number; y: number; width: number; height: number };
  flip: { x: boolean; y: boolean };
} {
  let dx = point.x - start.x;
  let dy = point.y - start.y;
  if (modifiers.shift) {
    const length = Math.hypot(dx, dy);
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    // Cleaned of float noise so a snapped horizontal line is exactly flat.
    dx = Math.round(Math.cos(angle) * length * 1000) / 1000;
    dy = Math.round(Math.sin(angle) * length * 1000) / 1000;
  }
  const from = modifiers.alt ? { x: start.x - dx, y: start.y - dy } : start;
  const to = { x: start.x + dx, y: start.y + dy };
  return {
    rect: {
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
      width: Math.abs(to.x - from.x),
      height: Math.abs(to.y - from.y),
    },
    flip: { x: to.x < from.x, y: to.y < from.y },
  };
}

function arrowPath(from: { x: number; y: number }, to: { x: number; y: number }): string {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const head = Math.min(ARROW_HEAD, length * 0.5);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const wing = (turn: number) =>
    `${round(to.x - head * Math.cos(angle + turn))} ${round(to.y - head * Math.sin(angle + turn))}`;
  return `M ${round(from.x)} ${round(from.y)} L ${round(to.x)} ${round(to.y)} M ${wing(ARROW_HEAD_ANGLE)} L ${round(to.x)} ${round(to.y)} L ${wing(-ARROW_HEAD_ANGLE)}`;
}

const lineShapes = (
  tool: CanvasShapeTool,
  from: { x: number; y: number },
  to: { x: number; y: number },
  paint: string,
) => {
  const stroke = `fill="none" stroke="${paint}" stroke-width="${LINE_WIDTH}" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"`;
  return tool === "arrow"
    ? `<path d="${arrowPath(from, to)}" ${stroke}/>`
    : `<line x1="${round(from.x)}" y1="${round(from.y)}" x2="${round(to.x)}" y2="${round(to.y)}" ${stroke}/>`;
};

const filledShape = (spec: Filled, paint: string, extra = "") =>
  spec.points === null
    ? `<ellipse cx="50" cy="50" rx="50" ry="50" fill="${paint}"${extra}/>`
    : `<polygon points="${spec.points}" fill="${paint}"${extra}/>`;

/**
 * The inline SVG a drawn shape is stored as, positioned absolutely in its frame. Closed shapes
 * stretch with their box (`preserveAspectRatio="none"`); lines keep a constant stroke width.
 */
export function shapeLayerMarkup(
  tool: CanvasShapeTool,
  box: ShapeBox,
  flip: { x: boolean; y: boolean } = { x: false, y: false },
): string {
  const lineSpec = LINES[tool];
  if (lineSpec) {
    const placed = lineEndpoints(box, flip);
    return `<svg data-name="${lineSpec.name}" data-shape="${tool}" role="img" aria-label="${lineSpec.name}" viewBox="0 0 ${round(placed.box.width)} ${round(placed.box.height)}" preserveAspectRatio="none" style="position:absolute;left:${Math.round(placed.box.left)}px;top:${Math.round(placed.box.top)}px;width:${round(placed.box.width)}px;height:${round(placed.box.height)}px;display:block;overflow:visible;color:${LINE_COLOR}">${lineShapes(tool, placed.from, placed.to, "currentColor")}</svg>`;
  }
  const spec = FILLED[tool]!;
  return `<svg data-name="${spec.name}" data-shape="${tool}" role="img" aria-label="${spec.name}" viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;left:${Math.round(box.left)}px;top:${Math.round(box.top)}px;width:${Math.round(box.width)}px;height:${Math.round(box.height)}px;display:block;overflow:visible;color:${SHAPE_FILL}">${filledShape(spec, "currentColor")}</svg>`;
}

/**
 * The outline shown while a shape is dragged out, drawn in the selection colour, and the screen
 * rectangle it fills: the dragged box, except a flat line, which gets a thin box to draw in.
 */
export function shapePreview(
  tool: CanvasShapeTool,
  rect: { x: number; y: number; width: number; height: number },
  flip: { x: boolean; y: boolean },
): { html: string; rect: { x: number; y: number; width: number; height: number } } {
  const stroke = "var(--canvas-accent)";
  if (isLineShape(tool)) {
    const placed = lineEndpoints(
      { left: rect.x, top: rect.y, width: rect.width, height: rect.height },
      flip,
    );
    return {
      rect: {
        x: placed.box.left,
        y: placed.box.top,
        width: placed.box.width,
        height: placed.box.height,
      },
      html: `<svg width="${round(placed.box.width)}" height="${round(placed.box.height)}" viewBox="0 0 ${round(placed.box.width)} ${round(placed.box.height)}" preserveAspectRatio="none" style="overflow:visible;display:block">${lineShapes(tool, placed.from, placed.to, stroke)}</svg>`,
    };
  }
  const spec = FILLED[tool]!;
  return {
    rect,
    html: `<svg width="${round(rect.width)}" height="${round(rect.height)}" viewBox="0 0 100 100" preserveAspectRatio="none" style="overflow:visible;display:block">${filledShape(spec, "rgba(255,255,255,0.4)", ` stroke="${stroke}" stroke-width="1" vector-effect="non-scaling-stroke"`)}</svg>`,
  };
}
