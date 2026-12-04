import type { ThreadId } from "@dak/contracts";
import { describe, expect, it } from "vite-plus/test";

import { latestAgentFrame } from "./canvasStores";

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
