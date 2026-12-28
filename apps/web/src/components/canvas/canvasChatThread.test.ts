import { describe, expect, it } from "vite-plus/test";
import { ThreadId } from "@dak/contracts";

import { resolveCanvasChatThread } from "./canvasChatThread";

const opening = ThreadId.make("thread-opening");
const remembered = ThreadId.make("thread-remembered");
const linked = ThreadId.make("thread-linked");
const existing = new Set([opening, remembered, linked]);

describe("resolveCanvasChatThread", () => {
  it("prefers the thread the design was opened from over the remembered chat", () => {
    expect(
      resolveCanvasChatThread({
        preferredThreadId: opening,
        rememberedThreadId: remembered,
        existingThreadIds: existing,
        linkedThreadIds: [remembered, linked],
        threadsHydrated: true,
      }),
    ).toBe(opening);
  });

  it("keeps the preferred thread while threads are still hydrating", () => {
    expect(
      resolveCanvasChatThread({
        preferredThreadId: opening,
        rememberedThreadId: remembered,
        existingThreadIds: new Set(),
        linkedThreadIds: [],
        threadsHydrated: false,
      }),
    ).toBe(opening);
  });

  it("falls back to the remembered chat when there is no preferred thread", () => {
    expect(
      resolveCanvasChatThread({
        preferredThreadId: undefined,
        rememberedThreadId: remembered,
        existingThreadIds: existing,
        linkedThreadIds: [linked],
        threadsHydrated: true,
      }),
    ).toBe(remembered);
  });

  it("falls back to the most recently linked chat when the preferred thread is gone", () => {
    expect(
      resolveCanvasChatThread({
        preferredThreadId: ThreadId.make("thread-deleted"),
        rememberedThreadId: ThreadId.make("thread-also-gone"),
        existingThreadIds: existing,
        linkedThreadIds: [linked, opening],
        threadsHydrated: true,
      }),
    ).toBe(linked);
  });

  it("returns null when nothing is known yet", () => {
    expect(
      resolveCanvasChatThread({
        preferredThreadId: undefined,
        rememberedThreadId: undefined,
        existingThreadIds: new Set(),
        linkedThreadIds: [],
        threadsHydrated: false,
      }),
    ).toBeNull();
  });
});
