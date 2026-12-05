import type { ThreadId } from "@dak/contracts";
import { describe, expect, it } from "vite-plus/test";

import { latestAgentFrame, liveAgentThreads, useCanvasFollowStore } from "./canvasStores";

const thread = "thread-1" as ThreadId;

describe("latestAgentFrame", () => {
  it("picks the live frame whose activity ends last, on any page of the work", () => {
    const state = {
      frames: {
        "w1/p1": { a: { threadId: thread, expiresAt: 1_000 } },
        "w1/p2": {
          b: { threadId: thread, expiresAt: 3_000 },
          c: { threadId: thread, expiresAt: 2_000 },
        },
        "w2/p9": { z: { threadId: thread, expiresAt: 9_000 } },
      },
    };
    expect(latestAgentFrame(state, "w1", 500)).toEqual({
      pageId: "p2",
      frameId: "b",
      threadId: thread,
    });
  });

  it("ignores expired activity and other works", () => {
    const state = {
      frames: {
        "w1/p1": { a: { threadId: thread, expiresAt: 400 } },
        "w2/p1": { z: { threadId: thread, expiresAt: 9_000 } },
      },
    };
    expect(latestAgentFrame(state, "w1", 500)).toBeNull();
  });
});

describe("with several agents in one work", () => {
  const a = "thread-a" as ThreadId;
  const b = "thread-b" as ThreadId;
  const state = {
    frames: {
      "w1/p1": {
        x: { threadId: a, expiresAt: 5_000 },
        y: { threadId: b, expiresAt: 9_000 },
      },
    },
  };

  it("stays on one agent instead of jumping to whichever wrote last", () => {
    expect(latestAgentFrame(state, "w1", 500)?.threadId).toBe(a);
    const moved = {
      frames: { "w1/p1": { ...state.frames["w1/p1"], x: { threadId: a, expiresAt: 9_500 } } },
    };
    expect(latestAgentFrame(moved, "w1", 500)?.threadId).toBe(a);
  });

  it("prefers the agent the person is chatting with", () => {
    expect(latestAgentFrame(state, "w1", 500, b)).toEqual({
      pageId: "p1",
      frameId: "y",
      threadId: b,
    });
  });

  it("falls back when the preferred agent is not working", () => {
    expect(latestAgentFrame(state, "w1", 500, "thread-z" as ThreadId)?.threadId).toBe(a);
  });

  it("counts the agents working, not their frames", () => {
    expect(liveAgentThreads(state, "w1", 500)).toEqual([a, b]);
    expect(liveAgentThreads(state, "w1", 6_000)).toEqual([b]);
    expect(liveAgentThreads(state, "other", 500)).toEqual([]);
  });
});

describe("follow choices", () => {
  it("keeps following off for a work the person turned it off for", () => {
    const store = useCanvasFollowStore.getState();
    store.chooseFollowing("w9", true);
    expect(useCanvasFollowStore.getState().following["w9"]).toBe(true);
    store.chooseFollowing("w9", false);
    expect(useCanvasFollowStore.getState().following["w9"]).toBeUndefined();
    expect(useCanvasFollowStore.getState().declined["w9"]).toBe(true);
  });

  it("does not count the camera switching it off as the person's choice", () => {
    const store = useCanvasFollowStore.getState();
    store.setFollowing("w8", true);
    store.setFollowing("w8", false);
    expect(useCanvasFollowStore.getState().declined["w8"]).toBeUndefined();
  });
});
