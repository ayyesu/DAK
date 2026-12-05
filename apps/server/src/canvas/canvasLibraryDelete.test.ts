// @effect-diagnostics nodeBuiltinImport:off -- The fixture creates real temporary state directories.
import type { CanvasStreamEvent } from "@dak/contracts";
import { expect, it } from "@effect/vitest";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";

const withStore = async (
  run: (store: ReturnType<typeof makeCanvasLibraryStore>) => Promise<void>,
) => {
  const stateDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "dak-canvas-delete-"));
  try {
    await run(makeCanvasLibraryStore(stateDir));
  } finally {
    NodeFS.rmSync(stateDir, { recursive: true, force: true });
  }
};

it("deletes a design from the library and tells subscribers to refresh", async () => {
  await withStore(async (store) => {
    await store.create({ id: "keep", title: "Keep" });
    await store.create({ id: "gone", title: "Gone" });
    const events: CanvasStreamEvent[] = [];
    const unsubscribe = store.subscribe((event) => events.push(event));

    await store.delete({ id: "gone" });
    unsubscribe();

    const listed = await store.list({});
    expect(listed.works.map((work) => work.id)).toEqual(["keep"]);
    await expect(store.get("gone")).rejects.toThrow();
    expect(events).toContainEqual({ type: "changed" });
  });
});

it("treats deleting a design that is already gone as done", async () => {
  await withStore(async (store) => {
    await store.create({ id: "once", title: "Once" });
    await store.delete({ id: "once" });
    await expect(store.delete({ id: "once" })).resolves.toBeUndefined();
  });
});

it("does not delete folders", async () => {
  await withStore(async (store) => {
    await store.createFolder({ id: "folder", title: "Folder" });
    await expect(store.delete({ id: "folder" })).rejects.toThrow("Only designs can be deleted.");
    expect((await store.list({})).folders.map((folder) => folder.id)).toEqual(["folder"]);
  });
});

it("leaves the other designs, and what they hold, untouched", async () => {
  await withStore(async (store) => {
    await store.create({ id: "a", title: "A" });
    await store.create({ id: "b", title: "B" });
    const before = await store.get("b");
    await store.delete({ id: "a" });
    expect(await store.get("b")).toEqual(before);
  });
});
