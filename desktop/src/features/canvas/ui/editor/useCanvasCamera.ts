// Camera controller for the Design Canvas viewport.
//
// Pan and wheel-zoom update the world transform imperatively (no React state
// per pointer move or wheel tick); React only learns the camera when a gesture
// settles so the zoom field and persisted viewport stay in sync.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  IDENTITY_CAMERA,
  cameraForViewport,
  cameraStorageKey,
  easeOutCubic,
  fitCamera,
  interpolateCamera,
  loadStoredCamera,
  panCamera,
  storeCamera,
  zoomCameraAt,
  zoomCameraTo,
  type CanvasCamera,
  type CanvasPoint,
  type CanvasSize,
} from "../../model/canvasCamera";
import { clampZoom } from "../../model/canvasCamera";
import type { DesignFrame, DesignViewport } from "../../model/types";

const CAMERA_COMMIT_DELAY_MS = 120;
const CAMERA_ANIMATION_MS = 160;

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function resolveInitialCamera(
  workId: string,
  pageId: string,
  initialViewport: DesignViewport | undefined,
): CanvasCamera {
  const stored = loadStoredCamera(safeStorage(), workId, pageId);
  if (stored) return stored;
  if (
    initialViewport &&
    (initialViewport.x !== 0 || initialViewport.y !== 0 || initialViewport.zoom !== 1)
  ) {
    return cameraForViewport(initialViewport);
  }
  return { ...IDENTITY_CAMERA };
}

export interface UseCanvasCameraArgs {
  workId: string;
  pageId: string;
  initialViewport?: DesignViewport;
  viewportRef: RefObject<HTMLDivElement | null>;
  worldRef: RefObject<HTMLDivElement | null>;
}

export interface CanvasCameraController {
  cameraRef: { current: CanvasCamera };
  /** Committed camera used by React consumers (zoom field, handles). */
  camera: CanvasCamera;
  /** Applies a camera imperatively (no React commit). */
  applyCamera(next: CanvasCamera): void;
  /** Commits the current imperative camera to React + storage. */
  commitCamera(next?: CanvasCamera): void;
  /** Schedules a debounced commit (wheel bursts). */
  scheduleCommit(): void;
  panBy(dx: number, dy: number): void;
  zoomAtScreen(point: CanvasPoint, nextZoom: number): void;
  zoomBy(factor: number): void;
  zoomTo(zoom: number): void;
  zoom100(): void;
  fit(frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height" | "hidden">[]): void;
  viewportSize(): CanvasSize;
}

export function useCanvasCamera({
  workId,
  pageId,
  initialViewport,
  viewportRef,
  worldRef,
}: UseCanvasCameraArgs): CanvasCameraController {
  const key = `${workId}\u0000${pageId}`;
  const keyRef = useRef(key);
  keyRef.current = key;
  const initialViewportRef = useRef(initialViewport);
  initialViewportRef.current = initialViewport;
  const [camera, setCamera] = useState<CanvasCamera>(() =>
    resolveInitialCamera(workId, pageId, initialViewport),
  );
  const cameraRef = useRef<CanvasCamera>(camera);
  const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const animationRef = useRef<number | null>(null);

  const cancelAnimation = useCallback(() => {
    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }
  }, []);

  const applyCamera = useCallback((next: CanvasCamera) => {
    cameraRef.current = next;
    const world = worldRef.current;
    if (world) {
      world.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.zoom})`;
      world.style.setProperty("--canvas-zoom", String(next.zoom));
    }
  }, [worldRef]);

  const commitCamera = useCallback(
    (next?: CanvasCamera) => {
      const target = next ?? cameraRef.current;
      cameraRef.current = target;
      applyCamera(target);
      setCamera((current) =>
        current.x === target.x && current.y === target.y && current.zoom === target.zoom
          ? current
          : target,
      );
      const [currentWorkId, currentPageId] = keyRef.current.split("\u0000");
      storeCamera(safeStorage(), currentWorkId ?? "", currentPageId ?? "", target);
    },
    [applyCamera],
  );

  const scheduleCommit = useCallback(() => {
    if (commitTimerRef.current !== null) clearTimeout(commitTimerRef.current);
    commitTimerRef.current = setTimeout(() => {
      commitTimerRef.current = null;
      commitCamera(cameraRef.current);
    }, CAMERA_COMMIT_DELAY_MS);
  }, [commitCamera]);

  const viewportSize = useCallback((): CanvasSize => {
    const viewport = viewportRef.current;
    if (!viewport) return { width: 0, height: 0 };
    const rect = viewport.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }, [viewportRef]);

  const animateTo = useCallback(
    (target: CanvasCamera) => {
      cancelAnimation();
      const from = cameraRef.current;
      if (
        Math.abs(from.x - target.x) < 0.5 &&
        Math.abs(from.y - target.y) < 0.5 &&
        Math.abs(from.zoom - target.zoom) < 0.0005
      ) {
        commitCamera(target);
        return;
      }
      const reduceMotion =
        typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduceMotion || typeof requestAnimationFrame !== "function") {
        commitCamera(target);
        return;
      }
      const started = performance.now();
      const tick = (now: number) => {
        const progress = Math.min(1, (now - started) / CAMERA_ANIMATION_MS);
        if (progress >= 1) {
          animationRef.current = null;
          commitCamera(target);
          return;
        }
        applyCamera(interpolateCamera(from, target, easeOutCubic(progress)));
        animationRef.current = requestAnimationFrame(tick);
      };
      animationRef.current = requestAnimationFrame(tick);
    },
    [applyCamera, cancelAnimation, commitCamera],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const current = cameraRef.current;
      animateTo(zoomCameraTo(current, viewportSize(), clampZoom(current.zoom * factor)));
    },
    [animateTo, viewportSize],
  );

  const zoomTo = useCallback(
    (zoom: number) => {
      const current = cameraRef.current;
      animateTo(zoomCameraTo(current, viewportSize(), clampZoom(zoom)));
    },
    [animateTo, viewportSize],
  );

  const zoom100 = useCallback(() => zoomTo(1), [zoomTo]);

  const fit = useCallback(
    (frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height" | "hidden">[]) => {
      const size = viewportSize();
      if (size.width <= 0 || size.height <= 0) return;
      animateTo(fitCamera(frames, size, 48));
    },
    [animateTo, viewportSize],
  );

  const panBy = useCallback(
    (dx: number, dy: number) => {
      applyCamera(panCamera(cameraRef.current, dx, dy));
    },
    [applyCamera],
  );

  const zoomAtScreen = useCallback(
    (point: CanvasPoint, nextZoom: number) => {
      applyCamera(zoomCameraAt(cameraRef.current, point, clampZoom(nextZoom)));
    },
    [applyCamera],
  );

  // Reset the camera when the work or page changes.
  useEffect(() => {
    cancelAnimation();
    if (commitTimerRef.current !== null) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    const [currentWorkId, currentPageId] = key.split("\u0000");
    const next = resolveInitialCamera(
      currentWorkId ?? "",
      currentPageId ?? "",
      initialViewportRef.current,
    );
    cameraRef.current = next;
    applyCamera(next);
    setCamera(next);
  }, [key, applyCamera, cancelAnimation]);

  // Re-apply the imperative transform after every React render; JSX never
  // sets `transform` on the world element, so this is the single writer.
  useLayoutEffect(() => {
    applyCamera(cameraRef.current);
  });

  useEffect(() => {
    return () => {
      cancelAnimation();
      if (commitTimerRef.current !== null) clearTimeout(commitTimerRef.current);
    };
  }, [cancelAnimation]);

  return {
    cameraRef,
    camera,
    applyCamera,
    commitCamera,
    scheduleCommit,
    panBy,
    zoomAtScreen,
    zoomBy,
    zoomTo,
    zoom100,
    fit,
    viewportSize,
  };
}

export { cameraStorageKey };
