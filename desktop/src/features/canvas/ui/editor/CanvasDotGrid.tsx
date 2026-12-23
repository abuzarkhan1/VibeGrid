import { useLayoutEffect, useId, useRef, type RefObject } from "react";
import { dotGridMetrics, type CanvasCamera } from "../../model/canvasCamera";
import type { CameraFrameListener } from "./useCanvasCamera";

interface CanvasDotGridProps {
  visible: boolean;
  editorRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  subscribeFrame(listener: CameraFrameListener): () => void;
  initialCamera: CanvasCamera;
  layoutKey?: string;
}

function DotTile({ radius, color, opacity }: { radius: number; color: string; opacity: number }) {
  return (
    <g transform="translate(3 3)" fill={color} opacity={opacity}>
      <circle r={radius} />
      <g style={{ opacity: "var(--grid-subdivision, 0)" }}>
        <circle r={radius} style={{ transform: "translateX(var(--grid-half))" }} />
        <circle r={radius} style={{ transform: "translateY(var(--grid-half))" }} />
        <circle r={radius} style={{ transform: "translate(var(--grid-half), var(--grid-half))" }} />
      </g>
    </g>
  );
}

function sizeTile(pattern: SVGPatternElement, step: number, opacity: number) {
  pattern.setAttribute("width", String(step));
  pattern.setAttribute("height", String(step));
  pattern.style.setProperty("--grid-half", `${step / 2}px`);
  pattern.style.setProperty("--grid-subdivision", opacity.toFixed(3));
}

export function CanvasDotGrid({
  visible,
  editorRef,
  viewportRef,
  subscribeFrame,
  initialCamera,
  layoutKey = "",
}: CanvasDotGridProps) {
  const uid = useId().replace(/:/g, "");
  const minorPatternId = `canvas-dot-minor-${uid}`;
  const majorPatternId = `canvas-dot-major-${uid}`;
  const minorPatternRef = useRef<SVGPatternElement>(null);
  const majorPatternRef = useRef<SVGPatternElement>(null);
  const lastCameraRef = useRef<CanvasCamera>(initialCamera);

  useLayoutEffect(() => {
    if (!visible) return;
    let originX = 0;
    let originY = 0;
    const measure = () => {
      const editor = editorRef.current;
      const viewport = viewportRef.current;
      if (editor && viewport) {
        const editorRect = editor.getBoundingClientRect();
        const viewportRect = viewport.getBoundingClientRect();
        originX = viewportRect.left - editorRect.left;
        originY = viewportRect.top - editorRect.top;
      }
    };
    measure();
    let previousZoom = 0;
    const sync = (camera: CanvasCamera) => {
      lastCameraRef.current = camera;
      const minorPattern = minorPatternRef.current;
      const majorPattern = majorPatternRef.current;
      if (!minorPattern || !majorPattern) return;
      const metrics = dotGridMetrics(camera, { x: originX - 3, y: originY - 3 });
      minorPattern.setAttribute("x", String(metrics.minorOffsetX));
      minorPattern.setAttribute("y", String(metrics.minorOffsetY));
      majorPattern.setAttribute("x", String(metrics.majorOffsetX));
      majorPattern.setAttribute("y", String(metrics.majorOffsetY));
      if (previousZoom === camera.zoom) return;
      previousZoom = camera.zoom;
      sizeTile(minorPattern, metrics.minorStep, metrics.subdivisionOpacity);
      sizeTile(majorPattern, metrics.majorStep, metrics.subdivisionOpacity);
    };

    const unsubscribe = subscribeFrame(sync);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === "function") {
      observer = new ResizeObserver(() => {
        measure();
        sync(lastCameraRef.current);
      });
      if (editorRef.current) observer.observe(editorRef.current);
      if (viewportRef.current) observer.observe(viewportRef.current);
    }
    return () => {
      unsubscribe();
      observer?.disconnect();
    };
  }, [visible, editorRef, viewportRef, subscribeFrame, layoutKey]);

  if (!visible) return null;

  return (
    <svg
      data-canvas-dot-grid
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 size-full overflow-hidden"
    >
      <defs>
        <pattern
          ref={minorPatternRef}
          id={minorPatternId}
          width="24"
          height="24"
          patternUnits="userSpaceOnUse"
        >
          <DotTile radius={1.05} color="var(--canvas-dot-color)" opacity={0.7} />
        </pattern>
        <pattern
          ref={majorPatternRef}
          id={majorPatternId}
          width="96"
          height="96"
          patternUnits="userSpaceOnUse"
        >
          <DotTile radius={1.55} color="var(--canvas-dot-major-color)" opacity={0.87} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill={`url(#${minorPatternId})`} />
      <rect width="100%" height="100%" fill={`url(#${majorPatternId})`} />
    </svg>
  );
}
