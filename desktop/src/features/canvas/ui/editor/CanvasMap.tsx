import { useRef, useState } from "react";
import type { DesignFrame } from "../../model/types";
import type { CanvasCamera } from "../../model/canvasCamera";
import type { Wire } from "../../model/canvasStudio";
import type { GestureRect } from "../../model/canvasGestures";

export function CanvasMap({
  frames,
  open,
  sections,
}: {
  frames: DesignFrame[];
  open: (f: DesignFrame) => void;
  sections: Record<string, string>;
}) {
  if (!frames.length) return null;
  const x = Math.min(...frames.map((f) => f.x)),
    y = Math.min(...frames.map((f) => f.y));
  const w = Math.max(...frames.map((f) => f.x + f.width)) - x,
    h = Math.max(...frames.map((f) => f.y + f.height)) - y;
  const scale = Math.min(146 / w, 90 / h);
  return (
    <div
      data-canvas-minimap
      className="absolute right-3 bottom-32 z-10 rounded-xl border border-stroke bg-[var(--canvas-chrome-bg)] p-2 shadow-lg backdrop-blur-md"
    >
      <div className="relative" style={{ width: w * scale, height: h * scale }}>
        {frames.map((f) => (
          <button
            key={f.id}
            aria-label={"Locate " + f.title}
            title={[sections[f.id], f.title].filter(Boolean).join(" / ")}
            className="absolute rounded-sm border border-stroke bg-content/20 hover:bg-[var(--canvas-accent)]"
            style={{
              left: (f.x - x) * scale,
              top: (f.y - y) * scale,
              width: Math.max(4, f.width * scale),
              height: Math.max(4, f.height * scale),
            }}
            onClick={() => open(f)}
          />
        ))}
      </div>
    </div>
  );
}
export function CanvasWires({
  frames,
  links,
  active,
  layer,
  rect,
  camera,
  connect,
}: {
  frames: DesignFrame[];
  links: Wire[];
  active?: string;
  layer?: string;
  rect?: GestureRect;
  camera: CanvasCamera;
  connect?: (l: Wire) => void;
}) {
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const source = frames.find((f) => f.id === active);
  const root = useRef<SVGSVGElement>(null);
  const start = rect ?? source;
  const point = (clientX: number, clientY: number) => {
    const r = root.current!.getBoundingClientRect();
    return {
      x: (clientX - r.x) / camera.zoom,
      y: (clientY - r.y) / camera.zoom,
    };
  };
  const line = (key: string, a: GestureRect, b: { x: number; y: number }) => {
    const x = a.x + a.width,
      y = a.y + a.height / 2;
    const bend = Math.max(52, Math.abs(b.x - x) * 0.44);
    return (
      <g key={key}>
        <path
          d={`M${x} ${y} C${x + bend} ${y} ${b.x - bend} ${b.y} ${b.x} ${b.y}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={2 / camera.zoom}
        />
        <circle cx={b.x} cy={b.y} r={4 / camera.zoom} fill="currentColor" />
      </g>
    );
  };
  return (
    <svg
      ref={root}
      data-canvas-wires
      width="1"
      height="1"
      className="pointer-events-none absolute left-0 top-0 overflow-visible text-[var(--canvas-accent)]"
    >
      {links.map((l, i) => {
        const a = frames.find((f) => f.id === l.from),
          b = frames.find((f) => f.id === l.to);
        return a && b
          ? line(
              String(i),
              l.from === active && l.layer === layer && rect ? rect : a,
              { x: b.x, y: b.y + b.height / 2 },
            )
          : null;
      })}
      {drag && start && line("draft", start, drag)}
      {start && source && connect && (
        <circle
          data-canvas-port
          cx={start.x + start.width}
          cy={start.y + start.height / 2}
          r={7 / camera.zoom}
          fill="currentColor"
          stroke="white"
          strokeWidth={2 / camera.zoom}
          className="pointer-events-auto cursor-crosshair"
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDrag(point(e.clientX, e.clientY));
          }}
          onPointerMove={(e) => {
            if (drag) {
              e.stopPropagation();
              setDrag(point(e.clientX, e.clientY));
            }
          }}
          onPointerCancel={() => setDrag(null)}
          onPointerUp={(e) => {
            e.stopPropagation();
            setDrag(null);
            const p = point(e.clientX, e.clientY);
            const dest = frames.find(
              (f) =>
                f.id !== source.id &&
                p.x >= f.x &&
                p.x <= f.x + f.width &&
                p.y >= f.y &&
                p.y <= f.y + f.height,
            );
            const id = layer ?? source.layers.roots[0];
            if (dest && id)
              connect({
                from: source.id,
                layer: id,
                to: dest.id,
                trigger: "Click",
                motion: "Fade",
              });
          }}
        >
          <title>Drag to connect a screen</title>
        </circle>
      )}
    </svg>
  );
}
