import type { CanvasPage, CanvasWork } from "@dak/contracts";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { reactHookHarness as hooks } from "../../test/reactHookHarness";

const state = vi.hoisted(() => ({
  confirm: vi.fn(),
  changePages: vi.fn(),
  toast: vi.fn(),
  ensureNativeApi: vi.fn(),
  client: Symbol("query-client"),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return {
    ...actual,
    useCallback: reactHookHarness.useCallback,
    useMemo: reactHookHarness.useMemo,
  };
});

vi.mock("react/compiler-runtime", async () => {
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return { c: reactHookHarness.useMemoCache };
});

vi.mock("~/nativeApi", () => ({ ensureNativeApi: state.ensureNativeApi }));
vi.mock("~/lib/reactQueryShim", () => ({ useQueryClient: () => state.client }));
vi.mock("../ui/toast", () => ({ toastManager: { add: state.toast } }));
vi.mock("./canvasWorkCache", () => ({
  runCanvasWrite: (_client: unknown, _workId: string, write: () => Promise<CanvasWork>) => write(),
}));

import { useCanvasPageActions } from "./useCanvasPageActions";

function page(id: string, title: string): CanvasPage {
  return { id, title, viewport: { x: 0, y: 0, zoom: 1 }, frames: [], comments: [] };
}

function pages(): CanvasPage[] {
  return [page("p1", "First"), page("p2", "Second"), page("p3", "Third")];
}

function makeWork(items: CanvasPage[]): CanvasWork {
  return {
    id: "work",
    title: "Work",
    folderId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    archivedAt: null,
    version: 3,
    kind: "work",
    projectId: null,
    pages: items,
    chats: [],
  } as unknown as CanvasWork;
}

function setup(currentPageId = "p2") {
  const work = makeWork(pages());
  hooks.beginRender();
  const onSelect = vi.fn();
  return { actions: useCanvasPageActions(work, currentPageId, onSelect), onSelect };
}

beforeEach(() => {
  hooks.reset();
  vi.clearAllMocks();
  state.confirm.mockResolvedValue(true);
  state.changePages.mockResolvedValue(makeWork([page("p1", "First"), page("p3", "Third")]));
  state.ensureNativeApi.mockImplementation(() => ({
    canvas: { changePages: state.changePages },
    dialogs: { confirm: state.confirm },
  }));
});

describe("canvas page deletion", () => {
  it("reports a rejected confirmation without deleting", async () => {
    const error = new Error("confirmation bridge rejected");
    state.confirm.mockRejectedValueOnce(error);
    const { actions, onSelect } = setup();

    await actions.remove("p2");

    expect(state.changePages).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", description: error.message }),
    );
  });

  it("does nothing when confirmation is cancelled", async () => {
    state.confirm.mockResolvedValueOnce(false);
    const { actions, onSelect } = setup();

    await actions.remove("p2");

    expect(state.confirm).toHaveBeenCalledOnce();
    expect(state.changePages).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(state.toast).not.toHaveBeenCalled();
  });

  it("reports a failure to open the confirmation bridge", async () => {
    const error = new Error("native api unavailable");
    state.ensureNativeApi.mockImplementationOnce(() => {
      throw error;
    });
    const { actions, onSelect } = setup();

    await actions.remove("p2");

    expect(state.confirm).not.toHaveBeenCalled();
    expect(state.changePages).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", description: error.message }),
    );
  });

  it("reports a server delete failure", async () => {
    const error = new Error("delete failed");
    state.changePages.mockRejectedValueOnce(error);
    const { actions, onSelect } = setup();

    await actions.remove("p2");

    expect(state.changePages).toHaveBeenCalledWith(
      expect.objectContaining({ operation: { type: "delete", id: "p2" } }),
    );
    expect(onSelect).not.toHaveBeenCalled();
    expect(state.toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", description: error.message }),
    );
  });

  it("opens the next neighbour after deleting the current page", async () => {
    const { actions, onSelect } = setup();

    await actions.remove("p2");

    expect(onSelect).toHaveBeenCalledWith("p3");
    expect(state.toast).not.toHaveBeenCalled();
  });

  it("opens the previous neighbour after deleting the last page", async () => {
    state.changePages.mockResolvedValueOnce(makeWork([page("p1", "First"), page("p2", "Second")]));
    const { actions, onSelect } = setup("p3");

    await actions.remove("p3");

    expect(onSelect).toHaveBeenCalledWith("p2");
  });
});
