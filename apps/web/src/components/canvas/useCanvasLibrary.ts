import type { CanvasStreamEvent, EnvironmentId } from "@dak/contracts";
import { useQueryClient } from "~/lib/reactQueryShim";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  ensureNativeApi,
  getCanvasEnvironments,
  getCanvasNativeApiEnvironment,
  subscribeCanvasEnvironments,
} from "~/nativeApi";
import { useActiveEnvironmentId } from "~/state/entities";
import { onWsServerCapabilitiesChange, readWsServerCapabilities } from "~/wsNativeApi";
import { addWsTransportStateListener, readLatestWsTransportState } from "~/wsTransportEvents";
import { useCanvasActivityStore, useCanvasPaneRequestStore } from "./canvasStores";
import { handleCanvasChanged } from "./canvasWorkCache";
import { useDesignCanvasAccess } from "./designCanvasAccess";

/** Agents cannot lay out HTML on the server; this window renders (or measures) and answers. */
async function answerRender(event: Extract<CanvasStreamEvent, { type: "render" }>) {
  const api = ensureNativeApi();
  try {
    // Loaded on demand: the renderer is large, and only agent screenshots need it. The bridge
    // runs on every page, so a static import here would put it in the bundle everyone downloads.
    const [{ answerCanvasRenderRequest }, { loadCanvasAssets }] = await Promise.all([
      import("~/lib/canvasExport"),
      import("./canvasAssets"),
    ]);
    const work = await api.canvas.get({ workId: event.workId });
    const page = work.pages.find((item) => item.id === event.pageId);
    if (!page) throw new Error("page not found");
    const assets = await loadCanvasAssets(work.id, work.assets);
    const result = await answerCanvasRenderRequest(event, page, assets);
    await api.canvas.submitRender({ requestId: event.requestId, result });
  } catch (cause) {
    await api.canvas
      .submitRender({
        requestId: event.requestId,
        result: { error: (cause instanceof Error ? cause.message : "render failed").slice(0, 500) },
      })
      .catch(() => {});
  }
}

/** Refreshes on focus or network return are at least this far apart. */
const CANVAS_RESYNC_MIN_INTERVAL_MS = 5_000;

/** DAK always serves canvases; there is no capability negotiation to gate the editor. */
const CANVAS_CAPABILITY = "canvas";

export function useCanvasLibrary() {
  const access = useDesignCanvasAccess();
  const [capabilities, setCapabilities] = useState(readWsServerCapabilities);
  const [transport, setTransport] = useState(readLatestWsTransportState);
  useEffect(() => onWsServerCapabilitiesChange(setCapabilities, { replayCurrent: true }), []);
  useEffect(() => addWsTransportStateListener(setTransport, { replayCurrent: true }), []);
  const supported =
    access === "granted" && (capabilities === null || capabilities.includes(CANVAS_CAPABILITY));
  return {
    supported,
    negotiating: access === "pending" || (access === "granted" && capabilities === null),
    locked: access === "locked",
    disconnected: transport !== null && transport !== "open",
  };
}

/**
 * The app's one canvas subscription, mounted at the root (each workspace frame has its own
 * transport and QueryClient): it patches cached works, records agent activity (and the canvas
 * pane it asks for beside the chat) and answers agent screenshot requests whenever DAK is
 * open.
 */
export function CanvasEventBridge() {
  const client = useQueryClient();
  const { supported } = useCanvasLibrary();
  const activeEnvironmentId = useActiveEnvironmentId();
  const boundEnvironments = useSyncExternalStore(
    subscribeCanvasEnvironments,
    getCanvasEnvironments,
    getCanvasEnvironments,
  );
  // The active environment, and every one a canvas was opened on: each is listened to, and
  // switching computers moves the subscription instead of leaving it on the old one.
  const environmentKey = [
    ...new Set([...(activeEnvironmentId ? [activeEnvironmentId] : []), ...boundEnvironments]),
  ].join("\n");
  useEffect(() => {
    if (!supported || environmentKey === "") return;
    const api = ensureNativeApi();
    const stops = environmentKey.split("\n").map((id) =>
      api.canvas.onEvent((event) => {
        if (event.type === "activity") {
          useCanvasActivityStore.getState().record(event);
          // An agent's canvas work asks for the canvas pane beside its chat.
          useCanvasPaneRequestStore.getState().noteActivity(event);
        } else if (event.type === "render") {
          // Answering reads the work through the canvas API, which talks to one environment.
          if (id === getCanvasNativeApiEnvironment()) void answerRender(event);
        } else handleCanvasChanged(client, event);
      }, id as EnvironmentId),
    );
    return () => {
      for (const stop of stops) stop();
    };
  }, [client, supported, environmentKey]);

  // Events cannot arrive while the window sleeps or the network is down: when it is back,
  // everything shown is refreshed rather than trusted.
  useEffect(() => {
    if (!supported) return;
    let last = 0;
    const resync = () => {
      if (document.visibilityState === "hidden") return;
      const at = Date.now();
      if (at - last < CANVAS_RESYNC_MIN_INTERVAL_MS) return;
      last = at;
      handleCanvasChanged(client, { type: "changed" });
    };
    document.addEventListener("visibilitychange", resync);
    window.addEventListener("online", resync);
    return () => {
      document.removeEventListener("visibilitychange", resync);
      window.removeEventListener("online", resync);
    };
  }, [client, supported]);
  return null;
}
