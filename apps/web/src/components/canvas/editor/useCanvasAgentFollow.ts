// FILE: useCanvasAgentFollow.ts
// Purpose: "Follow agent": it turns on when an agent starts writing in the work; while it is on, the camera goes to the frame the agent is
//          writing, and the editor switches pages when the agent moves to another one. It
//          switches itself off — recorded as the person's choice — the moment the user moves
//          the camera (a pan, a zoom, the zoom menu), so it never fights them and the next
//          agent burst does not re-enable it. Camera moves of its own, and the ones a page switch
//          causes, are told apart from the user's by a short grace window.
// Layer: Canvas editor camera
// Exports: useCanvasAgentFollow, FOLLOW_MIN_VISIBLE_SHARE

import type { DesignViewport, ThreadId } from "@dak/contracts";
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import {
  latestAgentFrame,
  useAgentActivity,
  useCanvasActivityStore,
  useCanvasFollowStore,
} from "../canvasStores";
import { CANVAS_CAMERA_ANIMATION_MS, type useCanvasCameraCommands } from "./useCanvasCamera";
import { visibleShare } from "./useCanvasAgentReveal";
import type { CanvasLiveCamera } from "./canvasCamera";

/** A followed frame with this much of it on the canvas already is left where it is. */
export const FOLLOW_MIN_VISIBLE_SHARE = 0.9;
/** Camera changes this soon after a follow move are the move itself (animation and save). */
const FOLLOW_MOVE_GRACE_MS = CANVAS_CAMERA_ANIMATION_MS + 300;
/** A page switch re-places the camera and may fit it again as the canvas takes its size. */
const FOLLOW_PAGE_GRACE_MS = 1_500;

type Rect = { id: string; x: number; y: number; width: number; height: number };

export function useCanvasAgentFollow({
  root,
  workId,
  pageId,
  frames,
  cameraPlaced,
  camera,
  commands,
  selectPage,
  preferThreadId = null,
}: {
  root: RefObject<HTMLElement | null>;
  workId: string;
  pageId: string;
  /** The page's frames as shown (hidden ones left out). */
  frames: readonly Rect[];
  cameraPlaced: boolean;
  camera: Pick<CanvasLiveCamera, "get" | "subscribe">;
  commands: ReturnType<typeof useCanvasCameraCommands>;
  /** Opens another page of the work; null when the editor cannot switch pages. */
  selectPage: ((pageId: string) => void) | null;
  /** The agent the person is chatting with: followed first when several are writing. */
  preferThreadId?: ThreadId | null;
}) {
  const latest = useRef({ frames, cameraPlaced, commands, selectPage, pageId, preferThreadId });
  useLayoutEffect(() => {
    latest.current = { frames, cameraPlaced, commands, selectPage, pageId, preferThreadId };
  });

  // An agent starting to write turns following on, so its work is seen without asking for it —
  // unless the person declined it for this work (pill off, or a manual camera move below).
  const agentWriting = useAgentActivity(workId, preferThreadId).target !== null;
  useEffect(() => {
    if (!agentWriting) return;
    const store = useCanvasFollowStore.getState();
    if (store.declined[workId] || store.following[workId]) return;
    store.setFollowing(workId, true);
  }, [agentWriting, workId]);
  const ownMoveUntil = useRef(0);
  const allowOwnMove = useCallback((ms: number) => {
    ownMoveUntil.current = Math.max(ownMoveUntil.current, performance.now() + ms);
  }, []);
  /** `pageId/frameId` the camera was last taken to, and the one a page switch was asked for. */
  const followed = useRef<string | null>(null);
  const switching = useRef<string | null>(null);
  const checkNow = useRef<() => void>(() => {});

  // A new page (or a camera placed on it) moves the camera by itself, before this renders.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The page and camera deps are triggers; the effect only updates the grace window.
  useLayoutEffect(() => allowOwnMove(FOLLOW_PAGE_GRACE_MS), [allowOwnMove, cameraPlaced, pageId]);

  // The user moving the camera ends following — as their choice, not a pause: it records
  // `declined` (the pill's off), so the next agent burst does not yank the camera back.
  // Turning follow back on is the pill's explicit press (`chooseFollowing(true)` clears it).
  useEffect(
    () =>
      camera.subscribe(() => {
        const store = useCanvasFollowStore.getState();
        if (store.following[workId] !== true) return;
        if (performance.now() < ownMoveUntil.current) return;
        store.chooseFollowing(workId, false);
      }),
    [camera, workId],
  );

  useEffect(() => {
    const check = () => {
      if (useCanvasFollowStore.getState().following[workId] !== true) {
        followed.current = null;
        switching.current = null;
        return;
      }
      const element = root.current;
      const current = latest.current;
      const target = latestAgentFrame(
        useCanvasActivityStore.getState(),
        workId,
        Date.now(),
        current.preferThreadId,
      );
      if (!element || !target) return;
      const targetKey = `${target.pageId}/${target.frameId}`;
      if (target.pageId !== current.pageId) {
        // The agent moved to another page: open it once; its frames follow when they show.
        if (!current.selectPage || switching.current === targetKey) return;
        switching.current = targetKey;
        allowOwnMove(FOLLOW_PAGE_GRACE_MS);
        current.selectPage(target.pageId);
        return;
      }
      switching.current = null;
      if (followed.current === targetKey) return;
      const frame = current.frames.find((item) => item.id === target.frameId);
      const width = element.clientWidth;
      const height = element.clientHeight;
      // The frame can land after its activity, and the camera is placed first: look again then.
      if (!frame || !current.cameraPlaced || width < 40 || height < 40) return;
      followed.current = targetKey;
      const view: DesignViewport = camera.get();
      if (visibleShare(frame, view, width, height) >= FOLLOW_MIN_VISIBLE_SHARE) return;
      allowOwnMove(FOLLOW_MOVE_GRACE_MS);
      // Never zooms in; a frame larger than the canvas zooms out to fit.
      current.commands.fit([frame], { maxZoom: view.zoom });
    };
    checkNow.current = check;
    check();
    const stopActivity = useCanvasActivityStore.subscribe(check);
    const stopFollow = useCanvasFollowStore.subscribe(check);
    return () => {
      stopActivity();
      stopFollow();
    };
  }, [allowOwnMove, camera, root, workId]);

  // Once the page, its frames or its camera are there, follow again.
  // oxlint-disable-next-line react/exhaustive-effect-dependencies -- The deps are triggers; the check is read through a ref.
  useEffect(() => checkNow.current(), [frames.length, cameraPlaced, pageId]);
}
