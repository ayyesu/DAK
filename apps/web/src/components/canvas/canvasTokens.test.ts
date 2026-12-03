// @effect-diagnostics nodeBuiltinImport:off - reads canvas sources and index.css from disk so the
// test can assert the stylesheet, not a duplicated token list, owns the editor's CSS variables.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

const CANVAS_DIR = NodeURL.fileURLToPath(new URL("./", import.meta.url));
const INDEX_CSS = NodeURL.fileURLToPath(new URL("../../index.css", import.meta.url));

/** Set per element at runtime (a camera, a gesture, a page's own colour): never in a stylesheet. */
const SET_AT_RUNTIME = new Set([
  "--canvas-zoom",
  "--canvas-x",
  "--canvas-y",
  "--canvas-box-dx",
  "--canvas-box-dy",
  "--canvas-pin-scale",
  "--canvas-page-color",
]);

function sourceFiles(dir: string): string[] {
  return NodeFS.readdirSync(dir).flatMap((name) => {
    const path = NodePath.join(dir, name);
    if (NodeFS.statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

const css = NodeFS.readFileSync(INDEX_CSS, "utf8");
const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1]!));

function tokensRead(): Map<string, string[]> {
  const read = new Map<string, string[]>();
  const pattern =
    /(--(?:canvas-[a-z0-9-]+|color-background-button-secondary(?:-hover)?|color-text-foreground-secondary))/g;
  for (const file of sourceFiles(CANVAS_DIR)) {
    for (const match of NodeFS.readFileSync(file, "utf8").matchAll(pattern)) {
      const files = read.get(match[1]!) ?? [];
      files.push(file.slice(CANVAS_DIR.length));
      read.set(match[1]!, files);
    }
  }
  return read;
}

describe("design canvas CSS tokens", () => {
  it("defines every token the editor reads", () => {
    // An unset var() voids the whole property: selection outlines, handles and chips lose their
    // colour, and the Page colour probe resolves to transparent (shown as 000000 at 0%).
    const missing = [...tokensRead()]
      .filter(([token]) => !defined.has(token) && !SET_AT_RUNTIME.has(token))
      .map(([token, files]) => `${token} (read in ${[...new Set(files)].join(", ")})`);
    expect(missing).toEqual([]);
  });

  it("keeps the opaque canvas backdrop independent of the translucent muted token", () => {
    const backdrop = /--canvas-backdrop:\s*([^;]+);/.exec(css)?.[1] ?? "";
    expect(backdrop).toContain("var(--background)");
    expect(backdrop).not.toContain("var(--muted)");
  });

  it("gives the comment tool a cursor with a fallback", () => {
    const cursor = /--canvas-comment-cursor:\s*([^;]+);/.exec(css)?.[1] ?? "";
    expect(cursor).toMatch(/url\(/);
    expect(cursor.trim().endsWith("crosshair")).toBe(true);
  });
});
