import { describe, expect, it } from "vite-plus/test";

import {
  isSteerSubmitKey,
  normalizeSteerText,
  resolveSteerAgentAvailability,
} from "./steerAgent.logic";

const shell = (status: string | null, archivedAt: string | null = null) =>
  ({
    archivedAt,
    runtime: status === null ? null : { status },
  }) as unknown as Parameters<typeof resolveSteerAgentAvailability>[0];

describe("resolveSteerAgentAvailability", () => {
  it("joins a turn that is running or waiting on the user", () => {
    for (const status of ["running", "waiting"]) {
      expect(resolveSteerAgentAvailability(shell(status))).toEqual({
        available: true,
        delivery: "live",
      });
    }
  });

  it("queues behind a turn that has not started yet", () => {
    for (const status of ["preparing", "starting", "queued"]) {
      expect(resolveSteerAgentAvailability(shell(status))).toEqual({
        available: true,
        delivery: "queued",
      });
    }
  });

  it("is unavailable when nothing is working, or the thread is gone or archived", () => {
    expect(resolveSteerAgentAvailability(null)).toEqual({ available: false });
    expect(resolveSteerAgentAvailability(shell(null))).toEqual({ available: false });
    expect(resolveSteerAgentAvailability(shell("completed"))).toEqual({ available: false });
    expect(resolveSteerAgentAvailability(shell("running", "2026-01-01T00:00:00Z"))).toEqual({
      available: false,
    });
  });
});

describe("normalizeSteerText", () => {
  it("trims, and refuses text with nothing in it", () => {
    expect(normalizeSteerText("  use the blue one \n")).toBe("use the blue one");
    expect(normalizeSteerText("   \n\t")).toBeNull();
    expect(normalizeSteerText("")).toBeNull();
  });
});

describe("isSteerSubmitKey", () => {
  const key = (init: {
    key?: string;
    shiftKey?: boolean;
    isComposing?: boolean;
    keyCode?: number;
  }) => ({
    key: init.key ?? "Enter",
    shiftKey: init.shiftKey ?? false,
    nativeEvent: { isComposing: init.isComposing ?? false, keyCode: init.keyCode ?? 13 },
  });

  it("sends on a plain Enter", () => {
    expect(isSteerSubmitKey(key({}))).toBe(true);
  });

  it("leaves Shift+Enter and other keys alone", () => {
    expect(isSteerSubmitKey(key({ shiftKey: true }))).toBe(false);
    expect(isSteerSubmitKey(key({ key: "a" }))).toBe(false);
  });

  it("does not send the Enter that confirms an IME composition", () => {
    expect(isSteerSubmitKey(key({ isComposing: true }))).toBe(false);
    expect(isSteerSubmitKey(key({ keyCode: 229 }))).toBe(false);
  });
});
