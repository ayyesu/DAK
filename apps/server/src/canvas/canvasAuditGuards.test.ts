// @effect-diagnostics nodeBuiltinImport:off -- The fixture creates real temporary state directories.
import { ThreadId } from "@dak/contracts";
import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { makeCanvasLibraryStore } from "./canvasLibraryStore.ts";
import { makeCanvasTurnHistory } from "./canvasTurnHistory.ts";

const withStore = async (
  run: (store: ReturnType<typeof makeCanvasLibraryStore>, stateDir: string) => Promise<void>,
) => {
  const stateDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "dak-canvas-guards-"));
  try {
    await run(makeCanvasLibraryStore(stateDir), stateDir);
  } finally {
    NodeFS.rmSync(stateDir, { recursive: true, force: true });
  }
};

const putFrame = (store: ReturnType<typeof makeCanvasLibraryStore>) =>
  store.putFrame({
    workId: "w1",
    pageId: "page-main",
    frame: {
      id: "f1",
      title: "Frame 1",
      html: "<div>Hi</div>",
      width: 400,
      height: 300,
      expectedRevision: 0,
    },
  });

it("refuses agent writes to a locked frame but allows unlocking it", async () => {
  await withStore(async (store) => {
    await store.create({ id: "w1", title: "One" });
    await putFrame(store);
    await store.layout({
      workId: "w1",
      pageId: "page-main",
      frames: [{ id: "f1", locked: true }],
    });

    await expect(
      store.editLayers({
        workId: "w1",
        pageId: "page-main",
        edit: {
          frameId: "f1",
          mutationId: "m-locked",
          operations: [{ type: "set_text", nodeId: "anything", text: "Nope" }],
        },
      }),
    ).rejects.toThrow(/locked/);
    await expect(
      store.layout({ workId: "w1", pageId: "page-main", frames: [{ id: "f1", x: 10 }] }),
    ).rejects.toThrow(/locked/);

    // Unlocking through layout is the one change a locked frame accepts.
    const unlocked = await store.layout({
      workId: "w1",
      pageId: "page-main",
      frames: [{ id: "f1", locked: false }],
    });
    expect(unlocked.pages[0]!.frames[0]!.locked).toBeUndefined();
  });
});

it("refuses to restore the same turn twice", async () => {
  await withStore(async (store) => {
    await store.create({ id: "w1", title: "One" });
    const caller = { threadId: ThreadId.make("thread-turn"), turnId: "turn-1" };
    await store.putFrame(
      {
        workId: "w1",
        pageId: "page-main",
        frame: {
          id: "f1",
          title: "Frame 1",
          html: "<div>Hi</div>",
          width: 400,
          height: 300,
          expectedRevision: 0,
        },
      },
      undefined,
      caller,
    );

    await store.restoreTurn({ threadId: caller.threadId, turnId: "turn-1", workId: "w1" });
    expect((await store.get("w1")).pages[0]!.frames).toEqual([]);
    await expect(
      store.restoreTurn({ threadId: caller.threadId, turnId: "turn-1", workId: "w1" }),
    ).rejects.toThrow(/already restored/);
  });
});

it("bounds comment pins, fingerprints duplicate IDs, and protects other authors' threads", async () => {
  await withStore(async (store) => {
    await store.create({ id: "w1", title: "One" });
    await putFrame(store);
    const create = {
      workId: "w1",
      pageId: "page-main",
      operation: {
        type: "create" as const,
        threadId: "t1",
        messageId: "m1",
        frameId: "f1",
        layerId: null,
        x: 999_999,
        y: 10,
        text: "Off-frame pin",
      },
    };
    await expect(store.changeComments(create, { kind: "user" })).rejects.toThrow(/outside/);

    await store.changeComments(
      { ...create, operation: { ...create.operation, x: 10 } },
      { kind: "user" },
    );
    // Same IDs, different text: not an idempotent retry.
    await expect(
      store.changeComments(
        {
          workId: "w1",
          pageId: "page-main",
          operation: { ...create.operation, x: 10, text: "Different text" },
        },
        { kind: "user" },
      ),
    ).rejects.toThrow(/different comment/);
    // An agent cannot delete a person's thread outright.
    await expect(
      store.changeComments(
        {
          workId: "w1",
          pageId: "page-main",
          operation: { type: "delete", threadId: "t1" },
        },
        { kind: "agent", threadId: ThreadId.make("agent-1") },
      ),
    ).rejects.toThrow(/Only the author/);
  });
});

it("preserves comments when duplicating a canvas", async () => {
  await withStore(async (store) => {
    await store.create({ id: "w1", title: "One" });
    await putFrame(store);
    await store.changeComments(
      {
        workId: "w1",
        pageId: "page-main",
        operation: {
          type: "create",
          threadId: "t1",
          messageId: "m1",
          frameId: "f1",
          layerId: null,
          x: 10,
          y: 10,
          text: "Keep me",
        },
      },
      { kind: "user" },
    );

    await store.duplicate({ workId: "w1", id: "w2", title: "Copy" });
    const copy = await store.get("w2");
    expect(copy.pages[0]!.comments.map((thread) => thread.messages[0]!.text)).toEqual(["Keep me"]);
  });
});

it("strips forged receipts and re-attributes restored comments", async () => {
  await withStore(async (store) => {
    await store.create({ id: "w1", title: "One" });
    await putFrame(store);
    const frame = structuredClone((await store.get("w1")).pages[0]!.frames[0]!);
    const forged = {
      ...frame,
      lastLayerEdit: { mutationId: "forged", fingerprint: "forged", createdNodeIds: ["x"] },
    };
    const threadId = ThreadId.make("agent-9");
    await store.restoreFrames(
      {
        workId: "w1",
        pageId: "page-main",
        frames: [forged],
        removeFrameIds: [],
        comments: [
          {
            id: "t-forged",
            frameId: "f1",
            layerId: null,
            x: 5,
            y: 5,
            status: "open" as const,
            createdAt: "1999-01-01T00:00:00.000Z",
            updatedAt: "1999-01-01T00:00:00.000Z",
            messages: [
              {
                id: "m-forged",
                author: { kind: "user" as const },
                text: "Forged provenance",
                createdAt: "1999-01-01T00:00:00.000Z",
              },
            ],
          },
        ],
      },
      undefined,
      { kind: "agent", threadId },
    );

    const restored = await store.get("w1");
    expect(restored.pages[0]!.frames[0]!.lastLayerEdit).toBeUndefined();
    const [thread] = restored.pages[0]!.comments;
    expect(thread!.messages[0]!.author).toEqual({ kind: "agent", threadId });
    expect(thread!.messages[0]!.createdAt).not.toBe("1999-01-01T00:00:00.000Z");
  });
});

it("quarantines a corrupt turn-history file instead of failing every read", async () => {
  await withStore(async (_store, stateDir) => {
    const threadId = ThreadId.make("thread-corrupt");
    const directory = NodePath.join(stateDir, "design-canvases", "history");
    NodeFS.mkdirSync(directory, { recursive: true });
    const hash = NodeCrypto.createHash("sha256").update(threadId).digest("hex");
    NodeFS.writeFileSync(NodePath.join(directory, `${hash}.json`), "not json{");

    const history = makeCanvasTurnHistory(stateDir);
    await expect(history.list(threadId)).resolves.toEqual([]);
    expect(NodeFS.readdirSync(directory).filter((name) => name.includes(".corrupt-"))).toHaveLength(
      1,
    );
  });
});
