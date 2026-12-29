import { snapFrame } from "../../model/canvasStudio";
import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import {
  axisLockedDelta,
  clampFrameToLimits,
  movedFramePositions,
  normalizeRotation,
  patchInlineStyle,
  rectFromPoints,
  resizeRect,
  rotatePointAround,
  rotationFromStyle,
  rotationGestureDegrees,
  rotationStyleChanges,
  spacingValue,
  type FrameMoveOrigin,
  type GestureRect,
  type ResizeHandle,
  type SpacingHandle,
} from "../../model/canvasGestures";
import { canDropLayer, layerDropZone, type LayerDropZone } from "../../model/canvasLayerDrop";
import {
  findLayer,
  framesIntersecting,
  hitFrameAt,
  layerHoldsLayers,
  resolveSelectionLayerId,
  selectFrame,
  selectFrames,
  selectLayer,
  type CanvasSelection,
} from "../../model/canvasSelection";
import type { CanvasTool } from "../../model/canvasShortcuts";
import {
  isDiscreteWheelZoom,
  normalizeWheelDelta,
  panCamera,
  screenToWorld,
  wheelZoomFactor,
  worldToScreen,
  type CanvasCamera,
  type CanvasPoint,
} from "../../model/canvasCamera";
import { claimTrackpadMagnify } from "../../../../platform/tauri/trackpadZoom";
import {
  CANVAS_LIMITS,
  type CanvasFrameLayout,
  type DesignFrame,
  type DesignLayerTree,
} from "../../model/types";
import type { CanvasRenderer } from "./canvasRenderer";
import type { CanvasGestureLayer, ScreenRect } from "./canvasGestureLayer";
import { findEditableTextLayer, draggedSubtreeIds } from "./canvasTextEdit";
import type { CanvasCameraController } from "./useCanvasCamera";

const DRAG_THRESHOLD = 3;

export interface CanvasGestureCallbacks {
  getSelection(): CanvasSelection;
  select(selection: CanvasSelection): void;
  getTool(): CanvasTool;
  setTool(tool: CanvasTool): void;
  isSpaceHeld(): boolean;
  camera(): CanvasCamera;
  cameraController(): CanvasCameraController;
  frames(): DesignFrame[];
  rendererFor(frameId: string): CanvasRenderer | null;
  frameElement(frameId: string): HTMLElement | null;
  gestureLayer(): CanvasGestureLayer | null;
  onFrameLayout(
    frames: CanvasFrameLayout[],
    selectionAfter: CanvasSelection,
    label: string,
  ): void;
  onFrameCreate(rect: GestureRect): void;
  onLayerCreate(tool: "rect" | "text", rect: GestureRect): void;
  onLayerMove(
    frameId: string,
    layerId: string,
    targetId: string,
    zone: LayerDropZone,
  ): void;
  onLayerResize(frameId: string, layerId: string, width: number, height: number): void;
  onLayerRotate(frameId: string, layerId: string, rotation: number): void;
  onLayerSpacing?(
    frameId: string,
    layerId: string,
    property: string,
    value: number,
  ): void;
  onHandleDoubleClick?(
    frameId: string,
    layerId: string,
    axes: readonly ("width" | "height")[],
    fill: boolean,
  ): void;
  onStartTextEdit(frameId: string, layerId: string, element: Element): void;
  onCommentPlace(frameId: string, world: CanvasPoint, layerId: string | null): void;
  onCommentMiss?(): void;
  isReadOnly?(): boolean;
  onHoverLayer?(layerId: string | null): void;
}

type DragState =
  | {
      kind: "pan";
      pointerId: number;
      startScreen: CanvasPoint;
      startCamera: CanvasCamera;
      moved: boolean;
    }
  | {
      kind: "marquee";
      pointerId: number;
      startScreen: CanvasPoint;
      startWorld: CanvasPoint;
      currentWorld: CanvasPoint;
      additive: boolean;
    }
  | {
      kind: "draw";
      pointerId: number;
      tool: "frame" | "rect";
      startWorld: CanvasPoint;
      currentWorld: CanvasPoint;
    }
  | {
      kind: "frame-move";
      pointerId: number;
      startWorld: CanvasPoint;
      origins: FrameMoveOrigin[];
      moved: boolean;
      positions: Array<{ frameId: string; x: number; y: number }>;
      selectionAfter: CanvasSelection;
    }
  | {
      kind: "frame-resize";
      pointerId: number;
      frameId: string;
      handle: ResizeHandle;
      startWorld: CanvasPoint;
      startRect: GestureRect;
      moved: boolean;
      rect: GestureRect;
      selectionAfter: CanvasSelection;
    }
  | {
      kind: "layer-move";
      pointerId: number;
      frameId: string;
      layerId: string;
      startScreen: CanvasPoint;
      startWorld: CanvasPoint;
      moved: boolean;
      startRect: GestureRect;
      subtree: Set<string>;
      drop: { targetId: string; zone: LayerDropZone } | null;
    }
  | {
      kind: "layer-resize";
      pointerId: number;
      frameId: string;
      layerId: string;
      handle: ResizeHandle;
      startWorld: CanvasPoint;
      startScreenRect: GestureRect;
      startWorldRect: GestureRect;
      startRotation: number;
      moved: boolean;
      rect: GestureRect;
    }
  | {
      kind: "layer-rotate";
      pointerId: number;
      frameId: string;
      layerId: string;
      center: CanvasPoint;
      startPointer: CanvasPoint;
      startRotation: number;
      startStyle: string | null;
      moved: boolean;
      rotation: number;
    }
  | {
      kind: "spacing";
      pointerId: number;
      frameId: string;
      layerId: string;
      handle: SpacingHandle;
      property: string;
      origin: number;
      row: boolean;
      startWorld: CanvasPoint;
      startStyle: string | null;
      moved: boolean;
      value: number;
    };

const DOUBLE_CLICK_MS = 400;
const DOUBLE_CLICK_DISTANCE = 6;

function toViewportPoint(viewport: HTMLElement, clientX: number, clientY: number): CanvasPoint {
  const rect = viewport.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

function screenRectFromWorld(rect: GestureRect, camera: CanvasCamera): ScreenRect {
  const origin = worldToScreen(camera, { x: rect.x, y: rect.y });
  return {
    x: origin.x,
    y: origin.y,
    width: rect.width * camera.zoom,
    height: rect.height * camera.zoom,
  };
}

function hitLayer(
  renderer: CanvasRenderer | null,
  tree: DesignLayerTree,
  clientX: number,
  clientY: number,
): { element: Element; layerId: string } | null {
  if (!renderer) return null;
  let hit: Element | null = null;
  try {
    hit = renderer.shadow.elementFromPoint(clientX, clientY);
  } catch {
    hit = null;
  }
  const layerEl = hit?.closest?.("[data-vc-layer]") ?? null;
  const rawId = layerEl?.getAttribute("data-vc-layer") ?? null;
  if (!layerEl || !rawId) return null;
  const layerId = resolveSelectionLayerId(tree, rawId);
  if (!layerId) return null;
  const element =
    layerId === rawId ? layerEl : (renderer.elementForLayer(layerId) ?? layerEl);
  return { element, layerId };
}

export interface UseCanvasGesturesArgs {
  viewportRef: RefObject<HTMLDivElement | null>;
  callbacks: CanvasGestureCallbacks;
}

export interface CanvasGestureHandlers {
  onPointerDown(event: ReactPointerEvent<HTMLDivElement>): void;
  onPointerMove(event: ReactPointerEvent<HTMLDivElement>): void;
  onPointerUp(event: ReactPointerEvent<HTMLDivElement>): void;
  onPointerCancel(event: ReactPointerEvent<HTMLDivElement>): void;
  onPointerLeave(event: ReactPointerEvent<HTMLDivElement>): void;
  onDoubleClick(event: ReactMouseEvent<HTMLDivElement>): void;
}

export function useCanvasGestures({
  viewportRef,
  callbacks,
}: UseCanvasGesturesArgs): CanvasGestureHandlers {
  const callbacksRef = useRef(callbacks);
  callbacksRef.current = callbacks;
  const dragRef = useRef<DragState | null>(null);
  const hoverRef = useRef<string | null>(null);
  const lastPointerRef = useRef<CanvasPoint | null>(null);
  const lastHandlePressRef = useRef<{
    time: number;
    x: number;
    y: number;
    handle: string;
    frameId: string;
    layerId: string;
  } | null>(null);

  const reportHover = (layerId: string | null) => {
    if (hoverRef.current === layerId) return;
    hoverRef.current = layerId;
    callbacksRef.current.onHoverLayer?.(layerId);
  };

  const setDraggingChrome = (dragging: boolean) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    if (dragging) viewport.dataset.canvasDragging = "";
    else delete viewport.dataset.canvasDragging;
  };

  const setPanningChrome = (panning: boolean) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    if (panning) viewport.dataset.canvasPanning = "";
    else delete viewport.dataset.canvasPanning;
  };

  const releaseCapture = (pointerId: number) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    try {
      if (viewport.hasPointerCapture?.(pointerId)) {
        viewport.releasePointerCapture(pointerId);
      }
    } catch {
    }
  };

  const revertDrag = (drag: DragState | null) => {
    const cb = callbacksRef.current;
    cb.gestureLayer()?.clear();
    if (!drag) return;
    if (drag.kind === "pan") {
      cb.cameraController().commitCamera(drag.startCamera);
    } else if (drag.kind === "frame-move") {
      for (const origin of drag.origins) {
        const el = cb.frameElement(origin.frameId);
        if (el) el.style.transform = `translate(${origin.x}px, ${origin.y}px)`;
      }
    } else if (drag.kind === "frame-resize") {
      const el = cb.frameElement(drag.frameId);
      if (el) {
        el.style.transform = `translate(${drag.startRect.x}px, ${drag.startRect.y}px)`;
        el.style.width = `${drag.startRect.width}px`;
        el.style.height = `${drag.startRect.height}px`;
      }
      const renderer = cb.rendererFor(drag.frameId);
      if (renderer) {
        renderer.host.style.width = `${drag.startRect.width}px`;
        renderer.host.style.height = `${drag.startRect.height}px`;
        const content = renderer.shadow.querySelector<HTMLElement>("[data-vc-frame]");
        if (content) {
          content.style.width = renderer.host.style.width;
          content.style.height = renderer.host.style.height;
        }
      }
    } else if (drag.kind === "layer-resize") {
      const renderer = cb.rendererFor(drag.frameId);
      const el = renderer?.elementForLayer(drag.layerId) as HTMLElement | null;
      if (el) {
        el.style.width = `${drag.startWorldRect.width}px`;
        el.style.height = `${drag.startWorldRect.height}px`;
      }
    } else if (drag.kind === "layer-rotate") {
      const renderer = cb.rendererFor(drag.frameId);
      const el = renderer?.elementForLayer(drag.layerId) as HTMLElement | null;
      if (el) {
        if (drag.startStyle === null) el.removeAttribute("style");
        else el.setAttribute("style", drag.startStyle);
      }
    } else if (drag.kind === "spacing") {
      const renderer = cb.rendererFor(drag.frameId);
      const el = renderer?.elementForLayer(drag.layerId) as HTMLElement | null;
      if (el) {
        if (drag.startStyle === null) el.removeAttribute("style");
        else el.setAttribute("style", drag.startStyle);
      }
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current;
    if (!viewport || dragRef.current) return;
    const cb = callbacksRef.current;
    const camera = cb.camera();
    const screen = toViewportPoint(viewport, event.clientX, event.clientY);
    lastPointerRef.current = screen;
    const world = screenToWorld(camera, screen);
    const tool = cb.getTool();
    const target = event.target as Element | null;
    if (target?.closest?.("[data-canvas-text-toolbar], [data-canvas-text-editor]")) {
      return;
    }
    const handleEl = target?.closest?.("[data-canvas-handle]") as HTMLElement | null;
    const spacingEl = target?.closest?.("[data-canvas-spacing]") as HTMLElement | null;

    if (event.button !== 0 && event.button !== 1) return;
    cb.cameraController().stopMotion();
    if (event.button === 1 || cb.isSpaceHeld() || tool === "hand") {
      event.preventDefault();
      setPanningChrome(true);
      dragRef.current = {
        kind: "pan",
        pointerId: event.pointerId,
        startScreen: screen,
        startCamera: { ...camera },
        moved: false,
      };
      try {
        viewport.setPointerCapture(event.pointerId);
      } catch {
      }
      return;
    }

    try {
      viewport.focus({ preventScroll: true });
    } catch {
    }

    if (spacingEl) {
      event.preventDefault();
      reportHover(null);
      const frameId = spacingEl.dataset.canvasSpacingFrame;
      const layerId = spacingEl.dataset.canvasSpacingLayer;
      const spacing = spacingEl.dataset.canvasSpacing as SpacingHandle | undefined;
      if (!frameId || !layerId || !spacing || cb.isReadOnly?.()) return;
      const renderer = cb.rendererFor(frameId);
      const element = renderer?.elementForLayer(layerId) as HTMLElement | null;
      if (!element) return;
      const style = getComputedStyle(element);
      const row = style.flexDirection.startsWith("row");
      const property =
        spacing === "gap" ? (row ? "column-gap" : "row-gap") : spacing;
      const origin = Number.parseFloat(style.getPropertyValue(property)) || 0;
      setDraggingChrome(true);
      dragRef.current = {
        kind: "spacing",
        pointerId: event.pointerId,
        frameId,
        layerId,
        handle: spacing,
        property,
        origin,
        row,
        startWorld: world,
        startStyle: element.getAttribute("style"),
        moved: false,
        value: origin,
      };
      try {
        viewport.setPointerCapture(event.pointerId);
      } catch {
      }
      return;
    }

    if (handleEl) {
      event.preventDefault();
      reportHover(null);
      const handle = handleEl.dataset.canvasHandle as string;
      const layerHandle = handleEl.dataset.canvasHandleLayer;
      const frameId = handleEl.dataset.canvasHandleFrame;
      if (handle === "rotate" && layerHandle && frameId) {
        const renderer = cb.rendererFor(frameId);
        const element = renderer?.elementForLayer(layerHandle) as HTMLElement | null;
        if (!renderer || !element) return;
        setDraggingChrome(true);
        const viewportRect = viewport.getBoundingClientRect();
        const elRect = element.getBoundingClientRect();
        const center = {
          x:
            ((elRect.left + elRect.right) / 2 - viewportRect.left - camera.x) /
            camera.zoom,
          y:
            ((elRect.top + elRect.bottom) / 2 - viewportRect.top - camera.y) /
            camera.zoom,
        };
        const startStyle = element.getAttribute("style");
        const startRotation = rotationFromStyle(startStyle);
        dragRef.current = {
          kind: "layer-rotate",
          pointerId: event.pointerId,
          frameId,
          layerId: layerHandle,
          center,
          startPointer: world,
          startRotation,
          startStyle,
          moved: false,
          rotation: startRotation,
        };
        try {
          viewport.setPointerCapture(event.pointerId);
        } catch {
        }
        return;
      }
      if (layerHandle && frameId) {
        const renderer = cb.rendererFor(frameId);
        const element = renderer?.elementForLayer(layerHandle);
        if (!renderer || !element) return;
        const previous = lastHandlePressRef.current;
        if (
          cb.onHandleDoubleClick &&
          !cb.isReadOnly?.() &&
          previous &&
          previous.handle === handle &&
          previous.frameId === frameId &&
          previous.layerId === layerHandle &&
          event.timeStamp - previous.time <= DOUBLE_CLICK_MS &&
          Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <=
            DOUBLE_CLICK_DISTANCE
        ) {
          lastHandlePressRef.current = null;
          const axes = [
            ...(/[ew]/.test(handle) ? (["width"] as const) : []),
            ...(/[ns]/.test(handle) ? (["height"] as const) : []),
          ];
          if (axes.length > 0) {
            cb.onHandleDoubleClick(frameId, layerHandle, axes, event.altKey);
            return;
          }
        }
        lastHandlePressRef.current = {
          time: event.timeStamp,
          x: event.clientX,
          y: event.clientY,
          handle,
          frameId,
          layerId: layerHandle,
        };
        setDraggingChrome(true);
        const startRotation = rotationFromStyle(element.getAttribute("style"));
        const viewportRect = viewport.getBoundingClientRect();
        const elRect = element.getBoundingClientRect();
        const startScreenRect = {
          x: elRect.left - viewportRect.left,
          y: elRect.top - viewportRect.top,
          width: elRect.width,
          height: elRect.height,
        };
        let startWorldRect = {
          x: (startScreenRect.x - camera.x) / camera.zoom,
          y: (startScreenRect.y - camera.y) / camera.zoom,
          width: startScreenRect.width / camera.zoom,
          height: startScreenRect.height / camera.zoom,
        };
        // EXTERNAL(Browser DOM): In the browser DOM, `getBoundingClientRect()` returns an
        // axis-aligned bounding box for CSS-rotated elements, so resize gestures must read the
        // unrotated layout box dimensions to compute accurate deltas.
        const layoutWidth = (element as HTMLElement).offsetWidth ?? 0;
        const layoutHeight = (element as HTMLElement).offsetHeight ?? 0;
        if (startRotation !== 0 && layoutWidth > 0 && layoutHeight > 0) {
          const centerX =
            (startWorldRect.x + startWorldRect.width / 2);
          const centerY =
            (startWorldRect.y + startWorldRect.height / 2);
          startWorldRect = {
            x: centerX - layoutWidth / 2,
            y: centerY - layoutHeight / 2,
            width: layoutWidth,
            height: layoutHeight,
          };
        }
        dragRef.current = {
          kind: "layer-resize",
          pointerId: event.pointerId,
          frameId,
          layerId: layerHandle,
          handle: handle as ResizeHandle,
          startWorld: world,
          startScreenRect,
          startWorldRect,
          startRotation,
          moved: false,
          rect: startWorldRect,
        };
        try {
          viewport.setPointerCapture(event.pointerId);
        } catch {
        }
        return;
      }
      if (frameId) {
        const frame = cb.frames().find((entry) => entry.id === frameId);
        if (!frame) return;
        setDraggingChrome(true);
        dragRef.current = {
          kind: "frame-resize",
          pointerId: event.pointerId,
          frameId,
          handle: handle as ResizeHandle,
          startWorld: world,
          startRect: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
          moved: false,
          rect: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
          selectionAfter: cb.getSelection(),
        };
        try {
          viewport.setPointerCapture(event.pointerId);
        } catch {
        }
        return;
      }
      return;
    }

    event.preventDefault();
    reportHover(null);

    if (tool === "frame" || tool === "rect") {
      setDraggingChrome(true);
      dragRef.current = {
        kind: "draw",
        pointerId: event.pointerId,
        tool,
        startWorld: world,
        currentWorld: world,
      };
      try {
        viewport.setPointerCapture(event.pointerId);
      } catch {
      }
      return;
    }

    if (tool === "text") {
      cb.onLayerCreate("text", { x: world.x, y: world.y, width: 0, height: 0 });
      cb.setTool("select");
      return;
    }

    if (tool === "comment") {
      if (cb.isReadOnly?.()) {
        cb.setTool("select");
        return;
      }
      const frames = cb.frames();
      const frame = hitFrameAt(frames, world);
      if (!frame) {
        cb.onCommentMiss?.();
        cb.setTool("select");
        return;
      }
      const renderer = cb.rendererFor(frame.id);
      const hit = !frame.locked
        ? hitLayer(renderer, frame.layers, event.clientX, event.clientY)
        : null;
      cb.onCommentPlace(frame.id, world, hit?.layerId ?? null);
      cb.setTool("select");
      return;
    }

    const frames = cb.frames();
    const frame = hitFrameAt(frames, world);
    if (!frame) {
      setDraggingChrome(true);
      dragRef.current = {
        kind: "marquee",
        pointerId: event.pointerId,
        startScreen: screen,
        startWorld: world,
        currentWorld: world,
        additive: event.shiftKey,
      };
      try {
        viewport.setPointerCapture(event.pointerId);
      } catch {
      }
      return;
    }

    const renderer = cb.rendererFor(frame.id);
    const hit = !frame.locked
      ? hitLayer(renderer, frame.layers, event.clientX, event.clientY)
      : null;
    const current = cb.getSelection();
    const additive = event.shiftKey;

    if (hit && !frame.locked) {
      const already =
        current.activeFrameId === frame.id && current.layerIds.includes(hit.layerId);
      if (!already) {
        cb.select(selectLayer(current, frame.id, hit.layerId, additive));
      }
      setDraggingChrome(true);
      const viewportRect = viewport.getBoundingClientRect();
      const elRect = hit.element.getBoundingClientRect();
      dragRef.current = {
        kind: "layer-move",
        pointerId: event.pointerId,
        frameId: frame.id,
        layerId: hit.layerId,
        startScreen: screen,
        startWorld: world,
        moved: false,
        startRect: {
          x: elRect.left - viewportRect.left,
          y: elRect.top - viewportRect.top,
          width: elRect.width,
          height: elRect.height,
        },
        subtree: draggedSubtreeIds(frame.layers, hit.layerId),
        drop: null,
      };
      try {
        viewport.setPointerCapture(event.pointerId);
      } catch {
      }
      return;
    }

    const alreadyFrame = current.frameIds.includes(frame.id);
    const nextSelection = alreadyFrame
      ? current
      : selectFrame(current, frame.id, additive);
    if (!alreadyFrame) cb.select(nextSelection);
    const moveIds =
      nextSelection.frameIds.includes(frame.id) && nextSelection.frameIds.length > 0
        ? nextSelection.frameIds
        : [frame.id];
    const origins: FrameMoveOrigin[] = frames
      .filter((entry) => moveIds.includes(entry.id) && !entry.locked)
      .map((entry) => ({ frameId: entry.id, x: entry.x, y: entry.y }));
    setDraggingChrome(true);
    dragRef.current = {
      kind: "frame-move",
      pointerId: event.pointerId,
      startWorld: world,
      origins,
      moved: false,
      positions: origins.map((origin) => ({ ...origin })),
      selectionAfter: nextSelection,
    };
    try {
      viewport.setPointerCapture(event.pointerId);
    } catch {
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const viewport = viewportRef.current;
    if (!viewport) return;
    const pointerScreen = toViewportPoint(viewport, event.clientX, event.clientY);
    lastPointerRef.current = pointerScreen;
    if (!drag) {
      const cb = callbacksRef.current;
      if (cb.getTool() !== "select") {
        reportHover(null);
        return;
      }
      const world = screenToWorld(cb.camera(), pointerScreen);
      const frame = hitFrameAt(cb.frames(), world);
      const hit =
        frame && !frame.locked
          ? hitLayer(
              cb.rendererFor(frame.id),
              frame.layers,
              event.clientX,
              event.clientY,
            )
          : null;
      reportHover(hit?.layerId ?? null);
      return;
    }
    if (drag.pointerId !== event.pointerId) return;
    const cb = callbacksRef.current;
    const camera = cb.camera();
    const layer = cb.gestureLayer();
    const screen = toViewportPoint(viewport, event.clientX, event.clientY);
    const world = screenToWorld(camera, screen);

    switch (drag.kind) {
      case "pan": {
        const dx = screen.x - drag.startScreen.x;
        const dy = screen.y - drag.startScreen.y;
        if (!drag.moved && Math.hypot(dx, dy) < 2) return;
        drag.moved = true;
        cb.cameraController().applyCamera(panCamera(drag.startCamera, dx, dy));
        return;
      }
      case "marquee": {
        drag.currentWorld = world;
        const rect = rectFromPoints(drag.startWorld, world);
        layer?.setMarquee(screenRectFromWorld(rect, camera));
        return;
      }
      case "draw": {
        drag.currentWorld = world;
        const rect = rectFromPoints(drag.startWorld, world);
        layer?.setMarquee(screenRectFromWorld(rect, camera));
        layer?.setChip(`${Math.round(rect.width)} × ${Math.round(rect.height)}`, screen);
        return;
      }
      case "frame-move": {
        const dxWorld = world.x - drag.startWorld.x;
        const dyWorld = world.y - drag.startWorld.y;
        if (
          !drag.moved &&
          Math.hypot(dxWorld * camera.zoom, dyWorld * camera.zoom) < DRAG_THRESHOLD
        ) {
          return;
        }
        drag.moved = true;
        const delta = axisLockedDelta(dxWorld, dyWorld, event.shiftKey);
        drag.positions = movedFramePositions(drag.origins, delta.x, delta.y, false);
        const first=drag.positions[0];
        const base=cb.frames().find(f=>f.id===first?.frameId);
        layer?.setGuides([]);
        layer?.setChip(null);
        if(base && !event.altKey && !event.shiftKey){
          const moving=new Set(drag.positions.map(p=>p.frameId));
          const snapped=snapFrame({...base,x:first.x,y:first.y},cb.frames().filter(f=>!moving.has(f.id)),camera.zoom);
          const dx=snapped.x-first.x,dy=snapped.y-first.y;
          for(const p of drag.positions){p.x+=dx;p.y+=dy}
          if(snapped.gaps.length)layer?.setChip("Equal spacing · "+snapped.gaps.map(n=>Math.round(n)+" px").join(" / "),screen);
          layer?.setGuides(snapped.guides.map(g=>({...g,value:g.value*camera.zoom+camera[g.axis]})));
        }
        for (const position of drag.positions) {
          const el = cb.frameElement(position.frameId);
          if (el) el.style.transform = `translate(${position.x}px, ${position.y}px)`;
        }
        return;
      }
      case "frame-resize": {
        const dxWorld = world.x - drag.startWorld.x;
        const dyWorld = world.y - drag.startWorld.y;
        if (
          !drag.moved &&
          Math.hypot(dxWorld * camera.zoom, dyWorld * camera.zoom) < DRAG_THRESHOLD
        ) {
          return;
        }
        drag.moved = true;
        drag.rect = clampFrameToLimits(
          resizeRect(drag.startRect, drag.handle, dxWorld, dyWorld, CANVAS_LIMITS.frameMinSize),
          {
            maxWidth: CANVAS_LIMITS.frameMaxWidth,
            maxHeight: CANVAS_LIMITS.frameMaxHeight,
            minSize: CANVAS_LIMITS.frameMinSize,
          },
        );
        const el = cb.frameElement(drag.frameId);
        if (el) {
          el.style.transform = `translate(${drag.rect.x}px, ${drag.rect.y}px)`;
          el.style.width = `${drag.rect.width}px`;
          el.style.height = `${drag.rect.height}px`;
        }
        const renderer = cb.rendererFor(drag.frameId);
        if (renderer) {
          renderer.host.style.width = `${drag.rect.width}px`;
          renderer.host.style.height = `${drag.rect.height}px`;
          const content = renderer.shadow.querySelector<HTMLElement>("[data-vc-frame]");
          if (content) {
            content.style.width = renderer.host.style.width;
            content.style.height = renderer.host.style.height;
          }
        }
        layer?.setChip(
          `${Math.round(drag.rect.width)} × ${Math.round(drag.rect.height)}`,
          screen,
        );
        return;
      }
      case "layer-move": {
        const dxScreen = screen.x - drag.startScreen.x;
        const dyScreen = screen.y - drag.startScreen.y;
        if (!drag.moved && Math.hypot(dxScreen, dyScreen) < DRAG_THRESHOLD) return;
        drag.moved = true;
        layer?.setGhost({
          x: drag.startRect.x + dxScreen,
          y: drag.startRect.y + dyScreen,
          width: drag.startRect.width,
          height: drag.startRect.height,
        });
        const frame = cb.frames().find((entry) => entry.id === drag.frameId);
        if (!frame) return;
        const renderer = cb.rendererFor(frame.id);
        let hit: Element | null = null;
        try {
          hit = renderer?.shadow.elementFromPoint(event.clientX, event.clientY) ?? null;
        } catch {
          hit = null;
        }
        const layerEl = hit?.closest?.("[data-vc-layer]") ?? null;
        const rawTargetId = layerEl?.getAttribute("data-vc-layer") ?? null;
        const targetId = rawTargetId
          ? resolveSelectionLayerId(frame.layers, rawTargetId)
          : null;
        if (!layerEl || !targetId || drag.subtree.has(targetId)) {
          layer?.setDropIndicator(null);
          return;
        }
        const targetEl =
          targetId === rawTargetId
            ? layerEl
            : (renderer?.elementForLayer(targetId) ?? layerEl);
        const targetRect = targetEl.getBoundingClientRect();
        const viewportRect = viewport.getBoundingClientRect();
        let zone = layerDropZone(event.clientY, targetRect.top, targetRect.height);
        const targetNode = findLayer(frame.layers, targetId);
        if (zone === "inside" && !layerHoldsLayers(targetNode)) {
          zone = event.clientY < targetRect.top + targetRect.height / 2 ? "before" : "after";
        }
        if (!canDropLayer(frame.layers, drag.layerId, targetId, zone)) {
          drag.drop = null;
          layer?.setDropIndicator(null);
          return;
        }
        drag.drop = { targetId, zone };
        const x = targetRect.left - viewportRect.left;
        const y = targetRect.top - viewportRect.top;
        const width = targetRect.width;
        const height = targetRect.height;
        if (zone === "before") layer?.setDropIndicator({ x, y: y - 1, width, height: 2 });
        else layer?.setDropIndicator({ x, y: y + height - 1, width, height: 2 });
        return;
      }
      case "layer-resize": {
        let dxWorld = world.x - drag.startWorld.x;
        let dyWorld = world.y - drag.startWorld.y;
        if (
          !drag.moved &&
          Math.hypot(dxWorld * camera.zoom, dyWorld * camera.zoom) < DRAG_THRESHOLD
        ) {
          return;
        }
        drag.moved = true;
        if (drag.startRotation !== 0) {
          const local = rotatePointAround({ x: 0, y: 0 }, { x: dxWorld, y: dyWorld }, -drag.startRotation);
          dxWorld = local.x;
          dyWorld = local.y;
        }
        drag.rect = resizeRect(drag.startWorldRect, drag.handle, dxWorld, dyWorld, 1);
        const renderer = cb.rendererFor(drag.frameId);
        const el = renderer?.elementForLayer(drag.layerId) as HTMLElement | null;
        if (el) {
          el.style.width = `${drag.rect.width}px`;
          el.style.height = `${drag.rect.height}px`;
        }
        layer?.setGhost(screenRectFromWorld(drag.rect, camera));
        layer?.setChip(
          `${Math.round(drag.rect.width)} × ${Math.round(drag.rect.height)}`,
          screen,
        );
        return;
      }
      case "layer-rotate": {
        const next = rotationGestureDegrees(
          drag.startRotation,
          drag.center,
          drag.startPointer,
          world,
          event.shiftKey,
        );
        if (!drag.moved && Math.abs(normalizeRotation(next - drag.startRotation)) < 0.5) {
          return;
        }
        drag.moved = true;
        drag.rotation = next;
        const renderer = cb.rendererFor(drag.frameId);
        const el = renderer?.elementForLayer(drag.layerId) as HTMLElement | null;
        if (el) {
          const preview = patchInlineStyle(
            drag.startStyle,
            rotationStyleChanges(drag.startStyle, next),
          );
          if (preview) el.setAttribute("style", preview);
          else el.removeAttribute("style");
        }
        layer?.setChip(`${Math.round(next)}°`, screen);
        return;
      }
      case "spacing": {
        const next = spacingValue(
          drag.origin,
          drag.handle,
          { x: world.x - drag.startWorld.x, y: world.y - drag.startWorld.y },
          drag.row,
        );
        if (!drag.moved && next === drag.origin) return;
        drag.moved = true;
        drag.value = next;
        const renderer = cb.rendererFor(drag.frameId);
        const el = renderer?.elementForLayer(drag.layerId) as HTMLElement | null;
        if (el) el.style.setProperty(drag.property, `${next}px`);
        layer?.setChip(
          `${drag.handle === "gap" ? "gap" : "padding"} ${next}`,
          screen,
        );
        return;
      }
    }
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    const viewport = viewportRef.current;
    if (!drag || !viewport || drag.pointerId !== event.pointerId) return;
    const cb = callbacksRef.current;
    const camera = cb.camera();
    const layer = cb.gestureLayer();
    const screen = toViewportPoint(viewport, event.clientX, event.clientY);
    const world = screenToWorld(camera, screen);
    dragRef.current = null;
    setDraggingChrome(false);
    setPanningChrome(false);
    releaseCapture(event.pointerId);

    if (cancelled) {
      revertDrag(drag);
      return;
    }

    switch (drag.kind) {
      case "pan": {
        if (drag.moved) cb.cameraController().commitCamera();
        return;
      }
      case "marquee": {
        layer?.setMarquee(null);
        const rect = rectFromPoints(drag.startWorld, world);
        if (rect.width < 3 && rect.height < 3) {
          if (!drag.additive) cb.select(selectFrames([], false));
          return;
        }
        const ids = framesIntersecting(cb.frames(), rect);
        cb.select(selectFrames(ids, drag.additive, cb.getSelection()));
        return;
      }
      case "draw": {
        layer?.setMarquee(null);
        layer?.setChip(null);
        const rect = rectFromPoints(drag.startWorld, world);
        if (rect.width < 4 || rect.height < 4) return;
        if (drag.tool === "frame") cb.onFrameCreate(rect);
        else cb.onLayerCreate("rect", rect);
        cb.setTool("select");
        return;
      }
      case "frame-move": {
        layer?.setGuides([]);
        layer?.setChip(null);
        if (!drag.moved || drag.positions.length === 0) return;
        cb.onFrameLayout(
          drag.positions.map((position) => ({
            frameId: position.frameId,
            x: position.x,
            y: position.y,
          })),
          drag.selectionAfter,
          drag.positions.length > 1 ? "Move frames" : "Move frame",
        );
        return;
      }
      case "frame-resize": {
        layer?.setChip(null);
        if (!drag.moved) return;
        cb.onFrameLayout(
          [
            {
              frameId: drag.frameId,
              x: drag.rect.x,
              y: drag.rect.y,
              width: drag.rect.width,
              height: drag.rect.height,
            },
          ],
          drag.selectionAfter,
          "Resize frame",
        );
        return;
      }
      case "layer-move": {
        layer?.setGhost(null);
        layer?.setDropIndicator(null);
        if (!drag.moved || !drag.drop) return;
        cb.onLayerMove(drag.frameId, drag.layerId, drag.drop.targetId, drag.drop.zone);
        return;
      }
      case "layer-resize": {
        layer?.setGhost(null);
        layer?.setChip(null);
        if (!drag.moved) return;
        cb.onLayerResize(
          drag.frameId,
          drag.layerId,
          Math.round(drag.rect.width),
          Math.round(drag.rect.height),
        );
        return;
      }
      case "layer-rotate": {
        layer?.setChip(null);
        if (!drag.moved) return;
        cb.onLayerRotate(drag.frameId, drag.layerId, drag.rotation);
        return;
      }
      case "spacing": {
        layer?.setChip(null);
        if (!drag.moved) {
          const renderer = cb.rendererFor(drag.frameId);
          const el = renderer?.elementForLayer(drag.layerId) as HTMLElement | null;
          if (el) {
            if (drag.startStyle === null) el.removeAttribute("style");
            else el.setAttribute("style", drag.startStyle);
          }
          return;
        }
        cb.onLayerSpacing?.(
          drag.frameId,
          drag.layerId,
          drag.property,
          drag.value,
        );
        return;
      }
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    finishDrag(event, false);
  };

  const onPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    finishDrag(event, true);
  };

  const onDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const target = event.target as Element | null;
    if (target?.closest?.("[data-canvas-handle], [data-canvas-spacing]")) return;
    const cb = callbacksRef.current;
    if (cb.getTool() !== "select") return;
    const camera = cb.camera();
    const screen = toViewportPoint(viewport, event.clientX, event.clientY);
    lastPointerRef.current = screen;
    const world = screenToWorld(camera, screen);
    const frame = hitFrameAt(cb.frames(), world);
    if (!frame) {
      if (cb.frames().length > 0) {
        event.preventDefault();
        cb.cameraController().fit(cb.frames());
      }
      return;
    }
    if (frame.locked) return;
    const renderer = cb.rendererFor(frame.id);
    const hit = hitLayer(renderer, frame.layers, event.clientX, event.clientY);
    if (!hit || !renderer) return;
    const textLayerId = findEditableTextLayer(frame.layers, hit.layerId);
    if (!textLayerId) return;
    const element = renderer.elementForLayer(textLayerId);
    if (!element) return;
    event.preventDefault();
    cb.onStartTextEdit(frame.id, textLayerId, element);
  };

  // EXTERNAL(Browser DOM / React): Modern browsers and React attach `wheel` listeners as
  // passive by default, causing `event.preventDefault()` to be ignored unless registered
  // natively via `addEventListener` with `{ passive: false }`.
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const onWheel = (event: WheelEvent) => {
      const cb = callbacksRef.current;
      const controller = cb.cameraController();
      event.preventDefault();
      if (dragRef.current) return;
      const rect = viewport.getBoundingClientRect();
      const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      lastPointerRef.current = point;
      const normalized = normalizeWheelDelta(event);
      if (event.ctrlKey || event.metaKey) {
        const discrete = isDiscreteWheelZoom(event);
        const factor = wheelZoomFactor(normalized.y, discrete);
        if (discrete) {
          controller.smoothZoomAtScreen(point, factor);
        } else {
          controller.zoomAtScreen(point, controller.cameraRef.current.zoom * factor);
          controller.scheduleCommit();
        }
      } else {
        controller.panBy(-normalized.x, -normalized.y);
        controller.scheduleCommit();
      }
    };
    viewport.addEventListener("wheel", onWheel, { passive: false });
    let releaseMagnify: (() => void) | null = null;
    const releaseClaim = () => {
      releaseMagnify?.();
      releaseMagnify = null;
    };
    const claim = () => {
      if (releaseMagnify || document.hidden) return;
      if (viewport.getClientRects().length === 0) return;
      releaseMagnify = claimTrackpadMagnify((delta) => {
        if (dragRef.current) return;
        const rect = viewport.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const controller = callbacksRef.current.cameraController();
        const last = lastPointerRef.current;
        const point =
          last &&
          last.x >= 0 &&
          last.x <= rect.width &&
          last.y >= 0 &&
          last.y <= rect.height
            ? last
            : { x: rect.width / 2, y: rect.height / 2 };
        controller.zoomAtScreen(
          point,
          controller.cameraRef.current.zoom * Math.exp(delta),
        );
        controller.scheduleCommit();
      });
    };
    const onPointerEnter = () => claim();
    const onPointerLeave = () => releaseClaim();
    const onVisibilityChange = () => {
      if (document.hidden) releaseClaim();
      else if (viewport.matches(":hover")) claim();
    };
    const intersection =
      typeof IntersectionObserver === "function"
        ? new IntersectionObserver((entries) => {
            const visible = entries.some((entry) => entry.isIntersecting);
            if (!visible) releaseClaim();
            else if (viewport.matches(":hover")) claim();
          })
        : null;
    viewport.addEventListener("pointerenter", onPointerEnter);
    viewport.addEventListener("pointerleave", onPointerLeave);
    document.addEventListener("visibilitychange", onVisibilityChange);
    intersection?.observe(viewport);
    if (viewport.matches(":hover")) claim();
    return () => {
      viewport.removeEventListener("wheel", onWheel);
      viewport.removeEventListener("pointerenter", onPointerEnter);
      viewport.removeEventListener("pointerleave", onPointerLeave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      intersection?.disconnect();
      releaseClaim();
    };
  }, [viewportRef]);

  const onPointerLeave = () => {
    lastPointerRef.current = null;
    if (!dragRef.current) reportHover(null);
  };

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onPointerLeave,
    onDoubleClick,
  };
}
