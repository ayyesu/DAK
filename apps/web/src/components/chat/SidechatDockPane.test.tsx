// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { SidechatDockPane } from "./SidechatDockPane";

const mocks = vi.hoisted(() => ({ chatViewProps: [] as Array<Record<string, unknown>> }));

vi.mock("../ChatView", () => ({
  default: (props: Record<string, unknown>) => {
    mocks.chatViewProps.push(props);
    return <div data-testid="chat-view" />;
  },
}));
vi.mock("~/i18n", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("~/rpc/atomRegistry", () => ({ appAtomRegistry: { get: () => null } }));
vi.mock("~/state/primaryEnvironment", () => ({ primaryEnvironmentIdAtom: {} }));

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  mocks.chatViewProps.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (node: React.ReactNode) => act(() => root.render(node));

describe("SidechatDockPane", () => {
  it("gives the embedded chat a flex column so its flex-1 root fills the panel", async () => {
    await render(
      <SidechatDockPane pane={{ threadId: "thread-1", environmentId: "env-1" as never }} />,
    );
    const wrapper = container.firstElementChild as HTMLElement;
    // In a plain block the chat's root collapsed to its header height and the docked composer
    // landed on top of the title row.
    expect(wrapper.className).toContain("flex");
    expect(wrapper.className).toContain("flex-col");
    expect(wrapper.className).toContain("min-h-0");
  });

  it("embeds the chat without its own title bar", async () => {
    await render(
      <SidechatDockPane pane={{ threadId: "thread-1", environmentId: "env-1" as never }} />,
    );
    expect(mocks.chatViewProps.at(-1)).toMatchObject({ embedded: true, routeKind: "server" });
  });

  it("shows translated status text, not hardcoded English", async () => {
    await render(<SidechatDockPane pane={{ threadId: null }} />);
    expect(container.textContent).toBe("workspace:canvasNoSideChat");
    await render(
      <SidechatDockPane
        pane={{ threadId: "thread-1", environmentId: "env-1" as never }}
        threadExists={false}
      />,
    );
    expect(container.textContent).toBe("workspace:canvasSideChatLoading");
  });
});
