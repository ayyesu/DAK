// Purpose: The `dak_canvas_preview` tool result's reference to one Design frame, so
// clients can show a live preview card in the thread (like `html_render`'s reference
// shows a page). The card renders the frame itself through the canvas renderer; this
// reference only carries identity rows and the frame's size for a no-shift reserved box.

export const CANVAS_PREVIEW_TOOL_NAME = "dak_canvas_preview";

/** What the `dak_canvas_preview` tool result carries so clients can show the design. */
export interface CanvasPreviewReference {
  readonly workId: string;
  readonly pageId: string;
  readonly frameId: string;
  readonly title: string;
  readonly frameTitle: string;
  /** The frame's size in design pixels, for reserving the card's box before data loads. */
  readonly width: number;
  readonly height: number;
}

const MAX_ID_LENGTH = 256;
const MAX_TITLE_LENGTH = 200;
const MAX_FRAME_SIDE = 16_384;

const boundedId = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH
    ? value
    : undefined;

const boundedTitle = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, MAX_TITLE_LENGTH) : fallback;

const boundedSide = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.min(MAX_FRAME_SIDE, Math.round(value))
    : undefined;

/** Reads a canvas preview reference out of a tool result, or undefined when it is not one. */
export function readCanvasPreviewReference(value: unknown): CanvasPreviewReference | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { workId, pageId, frameId, title, frameTitle, width, height } = value as Record<
    string,
    unknown
  >;
  const work = boundedId(workId);
  const page = boundedId(pageId);
  const frame = boundedId(frameId);
  const w = boundedSide(width);
  const h = boundedSide(height);
  if (
    work === undefined ||
    page === undefined ||
    frame === undefined ||
    w === undefined ||
    h === undefined
  )
    return undefined;
  return {
    workId: work,
    pageId: page,
    frameId: frame,
    title: boundedTitle(title, "Design"),
    frameTitle: boundedTitle(frameTitle, "Frame"),
    width: w,
    height: h,
  };
}

/** Whether two references point at the same frame of the same design. */
export function canvasPreviewReferencesEqual(
  left: CanvasPreviewReference,
  right: CanvasPreviewReference,
): boolean {
  return (
    left.workId === right.workId &&
    left.pageId === right.pageId &&
    left.frameId === right.frameId &&
    left.title === right.title &&
    left.frameTitle === right.frameTitle &&
    left.width === right.width &&
    left.height === right.height
  );
}
