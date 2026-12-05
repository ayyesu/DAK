import type { CanvasChangedEvent, CanvasWork } from "@dak/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("~/nativeApi", () => ({ ensureNativeApi: () => ({ canvas: { get: api.get } }) }));

import { QueryClient } from "~/lib/reactQueryShim";
import {
  canvasWorkQueryKey,
  canvasWorkQueryOptions,
  handleCanvasChanged,
  storeCanvasWork,
} from "./canvasWorkCache";

const work = (updatedAt: string, frames: string[] = []): CanvasWork =>
  ({
    id: "w1",
    title: "Work",
    updatedAt,
    pages: [{ id: "p1", frames: frames.map((id) => ({ id })) }],
    assets: [],
  }) as unknown as CanvasWork;

/** A change the cache cannot apply as a delta (a new frame): only a refetch catches up. */
const newFrameEvent = (updatedAt: string) =>
  ({ type: "changed", scope: "work", workId: "w1", updatedAt }) as CanvasChangedEvent;

const cached = (client: QueryClient) =>
  client.getQueryData<CanvasWork>(canvasWorkQueryKey("w1"))?.pages[0]?.frames.map((f) => f.id);
const settle = async () => {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
};

describe("canvas work cache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    api.get.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  async function loaded(initial: CanvasWork) {
    const client = new QueryClient();
    api.get.mockResolvedValueOnce(initial);
    await client.fetchQuery(canvasWorkQueryOptions("w1"));
    return client;
  }

  it("keeps the work on screen while an unapplied change refetches it", async () => {
    const client = await loaded(work("2026-01-01T00:00:00.000Z"));
    api.get.mockResolvedValueOnce(work("2026-01-01T00:00:05.000Z", ["new"]));

    handleCanvasChanged(client, newFrameEvent("2026-01-01T00:00:05.000Z"));
    expect(cached(client)).toEqual([]);
    await settle();

    expect(cached(client)).toEqual(["new"]);
  });

  it("retries a failed refetch instead of leaving the work stale", async () => {
    const client = await loaded(work("2026-01-01T00:00:00.000Z"));
    api.get
      .mockRejectedValueOnce(new Error("busy"))
      .mockRejectedValueOnce(new Error("busy"))
      .mockResolvedValueOnce(work("2026-01-01T00:00:05.000Z", ["new"]));

    handleCanvasChanged(client, newFrameEvent("2026-01-01T00:00:05.000Z"));
    await settle();
    expect(cached(client)).toEqual([]);
    await vi.advanceTimersByTimeAsync(500);
    await vi.advanceTimersByTimeAsync(2_000);

    expect(api.get).toHaveBeenCalledTimes(4);
    expect(cached(client)).toEqual(["new"]);
  });

  it("does not let a refetch that raced a newer write take the work backwards", async () => {
    const client = await loaded(work("2026-01-01T00:00:00.000Z"));
    let finish!: (value: CanvasWork) => void;
    api.get.mockReturnValueOnce(new Promise<CanvasWork>((resolve) => (finish = resolve)));
    handleCanvasChanged(client, newFrameEvent("2026-01-01T00:00:05.000Z"));
    await settle();
    storeCanvasWork(client, work("2026-01-01T00:00:09.000Z", ["written"]));
    finish(work("2026-01-01T00:00:05.000Z", ["older"]));
    await settle();

    expect(cached(client)).toEqual(["written"]);
  });

  it("refreshes the library's summaries at a calm pace while an agent streams edits", async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    // An agent edits a work many times a second; nothing is cached, so each is just noted.
    for (let at = 0; at < 20; at++) {
      handleCanvasChanged(
        client,
        newFrameEvent(`2026-01-01T00:00:${String(at).padStart(2, "0")}.000Z`),
      );
      await vi.advanceTimersByTimeAsync(25);
    }
    expect(invalidate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(700);

    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("still refreshes the library promptly when the library itself changed", async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    handleCanvasChanged(client, { type: "changed", scope: "library" } as CanvasChangedEvent);
    await vi.advanceTimersByTimeAsync(150);

    expect(invalidate).toHaveBeenCalledTimes(1);
  });
});
