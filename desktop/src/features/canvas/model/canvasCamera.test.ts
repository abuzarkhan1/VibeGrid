import { describe, expect, it } from "vitest";
import {
  IDENTITY_CAMERA,
  cameraCenteredOn,
  cameraEquals,
  cameraForViewport,
  cameraStorageKey,
  clampZoom,
  dotGridMetrics,
  easeOutCubic,
  fitCamera,
  frameBounds,
  interpolateCamera,
  isDiscreteWheelZoom,
  loadStoredCamera,
  normalizeWheelDelta,
  panCamera,
  screenToWorld,
  storeCamera,
  viewportForCamera,
  wheelZoomFactor,
  worldToScreen,
  zoomCameraAt,
  zoomCameraTo,
  type CanvasCamera,
} from "./canvasCamera";
import { matchCanvasShortcut } from "./canvasShortcuts";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("canvas camera", () => {
  it("round-trips world and screen points", () => {
    const camera: CanvasCamera = { x: 120, y: -40, zoom: 1.5 };
    const screen = worldToScreen(camera, { x: 80, y: 20 });
    expect(screen).toEqual({ x: 240, y: -10 });
    expect(screenToWorld(camera, screen)).toEqual({ x: 80, y: 20 });
  });

  it("clamps zoom to the canvas limits", () => {
    expect(clampZoom(0.0001)).toBe(0.05);
    expect(clampZoom(100)).toBe(8);
    expect(clampZoom(Number.NaN)).toBe(1);
  });

  it("zooms around the cursor without moving the point under it", () => {
    const camera: CanvasCamera = { x: 40, y: 20, zoom: 1 };
    const cursor = { x: 300, y: 200 };
    const worldBefore = screenToWorld(camera, cursor);
    const next = zoomCameraAt(camera, cursor, 2);
    expect(next.zoom).toBe(2);
    expect(screenToWorld(next, cursor).x).toBeCloseTo(worldBefore.x, 5);
    expect(screenToWorld(next, cursor).y).toBeCloseTo(worldBefore.y, 5);
  });

  it("pans by screen pixels", () => {
    const camera: CanvasCamera = { x: 10, y: 20, zoom: 2 };
    expect(panCamera(camera, 15, -5)).toEqual({ x: 25, y: 15, zoom: 2 });
  });

  it("fits visible frames centered inside the viewport", () => {
    const frames = [
      { x: 0, y: 0, width: 400, height: 300 },
      { x: 600, y: 100, width: 200, height: 200 },
    ];
    const camera = fitCamera(frames, { width: 1000, height: 800 }, 50);
    expect(camera.zoom).toBe(1);
    expect(camera.x).toBe((1000 - 800) / 2);
    expect(camera.y).toBe((800 - 300) / 2);
  });

  it("can enlarge a selection while regular fit stays capped at actual size", () => {
    const bounds = [{ x: -100, y: 50, width: 50, height: 50 }];
    const viewport = { width: 800, height: 600 };
    expect(fitCamera(bounds, viewport).zoom).toBe(1);
    const fit = fitCamera(bounds, viewport, 40, 4);
    expect(fit.zoom).toBe(4);
    expect(worldToScreen(fit, { x: -75, y: 75 })).toEqual({ x: 400, y: 300 });
  });

  it("shrinks zoom when the content is larger than the viewport", () => {
    const camera = fitCamera(
      [{ x: 0, y: 0, width: 2000, height: 1000 }],
      { width: 1000, height: 600 },
      0,
    );
    expect(camera.zoom).toBeCloseTo(0.5, 5);
    expect(camera.x).toBeCloseTo(0, 5);
    expect(camera.y).toBeCloseTo(50, 5);
  });

  it("skips hidden frames and resets to identity when empty", () => {
    expect(frameBounds([{ x: 0, y: 0, width: 10, height: 10, hidden: true }])).toBeNull();
    expect(fitCamera([], { width: 500, height: 400 })).toEqual(IDENTITY_CAMERA);
  });

  it("zooms around the viewport center and keeps it fixed", () => {
    const camera: CanvasCamera = { x: 0, y: 0, zoom: 1 };
    const viewport = { width: 800, height: 600 };
    const centerWorld = screenToWorld(camera, { x: 400, y: 300 });
    const next = zoomCameraTo(camera, viewport, 2);
    const centerAfter = screenToWorld(next, { x: 400, y: 300 });
    expect(centerAfter.x).toBeCloseTo(centerWorld.x, 5);
    expect(centerAfter.y).toBeCloseTo(centerWorld.y, 5);
  });

  it("centers a world point at a requested zoom", () => {
    const camera = cameraCenteredOn({ x: 100, y: 50 }, { width: 400, height: 300 }, 2);
    expect(worldToScreen(camera, { x: 100, y: 50 })).toEqual({ x: 200, y: 150 });
  });

  it("interpolates camera animation with eased progress", () => {
    const from: CanvasCamera = { x: 0, y: 0, zoom: 1 };
    const to: CanvasCamera = { x: 100, y: 50, zoom: 2 };
    const mid = interpolateCamera(from, to, easeOutCubic(0.5));
    expect(mid.x).toBeGreaterThan(50);
    expect(mid.x).toBeLessThan(100);
    expect(mid.zoom).toBeGreaterThan(Math.SQRT2);
    expect(interpolateCamera(from, to, 0)).toEqual(from);
    expect(interpolateCamera(from, to, 1)).toEqual(to);
  });

  it("converts to and from the persisted viewport shape", () => {
    expect(cameraForViewport({ x: 10, y: 20, zoom: 99 })).toEqual({
      x: 10,
      y: 20,
      zoom: 8,
    });
    expect(viewportForCamera({ x: 1, y: 2, zoom: 0.5 })).toEqual({
      x: 1,
      y: 2,
      zoom: 0.5,
    });
  });

  it("persists per work and page in storage", () => {
    const storage = memoryStorage();
    expect(loadStoredCamera(storage, "work-1", "page-1")).toBeNull();
    storeCamera(storage, "work-1", "page-1", { x: 12.345, y: -4.5, zoom: 1.5 });
    expect(cameraStorageKey("work-1", "page-1")).toBe(
      "vibegrid.canvas.camera.work-1.page-1",
    );
    const loaded = loadStoredCamera(storage, "work-1", "page-1");
    expect(loaded).toEqual({ x: 12.35, y: -4.5, zoom: 1.5 });
    expect(loadStoredCamera(storage, "work-1", "page-2")).toBeNull();
  });

  it("ignores corrupt stored cameras", () => {
    const storage = memoryStorage();
    storage.setItem("vibegrid.canvas.camera.w.p", "{not json");
    expect(loadStoredCamera(storage, "w", "p")).toBeNull();
    storage.setItem(
      "vibegrid.canvas.camera.w.p",
      JSON.stringify({ x: "a", y: 0, zoom: 1 }),
    );
    expect(loadStoredCamera(storage, "w", "p")).toBeNull();
  });

  it("compares cameras with a small tolerance", () => {
    expect(cameraEquals({ x: 0, y: 0, zoom: 1 }, { x: 0.001, y: 0, zoom: 1 })).toBe(true);
    expect(cameraEquals({ x: 0, y: 0, zoom: 1 }, { x: 0, y: 0, zoom: 2 })).toBe(false);
  });

  it("keeps the zoom anchor fixed without curved drift during interpolation", () => {
    const from: CanvasCamera = { x: 40, y: -30, zoom: 1 };
    const anchor = { x: 420, y: 260 };
    const to = zoomCameraAt(from, anchor, 3);
    const expectedWorld = screenToWorld(from, anchor);
    for (const progress of [0.2, 0.5, 0.8]) {
      const mid = interpolateCamera(from, to, progress);
      const midWorld = screenToWorld(mid, anchor);
      expect(midWorld.x).toBeCloseTo(expectedWorld.x, 5);
      expect(midWorld.y).toBeCloseTo(expectedWorld.y, 5);
    }
  });

  it("fades subdivisions in before the grid switches density", () => {
    const grid = (zoom: number) => dotGridMetrics({ x: 0, y: 0, zoom });
    expect(grid(1).subdivisionOpacity).toBe(0);
    expect(grid(28 / 24).subdivisionOpacity).toBeCloseTo(0.5);
    expect(grid(31.999 / 24).subdivisionOpacity).toBeCloseTo(1);
    expect(grid(32 / 24).minorStep).toBe(16);
    expect(grid(32 / 24).subdivisionOpacity).toBe(0);
  });

  it("computes octave-stepped dot grid metrics aligned to camera and viewport origin", () => {
    const normal = dotGridMetrics({ x: 10, y: 5, zoom: 1 }, { x: 20, y: 0 });
    expect(normal.minorStep).toBe(24);
    expect(normal.majorStep).toBe(96);
    expect(normal.minorOffsetX).toBe(6);
    expect(normal.minorOffsetY).toBe(5);

    const zoomedOut = dotGridMetrics({ x: 0, y: 0, zoom: 0.2 });
    expect(zoomedOut.minorStep).toBeGreaterThanOrEqual(16);
    expect(zoomedOut.majorStep).toBe(zoomedOut.minorStep * 4);

    const zoomedIn = dotGridMetrics({ x: 0, y: 0, zoom: 4 });
    expect(zoomedIn.minorStep).toBeLessThanOrEqual(56);
    expect(zoomedIn.minorStep).toBeGreaterThanOrEqual(16);
  });

  it("normalizes wheel deltas and differentiates discrete mouse wheels from trackpad pinch", () => {
    expect(normalizeWheelDelta({ deltaX: 2, deltaY: -3, deltaMode: 1 })).toEqual({
      x: 32,
      y: -48,
    });
    expect(isDiscreteWheelZoom({ deltaX: 0, deltaY: 120, deltaMode: 0 })).toBe(true);
    expect(isDiscreteWheelZoom({ deltaX: 0, deltaY: 3, deltaMode: 1 })).toBe(true);
    expect(isDiscreteWheelZoom({ deltaX: 0, deltaY: -4.5, deltaMode: 0 })).toBe(false);
    expect(wheelZoomFactor(-100, true)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100, true)).toBeLessThan(1);
    expect(wheelZoomFactor(-9999, true)).toBeCloseTo(wheelZoomFactor(-240, true), 6);
  });

  it("matches Mod+Shift+Arrow for large canvas resize shortcuts", () => {
    expect(
      matchCanvasShortcut({ key: "ArrowRight", metaKey: true, shiftKey: true }),
    ).toEqual({ action: "resize-right", step: 8 });
    expect(
      matchCanvasShortcut({ key: "ArrowDown", ctrlKey: true, shiftKey: false }),
    ).toEqual({ action: "resize-down", step: 1 });
  });
});
