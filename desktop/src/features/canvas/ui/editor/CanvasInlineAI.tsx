import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { DesignFrame } from "../../model/types";
import { editInstruction } from "../../model/canvasMentions";
import type { CanvasRenderer } from "./canvasRenderer";
import { Sparkles } from "../../../../shared/ui/icons";

export function CanvasInlineAI({
  frame,
  ids,
  workId,
  pageId,
  renderers,
  viewport,
  ask,
  focus,
  focusHandled,
  changeSelection,
}: {
  frame: DesignFrame;
  ids: string[];
  workId: string;
  pageId: string;
  renderers: RefObject<Map<string, CanvasRenderer>>;
  viewport: RefObject<HTMLDivElement | null>;
  ask: (s: string) => void;
  focus: number;
  focusHandled: (value: number) => void;
  changeSelection: (ids: string[]) => void;
}) {
  const box = useRef<HTMLFormElement>(null),
    field = useRef<HTMLInputElement>(null);
  const [text, type] = useState(""),
    [area, draw] = useState(false),
    [rect, set] = useState<{ x: number; y: number; w: number; h: number }>();
  const start = useRef<{ x: number; y: number } | null>(null);
  const [hidden, hide] = useState(false);
  useLayoutEffect(() => {
    if (focus) {
      hide(false);
      const handle = requestAnimationFrame(() => {
        field.current?.focus();
        focusHandled(0);
      });
      return () => cancelAnimationFrame(handle);
    }
  }, [focus, focusHandled]);
  useLayoutEffect(() => {
    const form = box.current,
      stage = viewport.current;
    if (!form || !stage) return;
    let raf = 0;
    const place = () => {
      const layer = renderers.current?.get(frame.id)?.elementForLayer(ids[0]);
      if (!layer) return;
      const r = layer.getBoundingClientRect(),
        s = stage.getBoundingClientRect();
      form.style.visibility =
        r.bottom < s.top ||
        r.top > s.bottom ||
        r.right < s.left ||
        r.left > s.right
          ? "hidden"
          : "visible";
      const x = Math.min(
        s.width - form.offsetWidth - 8,
        Math.max(8, r.left - s.left + (r.width - form.offsetWidth) / 2),
      );
      const y =
        r.bottom + form.offsetHeight + 78 < s.bottom
          ? r.bottom - s.top + 10
          : Math.max(60, r.top - s.top - form.offsetHeight - 10);
      form.style.transform =
        "translate(" +
        Math.round(Math.max(4, x)) +
        "px," +
        Math.round(Math.min(y, s.height - form.offsetHeight - 8)) +
        "px)";
    };
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(place);
    };
    const observer = new MutationObserver(update);
    const world = stage.querySelector("[data-canvas-world]") || stage;
    observer.observe(world, {
      attributes: true,
      attributeFilter: ["style"],
      subtree: world === stage,
    });
    const size = new ResizeObserver(update);
    size.observe(stage);
    update();
    return () => {
      observer.disconnect();
      size.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [frame, ids, hidden, area, renderers, viewport]);
  if (hidden) return null;
  return (
    <>
      {area && (
        <div
          className="absolute inset-0 z-40 cursor-crosshair touch-none"
          data-canvas-area
          tabIndex={0}
          role="group"
          aria-label="Draw over layers to select"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerMove={(e) => {
            const a = start.current;
            if (!a) return;
            const b = e.currentTarget.getBoundingClientRect();
            set({
              x: Math.min(a.x, e.clientX) - b.left,
              y: Math.min(a.y, e.clientY) - b.top,
              w: Math.abs(e.clientX - a.x),
              h: Math.abs(e.clientY - a.y),
            });
          }}
          onPointerCancel={() => {
            start.current = null;
            draw(false);
            set(undefined);
          }}
          onPointerUp={(e) => {
            const a = start.current;
            start.current = null;
            set(undefined);
            draw(false);
            if (!a) return;
            const renderer = renderers.current?.get(frame.id);
            const found = frame.layers.nodes.filter((n) => {
              if (n.type !== "element") return false;
              const r = renderer
                ?.elementForLayer(n.id)
                ?.getBoundingClientRect();
              if (!r || !r.width || !r.height) return false;
              const cx = r.left + r.width / 2,
                cy = r.top + r.height / 2;
              return (
                cx >= Math.min(a.x, e.clientX) &&
                cx <= Math.max(a.x, e.clientX) &&
                cy >= Math.min(a.y, e.clientY) &&
                cy <= Math.max(a.y, e.clientY) &&
                r.width <= Math.abs(e.clientX - a.x) * 2 &&
                r.height <= Math.abs(e.clientY - a.y) * 2
              );
            });
            if (found.length) changeSelection(found.map((n) => n.id));
            field.current?.focus();
          }}
        >
          {rect && (
            <div
              className="absolute border-2 border-accent bg-accent/10"
              style={{
                left: rect.x,
                top: rect.y,
                width: rect.w,
                height: rect.h,
              }}
            />
          )}
        </div>
      )}
      <form
        ref={box}
        data-canvas-inline-ai
        className="absolute left-0 top-0 z-40 flex items-center gap-1 rounded-xl border border-stroke p-1 shadow-lg backdrop-blur-xl"
        style={{
          background: "var(--canvas-chrome-bg)",
          maxWidth: "calc(100% - 12px)",
        }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          ask(
            [
              text,
              "Design Canvas " + workId + " / page " + pageId,
              editInstruction(frame, ids),
            ].join("\n"),
          );
          type("");
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            if (area) {
              draw(false);
              set(undefined);
            } else {
              hide(true);
              viewport.current?.focus();
            }
          }
        }}
      >
        <button
          type="button"
          aria-pressed={area}
          aria-label="Select a region"
          title="Select a region"
          className="rounded-lg p-2 hover:bg-selection aria-pressed:bg-selection"
          onClick={() => draw(!area)}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
            <rect
              x="1"
              y="1"
              width="14"
              height="14"
              rx="3"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeDasharray="3 2"
            />
          </svg>
        </button>
        <input
          ref={field}
          className="min-w-0 bg-transparent px-1 text-ui-sm"
          placeholder={
            area
              ? "Drag across layers…"
              : ids.length > 1
                ? "Edit " + ids.length + " layers…"
                : "Edit with AI…"
          }
          aria-label="Edit selection with AI"
          value={text}
          onChange={(e) => type(e.target.value)}
        />
        <button
          className="rounded-lg bg-accent p-2 text-accent-foreground disabled:bg-transparent disabled:text-content-muted"
          aria-label="Send selection edit"
          disabled={!text.trim() || area}
        >
          <Sparkles className="size-4" />
        </button>
      </form>
    </>
  );
}
