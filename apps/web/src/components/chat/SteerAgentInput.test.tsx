// @vitest-environment jsdom

import type { ScopedThreadRef } from "@dak/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { SteerAgentInput } from "./SteerAgentInput";

const mocks = vi.hoisted(() => ({
  state: {
    availability: { available: true, delivery: "live" } as
      | { available: false }
      | { available: true; delivery: "live" | "queued" },
    sending: false,
    send: vi.fn<(text: string) => Promise<boolean>>(),
  },
}));

vi.mock("./useSteerAgent", () => ({ useSteerAgent: () => mocks.state }));

const threadRef = { environmentId: "env", threadId: "thread" } as unknown as ScopedThreadRef;

let root: Root;
let container: HTMLDivElement;

const input = () => container.querySelector("input") as HTMLInputElement;
const submitButton = () => container.querySelector('button[type="submit"]') as HTMLButtonElement;

async function render() {
  await act(() =>
    root.render(<SteerAgentInput threadRef={threadRef} placeholder="Add context for the agent…" />),
  );
}

async function type(text: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(() => {
    setValue.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function key(init: KeyboardEventInit) {
  await act(() =>
    input().dispatchEvent(
      new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
    ),
  );
}

beforeEach(() => {
  mocks.state.availability = { available: true, delivery: "live" };
  mocks.state.sending = false;
  mocks.state.send = vi.fn().mockResolvedValue(true);
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
});

describe("SteerAgentInput", () => {
  it("shows nothing while no agent is working", async () => {
    mocks.state.availability = { available: false };
    await render();
    expect(container.querySelector("[data-steer-agent-input]")).toBeNull();
  });

  it("sends on Enter and clears the field once the message is taken", async () => {
    await render();
    await type("use the blue one");
    await key({ key: "Enter" });
    expect(mocks.state.send).toHaveBeenCalledExactlyOnceWith("use the blue one");
    expect(input().value).toBe("");
  });

  it("keeps what was typed when the send fails", async () => {
    mocks.state.send = vi.fn().mockResolvedValue(false);
    await render();
    await type("use the blue one");
    await key({ key: "Enter" });
    expect(mocks.state.send).toHaveBeenCalledOnce();
    expect(input().value).toBe("use the blue one");
  });

  it("does not send on Shift+Enter, or on the Enter that confirms an IME composition", async () => {
    await render();
    await type("こんにちは");
    await key({ key: "Enter", shiftKey: true });
    await key({ key: "Enter", isComposing: true });
    expect(mocks.state.send).not.toHaveBeenCalled();
  });

  it("will not send an empty message, and shows the busy state while sending", async () => {
    await render();
    expect(submitButton().disabled).toBe(true);
    await key({ key: "Enter" });
    expect(mocks.state.send).not.toHaveBeenCalled();

    await type("hello");
    expect(submitButton().disabled).toBe(false);
    mocks.state.sending = true;
    await render();
    expect(submitButton().disabled).toBe(true);
  });
});
