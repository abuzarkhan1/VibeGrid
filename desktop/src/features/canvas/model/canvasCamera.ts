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

export function fitCamera(
  frames: readonly Pick<DesignFrame, "x" | "y" | "width" | "height" | "hidden">[],
  viewport: CanvasSize,
  padding = 48,
  maxZoom = 1,
  topInset = 0,
  bottomInset = 0,
): CanvasCamera {
  const bounds = frameBounds(frames);
  if (!bounds) return { ...IDENTITY_CAMERA };
  const usableWidth = Math.max(1, viewport.width - padding * 2);
  const usableHeight = Math.max(
    1,
    viewport.height - topInset - bottomInset - padding * 2,
  );
  const zoom = clampZoom(
    Math.min(maxZoom, usableWidth / bounds.width, usableHeight / bounds.height),
  );
  return {
    zoom,
    x: (viewport.width - bounds.width * zoom) / 2 - bounds.x * zoom,
    y:
      topInset +
      (viewport.height - topInset - bottomInset - bounds.height * zoom) / 2 -
      bounds.y * zoom,
  };
}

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
  const zoomDiff = to.zoom - from.zoom;
  if (Math.abs(zoomDiff) < 1e-6) {
    return {
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t,
      zoom: from.zoom + zoomDiff * t,
    };
  }
  const zoom = from.zoom * (to.zoom / from.zoom) ** t;
  const u = (zoom - from.zoom) / zoomDiff;
  return {
    x: from.x + (to.x - from.x) * u,
    y: from.y + (to.y - from.y) * u,
    zoom,
  };
}

export interface DotGridMetrics {
  minorStep: number;
  majorStep: number;
  minorOffsetX: number;
  minorOffsetY: number;
  majorOffsetX: number;
  majorOffsetY: number;
  subdivisionOpacity: number;
}

const BASE_GRID_WORLD_STEP = 24;
const MIN_SCREEN_DOT_STEP = 16;
const MAX_SCREEN_DOT_STEP = MIN_SCREEN_DOT_STEP * 2;
const MAJOR_GRID_STRIDE = 4;

function positiveMod(value: number, period: number): number {
  if (period <= 0 || !Number.isFinite(value)) return 0;
  return ((value % period) + period) % period;
}

export function dotGridMetrics(
  camera: CanvasCamera,
  origin: CanvasPoint = { x: 0, y: 0 },
): DotGridMetrics {
  const safeZoom = clampZoom(camera.zoom);
  let worldStep = BASE_GRID_WORLD_STEP;
  while (worldStep * safeZoom < MIN_SCREEN_DOT_STEP) {
    worldStep *= 2;
  }
  while (worldStep * safeZoom >= MAX_SCREEN_DOT_STEP) {
    worldStep /= 2;
  }
  const minorStep = worldStep * safeZoom;
  const majorStep = minorStep * MAJOR_GRID_STRIDE;
  const originX = origin.x + camera.x;
  const originY = origin.y + camera.y;
  const t = Math.max(0, (minorStep - 24) / (MAX_SCREEN_DOT_STEP - 24));
  return {
    minorStep,
    majorStep,
    minorOffsetX: positiveMod(originX, minorStep),
    minorOffsetY: positiveMod(originY, minorStep),
    majorOffsetX: positiveMod(originX, majorStep),
    majorOffsetY: positiveMod(originY, majorStep),
    subdivisionOpacity: t * t * (3 - 2 * t),
  };
}

export interface WheelDeltaLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
}

export function normalizeWheelDelta(event: WheelDeltaLike): CanvasPoint {
  const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
  return {
    x: event.deltaX * scale,
    y: event.deltaY * scale,
  };
}

export function isDiscreteWheelZoom(event: WheelDeltaLike): boolean {
  if (event.deltaMode !== 0) return true;
  const absY = Math.abs(event.deltaY);
  return absY >= 40 && Math.abs(absY - Math.round(absY)) < 0.001;
}

export function wheelZoomFactor(deltaY: number, discrete: boolean): number {
  const clamped = Math.max(-240, Math.min(240, deltaY));
  const sensitivity = discrete ? 0.0018 : 0.0045;
  return Math.exp(-clamped * sensitivity);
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
  }
}
