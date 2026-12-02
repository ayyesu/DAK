import { describe, expect, it } from "vite-plus/test";

import {
  agentHue,
  arcPoint,
  clipRect,
  easeInOutCubic,
  hopDuration,
  lastLiveExpiry,
  lingerMs,
  MAX_HOPS_PER_EVENT,
  planHops,
  targetPoint,
} from "./canvasAgentCursor.logic";

describe("hopDuration", () => {
  it("scales with distance inside a range that never teleports or crawls", () => {
    expect(hopDuration(0)).toBe(220);
    expect(hopDuration(400)).toBe(400);
    expect(hopDuration(100_000)).toBe(800);
    expect(hopDuration(Number.NaN)).toBe(220);
    expect(hopDuration(-50)).toBe(220);
  });
});

describe("easeInOutCubic", () => {
  it("runs from 0 to 1, slow at both ends", () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBe(0.5);
    expect(easeInOutCubic(0.1)).toBeLessThan(0.1);
    expect(easeInOutCubic(0.9)).toBeGreaterThan(0.9);
  });
});

describe("arcPoint", () => {
  const from = { x: 0, y: 0 };
  const to = { x: 400, y: 0 };

  it("starts at the start and ends at the end", () => {
    expect(arcPoint(from, to, 0)).toEqual(from);
    expect(arcPoint(from, to, 1)).toEqual(to);
  });

  it("bends to one side in between instead of following the straight line", () => {
    const middle = arcPoint(from, to, 0.5);
    expect(middle.x).toBeCloseTo(200);
    expect(Math.abs(middle.y)).toBeGreaterThan(10);
  });

  it("caps the bend and copes with a hop of no length", () => {
    expect(Math.abs(arcPoint(from, { x: 100_000, y: 0 }, 0.5).y)).toBeLessThanOrEqual(30);
    expect(arcPoint(from, from, 0.5)).toEqual(from);
  });
});

describe("targetPoint", () => {
  const rect = { x: 100, y: 200, width: 300, height: 100 };

  it("rests in the middle of a layer", () => {
    expect(targetPoint(rect, false)).toEqual({ x: 250, y: 250 });
  });

  it("rests near the corner of a whole frame, however large", () => {
    expect(targetPoint({ x: 0, y: 0, width: 4000, height: 3000 }, true)).toEqual({ x: 120, y: 90 });
    expect(targetPoint({ x: 0, y: 0, width: 100, height: 100 }, true)).toEqual({ x: 20, y: 15 });
  });
});

describe("clipRect", () => {
  const outer = { x: 0, y: 0, width: 100, height: 100 };

  it("cuts to the outer rect and drops what is wholly outside", () => {
    expect(clipRect({ x: 50, y: 50, width: 100, height: 100 }, outer)).toEqual({
      x: 50,
      y: 50,
      width: 50,
      height: 50,
    });
    expect(clipRect({ x: 200, y: 0, width: 10, height: 10 }, outer)).toBeNull();
    expect(clipRect({ x: 100, y: 0, width: 10, height: 10 }, outer)).toBeNull();
  });
});

describe("planHops", () => {
  it("keeps a short list whole", () => {
    expect(planHops([1, 2, 3])).toEqual([1, 2, 3]);
  });

  it("thins a burst to the first hops and the last", () => {
    const burst = Array.from({ length: 40 }, (_, index) => index);
    const planned = planHops(burst);
    expect(planned).toHaveLength(MAX_HOPS_PER_EVENT);
    expect(planned.slice(0, -1)).toEqual([0, 1, 2, 3, 4]);
    expect(planned.at(-1)).toBe(39);
  });
});

describe("agentHue", () => {
  it("keeps the first agent's colour and separates the next ones", () => {
    expect(agentHue(0)).toBe(0);
    expect(agentHue(1)).toBe(70);
    expect(new Set([0, 1, 2, 3, 4].map(agentHue)).size).toBe(5);
  });
});

describe("lastLiveExpiry and lingerMs", () => {
  const layers = {
    frameA: {
      one: { threadId: "agent-1", expiresAt: 5_000 },
      two: { threadId: "agent-2", expiresAt: 9_000 },
    },
    frameB: { three: { threadId: "agent-1", expiresAt: 7_000 } },
  };

  it("finds the latest live expiry for one agent, ignoring the others and the expired", () => {
    expect(lastLiveExpiry(layers, "agent-1", 1_000)).toBe(7_000);
    expect(lastLiveExpiry(layers, "agent-1", 6_000)).toBe(7_000);
    expect(lastLiveExpiry(layers, "agent-1", 7_000)).toBeNull();
    expect(lastLiveExpiry(layers, "agent-3", 0)).toBeNull();
  });

  it("lingers for the rest of the lease, within bounds", () => {
    expect(lingerMs(null, 0)).toBe(800);
    expect(lingerMs(100, 0)).toBe(800);
    expect(lingerMs(2_000, 0)).toBe(2_000);
    expect(lingerMs(60_000, 0)).toBe(3_000);
  });
});
