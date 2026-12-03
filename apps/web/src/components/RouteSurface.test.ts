import { describe, expect, it } from "vite-plus/test";

import { routeSurfaceHeaderClassName } from "./RouteSurface";

const tokens = (input: Partial<Parameters<typeof routeSurfaceHeaderClassName>[0]> = {}) =>
  routeSurfaceHeaderClassName({
    electron: false,
    divider: true,
    windowControlsGutter: true,
    ...input,
  }).split(/\s+/);

// A route's top bar is the desktop title bar: these are the tokens that keep its buttons clear
// of minimise, maximise, close and the sidebar toggle, and keep the window draggable.
describe("routeSurfaceHeaderClassName", () => {
  it("keeps its buttons clear of the native window controls", () => {
    expect(tokens()).toContain("wco:pr-(--workspace-native-controls-inset)");
  });

  it("takes the shared bar height, not a fixed one, so it shares the native buttons' centre line", () => {
    const classes = tokens();
    expect(classes).toContain("h-[var(--workspace-topbar-height)]");
    expect(classes).toContain("min-h-[var(--workspace-topbar-height)]");
    expect(classes.some((token) => /^h-\d+$/.test(token))).toBe(false);
  });

  it("keeps clear of the sidebar toggle when the sidebar is collapsed", () => {
    expect(tokens().some((token) => token.includes("workspace-titlebar-content-left"))).toBe(true);
  });

  it("lets the desktop window be dragged by the bar, and only there", () => {
    expect(tokens({ electron: true })).toContain("drag-region");
    expect(tokens({ electron: false })).not.toContain("drag-region");
  });

  it("drops only the right inset when the gutter is switched off", () => {
    const classes = tokens({ windowControlsGutter: false });
    expect(classes).not.toContain("wco:pr-(--workspace-native-controls-inset)");
    expect(classes.some((token) => token.includes("workspace-titlebar-content-left"))).toBe(true);
  });

  it("draws the divider unless asked not to, and lets the caller's classes come last", () => {
    expect(tokens()).toContain("border-b");
    expect(tokens({ divider: false })).not.toContain("border-b");
    expect(tokens({ className: "bg-card" }).at(-1)).toBe("bg-card");
  });
});
