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
const CAMERA_ANIMATION_MS = 180;
const WHEEL_ZOOM_DAMPING = 32;

function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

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
  // Leave room for the floating toolbar and frame label on first open.
  return { ...IDENTITY_CAMERA, y: 80 };
}

export type CameraFrameListener = (camera: CanvasCamera) => void;

export interface UseCanvasCameraArgs {
  workId: string;
  pageId: string;
  initialViewport?: DesignViewport;
  viewportRef: RefObject<HTMLDivElement | null>;
  worldRef: RefObject<HTMLDivElement | null>;
}

export interface CanvasCameraController {
  cameraRef: { current: CanvasCamera };
  camera: CanvasCamera;
  applyCamera(next: CanvasCamera): void;
  commitCamera(next?: CanvasCamera): void;
  scheduleCommit(): void;
  stopMotion(): void;
  panBy(dx: number, dy: number): void;
  zoomAtScreen(point: CanvasPoint, nextZoom: number): void;
  smoothZoomAtScreen(point: CanvasPoint, factor: number): void;
  zoomBy(factor: number): void;
  zoomTo(zoom: number): void;
  zoom100(): void;
  fit(frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height" | "hidden">[], maxZoom?: number): void;
  viewportSize(): CanvasSize;
  subscribeFrame(listener: CameraFrameListener): () => void;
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
  const animTargetRef = useRef<CanvasCamera | null>(null);
  const wheelZoomRef = useRef<{
    target: CanvasCamera;
    rafId: number | null;
    lastTime: number;
  } | null>(null);
  const frameListenersRef = useRef<Set<CameraFrameListener>>(new Set());

  const cancelWheelZoom = useCallback(() => {
    const active = wheelZoomRef.current;
    if (!active) return;
    if (active.rafId !== null) cancelAnimationFrame(active.rafId);
    wheelZoomRef.current = null;
  }, []);

  const cancelAnimation = useCallback(() => {
    if (animationRef.current !== null) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }
    animTargetRef.current = null;
  }, []);

  const applyCamera = useCallback(
    (next: CanvasCamera) => {
      const moving = next !== cameraRef.current;
      cameraRef.current = next;
      const world = worldRef.current;
      const zoomStr = String(next.zoom);
      if (world) {
            if (moving) world.style.willChange = "transform";
        world.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.zoom})`;
        world.style.setProperty("--canvas-zoom", zoomStr);
      }
      const viewport = viewportRef.current;
      if (viewport) {
        viewport.style.setProperty("--canvas-zoom", zoomStr);
        viewport.style.setProperty("--canvas-x", `${next.x}px`);
        viewport.style.setProperty("--canvas-y", `${next.y}px`);
      }
      for (const listener of frameListenersRef.current) {
        listener(next);
      }
    },
    [viewportRef, worldRef],
  );

  const subscribeFrame = useCallback((listener: CameraFrameListener) => {
    frameListenersRef.current.add(listener);
    listener(cameraRef.current);
    return () => {
      frameListenersRef.current.delete(listener);
    };
  }, []);

  const commitCamera = useCallback(
    (next?: CanvasCamera) => {
      if (commitTimerRef.current !== null) {
        clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
      const target = next ?? cameraRef.current;
      cameraRef.current = target;
      applyCamera(target);
      worldRef.current?.style.removeProperty("will-change");
      setCamera((current) =>
        current.x === target.x && current.y === target.y && current.zoom === target.zoom
          ? current
          : target,
      );
      const [currentWorkId, currentPageId] = keyRef.current.split("\u0000");
      storeCamera(safeStorage(), currentWorkId ?? "", currentPageId ?? "", target);
    },
    [applyCamera, worldRef],
  );

  const scheduleCommit = useCallback(() => {
    if (commitTimerRef.current !== null) clearTimeout(commitTimerRef.current);
    commitTimerRef.current = setTimeout(() => {
      commitTimerRef.current = null;
      if (!wheelZoomRef.current && animationRef.current === null) commitCamera(cameraRef.current);
    }, CAMERA_COMMIT_DELAY_MS);
  }, [commitCamera]);

  const stopMotion = useCallback(() => {
    if (animationRef.current === null && !wheelZoomRef.current) return;
    cancelAnimation();
    cancelWheelZoom();
    scheduleCommit();
  }, [cancelAnimation, cancelWheelZoom, scheduleCommit]);

  const viewportSize = useCallback((): CanvasSize => {
    const viewport = viewportRef.current;
    if (!viewport) return { width: 0, height: 0 };
    const rect = viewport.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  }, [viewportRef]);

  const animateTo = useCallback(
    (target: CanvasCamera) => {
      cancelWheelZoom();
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
      if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
        commitCamera(target);
        return;
      }
      animTargetRef.current = target;
      const started = performance.now();
      const tick = (now: number) => {
        const progress = Math.min(1, (now - started) / CAMERA_ANIMATION_MS);
        if (progress >= 1) {
          animationRef.current = null;
          animTargetRef.current = null;
          commitCamera(target);
          return;
        }
        applyCamera(interpolateCamera(from, target, easeOutCubic(progress)));
        animationRef.current = requestAnimationFrame(tick);
      };
      animationRef.current = requestAnimationFrame(tick);
    },
    [applyCamera, cancelAnimation, cancelWheelZoom, commitCamera],
  );

  const zoomBy = useCallback(
    (factor: number) => {
      const base = animTargetRef.current ?? cameraRef.current;
      animateTo(zoomCameraTo(base, viewportSize(), clampZoom(base.zoom * factor)));
    },
    [animateTo, viewportSize],
  );

  const zoomTo = useCallback(
    (zoom: number) => {
      const base = animTargetRef.current ?? cameraRef.current;
      animateTo(zoomCameraTo(base, viewportSize(), clampZoom(zoom)));
    },
    [animateTo, viewportSize],
  );

  const zoom100 = useCallback(() => zoomTo(1), [zoomTo]);

  const fit = useCallback(
    (frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height" | "hidden">[], maxZoom = 1) => {
      const size = viewportSize();
      if (size.width <= 0 || size.height <= 0) return;
      const parent = viewportRef.current?.parentElement;
      const dock = parent?.querySelector("[data-canvas-navigation]");
      const utilities = parent?.querySelector("[data-canvas-utilities]");
      const bottomInset = dock ? dock.clientHeight + 10 : 0;
      const topInset = utilities ? utilities.clientHeight + 10 : 0;
      animateTo(
        fitCamera(frames, size, 40, maxZoom, topInset, bottomInset),
      );
    },
    [animateTo, viewportRef, viewportSize],
  );

  const panBy = useCallback(
    (dx: number, dy: number) => {
      cancelWheelZoom();
      cancelAnimation();
      applyCamera(panCamera(cameraRef.current, dx, dy));
    },
    [applyCamera, cancelAnimation, cancelWheelZoom],
  );

  const zoomAtScreen = useCallback(
    (point: CanvasPoint, nextZoom: number) => {
      cancelWheelZoom();
      cancelAnimation();
      applyCamera(zoomCameraAt(cameraRef.current, point, clampZoom(nextZoom)));
    },
    [applyCamera, cancelAnimation, cancelWheelZoom],
  );

  const smoothZoomAtScreen = useCallback(
    (point: CanvasPoint, factor: number) => {
      cancelAnimation();
      if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
        const nextZoom = clampZoom(cameraRef.current.zoom * factor);
        applyCamera(zoomCameraAt(cameraRef.current, point, nextZoom));
        scheduleCommit();
        return;
      }
      const existing = wheelZoomRef.current;
      const base = existing?.target ?? cameraRef.current;
      const target = zoomCameraAt(base, point, clampZoom(base.zoom * factor));
      if (existing) {
        existing.target = target;
        return;
      }
      const state = {
        target,
        rafId: null as number | null,
        lastTime: performance.now(),
      };
      wheelZoomRef.current = state;
      const tick = (now: number) => {
        if (wheelZoomRef.current !== state) return;
        const dt = Math.min(0.05, Math.max(0.004, (now - state.lastTime) / 1000));
        state.lastTime = now;
        const current = cameraRef.current;
        const goal = state.target;
        if (Math.abs(goal.zoom / current.zoom - 1) < 0.001 &&
            Math.hypot(goal.x - current.x, goal.y - current.y) < 0.25) {
          wheelZoomRef.current = null;
          applyCamera(goal);
          scheduleCommit();
          return;
        }
        const blend = 1 - Math.exp(-dt * WHEEL_ZOOM_DAMPING);
        applyCamera(interpolateCamera(current, goal, blend));
        state.rafId = requestAnimationFrame(tick);
      };
      state.rafId = requestAnimationFrame(tick);
    },
    [applyCamera, cancelAnimation, scheduleCommit],
  );

  useLayoutEffect(() => {
    cancelWheelZoom();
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
    worldRef.current?.style.removeProperty("will-change");
    applyCamera(next);
    setCamera(next);
    return () => {
      if (commitTimerRef.current !== null || animationRef.current !== null || wheelZoomRef.current) {
        storeCamera(safeStorage(), currentWorkId, currentPageId, cameraRef.current);
      }
    };
  }, [key, applyCamera, cancelAnimation, cancelWheelZoom, worldRef]);

  useLayoutEffect(() => {
    applyCamera(cameraRef.current);
  });

  useEffect(() => {
    return () => {
      cancelWheelZoom();
      cancelAnimation();
      if (commitTimerRef.current !== null) clearTimeout(commitTimerRef.current);
    };
  }, [cancelAnimation, cancelWheelZoom]);

  return {
    cameraRef,
    camera,
    applyCamera,
    commitCamera,
    scheduleCommit,
    stopMotion,
    panBy,
    zoomAtScreen,
    smoothZoomAtScreen,
    zoomBy,
    zoomTo,
    zoom100,
    fit,
    viewportSize,
    subscribeFrame,
  };
}

export { cameraStorageKey };
