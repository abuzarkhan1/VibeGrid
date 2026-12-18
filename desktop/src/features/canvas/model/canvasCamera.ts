// Camera math for the Design Canvas editor viewport.
//
// A camera maps world coordinates (frame x/y) to viewport-local screen
// coordinates: `screen = world * zoom + { x, y }`. Pan and zoom stay pure
// functions so the viewport can update its transform imperatively without
// committing React state per pointer move.

import { CANVAS_LIMITS, type DesignFrame, type DesignViewport } from "./types";

export interface CanvasCamera {
  x: number;
  y: number;
  zoom: number;
}

export interface CanvasPoint {
  x: number;
  y: number;
}

export interface CanvasSize {
  width: number;
  height: number;
}

export interface CanvasRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const IDENTITY_CAMERA: CanvasCamera = { x: 0, y: 0, zoom: 1 };

const CAMERA_STORAGE_PREFIX = "vibegrid.canvas.camera";

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(CANVAS_LIMITS.maxZoom, Math.max(CANVAS_LIMITS.minZoom, zoom));
}

export function worldToScreen(
  camera: CanvasCamera,
  point: CanvasPoint,
): CanvasPoint {
  return {
    x: point.x * camera.zoom + camera.x,
    y: point.y * camera.zoom + camera.y,
  };
}

export function screenToWorld(
  camera: CanvasCamera,
  point: CanvasPoint,
): CanvasPoint {
  return {
    x: (point.x - camera.x) / camera.zoom,
    y: (point.y - camera.y) / camera.zoom,
  };
}

export function panCamera(
  camera: CanvasCamera,
  dx: number,
  dy: number,
): CanvasCamera {
  return { ...camera, x: camera.x + dx, y: camera.y + dy };
}

/** Zooms while keeping the world point under `screenPoint` fixed. */
export function zoomCameraAt(
  camera: CanvasCamera,
  screenPoint: CanvasPoint,
  nextZoom: number,
): CanvasCamera {
  const zoom = clampZoom(nextZoom);
  if (zoom === camera.zoom) return camera;
  const world = screenToWorld(camera, screenPoint);
  return {
    zoom,
    x: screenPoint.x - world.x * zoom,
    y: screenPoint.y - world.y * zoom,
  };
}

/** Centers `worldPoint` in a viewport of `viewport` size at `zoom`. */
export function cameraCenteredOn(
  worldPoint: CanvasPoint,
  viewport: CanvasSize,
  zoom: number,
): CanvasCamera {
  const nextZoom = clampZoom(zoom);
  return {
    zoom: nextZoom,
    x: viewport.width / 2 - worldPoint.x * nextZoom,
    y: viewport.height / 2 - worldPoint.y * nextZoom,
  };
}

export function cameraForViewport(viewport: DesignViewport): CanvasCamera {
  const zoom = clampZoom(viewport.zoom);
  return {
    x: Number.isFinite(viewport.x) ? viewport.x : 0,
    y: Number.isFinite(viewport.y) ? viewport.y : 0,
    zoom,
  };
}

export function viewportForCamera(camera: CanvasCamera): DesignViewport {
  return { x: camera.x, y: camera.y, zoom: clampZoom(camera.zoom) };
}

export function frameBounds(
  frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height" | "hidden">[],
): CanvasRect | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const frame of frames) {
    if (frame.hidden) continue;
    if (
      !Number.isFinite(frame.x) ||
      !Number.isFinite(frame.y) ||
      !Number.isFinite(frame.width) ||
      !Number.isFinite(frame.height)
    ) {
      continue;
    }
    minX = Math.min(minX, frame.x);
    minY = Math.min(minY, frame.y);
    maxX = Math.max(maxX, frame.x + frame.width);
    maxY = Math.max(maxY, frame.y + frame.height);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

/**
 * Fits all visible frames into the viewport with `padding` screen pixels on
 * every side. Never zooms in past 100%; an empty page resets to identity.
 */
export function fitCamera(
  frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height" | "hidden">[],
  viewport: CanvasSize,
  padding = 48,
): CanvasCamera {
  const bounds = frameBounds(frames);
  if (!bounds) return { ...IDENTITY_CAMERA };
  const usableWidth = Math.max(1, viewport.width - padding * 2);
  const usableHeight = Math.max(1, viewport.height - padding * 2);
  const zoom = clampZoom(
    Math.min(1, usableWidth / bounds.width, usableHeight / bounds.height),
  );
  return {
    zoom,
    x: (viewport.width - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: (viewport.height - bounds.height * zoom) / 2 - bounds.y * zoom,
  };
}

/** Zooms around the viewport center without moving what is centered. */
export function zoomCameraTo(
  camera: CanvasCamera,
  viewport: CanvasSize,
  nextZoom: number,
): CanvasCamera {
  return zoomCameraAt(camera, { x: viewport.width / 2, y: viewport.height / 2 }, nextZoom);
}

export function easeOutCubic(progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  return 1 - (1 - t) ** 3;
}

export function interpolateCamera(
  from: CanvasCamera,
  to: CanvasCamera,
  progress: number,
): CanvasCamera {
  const t = Math.min(1, Math.max(0, progress));
  // Interpolate zoom logarithmically so zoom animations feel uniform.
  const zoom = from.zoom * (to.zoom / from.zoom) ** t;
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    zoom,
  };
}

export function cameraEquals(a: CanvasCamera, b: CanvasCamera): boolean {
  return (
    Math.abs(a.x - b.x) < 0.01 &&
    Math.abs(a.y - b.y) < 0.01 &&
    Math.abs(a.zoom - b.zoom) < 0.0001
  );
}

export function cameraStorageKey(workId: string, pageId: string): string {
  return `${CAMERA_STORAGE_PREFIX}.${workId}.${pageId}`;
}

type CameraStorage = Pick<Storage, "getItem" | "setItem">;

export function loadStoredCamera(
  storage: CameraStorage | null | undefined,
  workId: string,
  pageId: string,
): CanvasCamera | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(cameraStorageKey(workId, pageId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CanvasCamera> | null;
    if (
      !parsed ||
      typeof parsed.x !== "number" ||
      typeof parsed.y !== "number" ||
      typeof parsed.zoom !== "number" ||
      !Number.isFinite(parsed.x) ||
      !Number.isFinite(parsed.y) ||
      !Number.isFinite(parsed.zoom)
    ) {
      return null;
    }
    return { x: parsed.x, y: parsed.y, zoom: clampZoom(parsed.zoom) };
  } catch {
    return null;
  }
}

export function storeCamera(
  storage: CameraStorage | null | undefined,
  workId: string,
  pageId: string,
  camera: CanvasCamera,
): void {
  if (!storage) return;
  try {
    storage.setItem(
      cameraStorageKey(workId, pageId),
      JSON.stringify({
        x: Math.round(camera.x * 100) / 100,
        y: Math.round(camera.y * 100) / 100,
        zoom: Math.round(camera.zoom * 10000) / 10000,
      }),
    );
  } catch {
    // Storage may be unavailable or full; camera persistence is best-effort.
  }
}
