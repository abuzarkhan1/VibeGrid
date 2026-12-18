// Brings a frame an agent starts writing to into view when it is mostly off
// screen: the camera fits it, but never while the user is busy with the
// canvas, and at most once per agent turn and frame.

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import {
  canvasActivityKey,
  getCanvasActivitySnapshot,
  subscribeCanvasActivityStore,
} from "../../model/canvasActivity";
import type { CanvasCamera } from "../../model/canvasCamera";
import type { DesignFrame } from "../../model/types";

/** A press, key or wheel on the canvas this recently means the user is still at work. */
export const CANVAS_REVEAL_IDLE_MS = 1500;
/** A frame with less of its area than this on the canvas counts as out of view. */
export const CANVAS_REVEAL_MIN_VISIBLE_SHARE = 0.25;

type Rect = Pick<DesignFrame, "x" | "y" | "width" | "height">;

const visibleShare = (
  rect: Rect,
  view: CanvasCamera,
  width: number,
  height: number,
) => {
  const left = view.x + rect.x * view.zoom;
  const top = view.y + rect.y * view.zoom;
  const right = left + rect.width * view.zoom;
  const bottom = top + rect.height * view.zoom;
  const area = (right - left) * (bottom - top);
  if (area <= 0) return 0;
  const shownWidth = Math.max(0, Math.min(right, width) - Math.max(left, 0));
  const shownHeight = Math.max(0, Math.min(bottom, height) - Math.max(top, 0));
  return (shownWidth * shownHeight) / area;
};

/** Whether `rects` together have less than a quarter of their area on screen. */
export function mostlyOutOfView(
  rects: readonly Rect[],
  view: CanvasCamera,
  width: number,
  height: number,
): boolean {
  if (rects.length === 0) return false;
  const left = Math.min(...rects.map((rect) => rect.x));
  const top = Math.min(...rects.map((rect) => rect.y));
  const right = Math.max(...rects.map((rect) => rect.x + rect.width));
  const bottom = Math.max(...rects.map((rect) => rect.y + rect.height));
  return (
    visibleShare(
      { x: left, y: top, width: right - left, height: bottom - top },
      view,
      width,
      height,
    ) < CANVAS_REVEAL_MIN_VISIBLE_SHARE
  );
}

function editingAField(root: HTMLElement): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  if (!active.isContentEditable && !active.matches("input, textarea, select"))
    return false;
  return (
    root.contains(active) ||
    active.closest(
      "[data-canvas-inspector], [data-canvas-side-panel], [data-canvas-layers-panel], [data-canvas-comments-panel]",
    ) !== null ||
    active.closest("[role=dialog], [data-canvas-menu]") !== null
  );
}

export function useCanvasAgentReveal({
  root,
  workId,
  pageId,
  frames,
  cameraRef,
  fit,
  busy,
}: {
  root: RefObject<HTMLElement | null>;
  workId: string;
  pageId: string;
  frames: readonly DesignFrame[];
  cameraRef: RefObject<CanvasCamera>;
  fit: (frames: readonly DesignFrame[]) => void;
  /** The user is mid-gesture, typing into a text layer or writing a comment. */
  busy: () => boolean;
}) {
  const latest = useRef({ frames, fit, busy });
  useLayoutEffect(() => {
    latest.current = { frames, fit, busy };
  });
  /** `threadId\nframeId` pairs already handled in the agent's current turn. */
  const handled = useRef(new Set<string>());
  const lastInput = useRef(0);
  const checkNow = useRef<() => void>(() => {});

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const note = () => {
      lastInput.current = performance.now();
    };
    for (const type of ["pointerdown", "keydown", "wheel"] as const)
      element.addEventListener(type, note, { capture: true, passive: true });
    return () => {
      for (const type of ["pointerdown", "keydown", "wheel"] as const)
        element.removeEventListener(type, note, { capture: true });
    };
  }, [root]);

  const key = canvasActivityKey(workId, pageId);
  useEffect(() => {
    handled.current.clear();
    const check = () => {
      const element = root.current;
      const current = latest.current;
      if (!element) return;
      const entries = getCanvasActivitySnapshot().frames[key] ?? {};
      const now = Date.now();
      const liveEntries = Object.entries(entries).filter(
        ([, entry]) => entry.expiresAt > now,
      );
      const threads = new Set(liveEntries.map(([, entry]) => entry.threadId));
      for (const pair of handled.current)
        if (!threads.has(pair.slice(0, pair.indexOf("\n"))))
          handled.current.delete(pair);
      const frameById = new Map(current.frames.map((item) => [item.id, item]));
      for (const [frameId, entry] of liveEntries) {
        const pair = `${entry.threadId}\n${frameId}`;
        if (handled.current.has(pair)) continue;
        const frame = frameById.get(frameId);
        // The activity can arrive before the new frame does; look again when it lands.
        if (!frame) continue;
        handled.current.add(pair);
        const width = element.clientWidth;
        const height = element.clientHeight;
        const view = cameraRef.current;
        if (width < 40 || height < 40) continue;
        // Mostly in view already: leave the camera alone.
        if (!mostlyOutOfView([frame], view, width, height)) continue;
        if (
          current.busy() ||
          editingAField(element) ||
          performance.now() - lastInput.current < CANVAS_REVEAL_IDLE_MS
        )
          continue;
        current.fit([frame]);
      }
    };
    checkNow.current = check;
    check();
    return subscribeCanvasActivityStore(check);
  }, [cameraRef, key, root]);

  // The frame an agent is writing can land after its activity: check once it does.
  useEffect(() => checkNow.current(), [frames.length]);
}
