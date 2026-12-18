// One frame rendered inside the Design Canvas editor world. The wrapper div is
// positioned in world coordinates and is also the element gestures move and
// resize directly (imperatively) while dragging.

import { memo, useEffect, useLayoutEffect, useRef } from "react";
import { canvasAssetUrl } from "../../model/canvasApi";
import type { DesignFrame } from "../../model/types";
import { createCanvasRenderer, type CanvasRenderer } from "./canvasRenderer";

export interface CanvasFrameViewProps {
  frame: DesignFrame;
  workId: string;
  selected: boolean;
  registerRenderer(frameId: string, renderer: CanvasRenderer | null): void;
  registerElement(frameId: string, element: HTMLDivElement | null): void;
  onRendered(frameId: string): void;
}

export const CanvasFrameView = memo(function CanvasFrameView({
  frame,
  workId,
  selected,
  registerRenderer,
  registerElement,
  onRendered,
}: CanvasFrameViewProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<CanvasRenderer | null>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;

  useLayoutEffect(() => {
    registerElement(frame.id, wrapRef.current);
    return () => registerElement(frame.id, null);
  }, [frame.id, registerElement]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const renderer = createCanvasRenderer(host, {
      resolveAsset: (assetId) => canvasAssetUrl(assetId),
    });
    rendererRef.current = renderer;
    renderer.render(frameRef.current);
    registerRenderer(frame.id, renderer);
    onRenderedRef.current(frame.id);
    return () => {
      registerRenderer(frame.id, null);
      renderer.dispose();
      if (rendererRef.current === renderer) rendererRef.current = null;
    };
  }, [frame.id, workId, registerRenderer]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.render(frame);
    onRenderedRef.current(frame.id);
  }, [frame, onRendered]);

  return (
    <div
      ref={wrapRef}
      data-canvas-frame-view={frame.id}
      data-canvas-frame-selected={selected ? "" : undefined}
      aria-hidden
      className="absolute left-0 top-0"
      style={{
        width: frame.width,
        height: frame.height,
        transform: `translate(${frame.x}px, ${frame.y}px)`,
        display: frame.hidden ? "none" : "block",
        boxShadow: selected ? "0 0 0 2px var(--color-accent, #6366f1)" : undefined,
      }}
    >
      <div
        ref={hostRef}
        data-canvas-frame-shadow={frame.id}
        style={{ width: frame.width, height: frame.height }}
      />
    </div>
  );
});
