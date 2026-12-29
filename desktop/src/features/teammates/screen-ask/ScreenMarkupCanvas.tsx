import {useDictation} from "../../sessions/ui/useDictation";
import { useEffect, useRef, useState } from "react";
import "../styles/teammates.css";
import { CornerDownRight, Pencil, RotateCcw, X } from "../../../shared/ui/icons";

export type ScreenCropRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type ScreenMark =
  | { readonly kind: "pen"; readonly points: ReadonlyArray<{ x: number; y: number }>; readonly color: string }
  | { readonly kind: "redact"; readonly rect: ScreenCropRect };

export function normalizeCropRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): ScreenCropRect {
  const x = Math.min(x1, x2);
  const y = Math.min(y1, y2);
  return {
    x,
    y,
    width: Math.abs(x2 - x1),
    height: Math.abs(y2 - y1),
  };
}

export function ScreenMarkupCanvas({
  teammates,
  defaultTeammateId,
  backgroundSrc,
  onSubmit,
  onCancel,
}: {
  readonly teammates: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly defaultTeammateId?: string;
  readonly backgroundSrc?: string | null;
  readonly onSubmit: (payload: {
    readonly teammateId: string;
    readonly prompt: string;
    readonly crop: ScreenCropRect | null;
    readonly marks: readonly ScreenMark[];
  }) => void;
  readonly onCancel: () => void;
}) {
  const [tool, setTool] = useState<"crop" | "pen" | "redact">("crop");
  const [crop, setCrop] = useState<ScreenCropRect | null>(null);
  const [marks, setMarks] = useState<ScreenMark[]>([]);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [teammateId, setTeammateId] = useState(
    defaultTeammateId ?? teammates[0]?.id ?? "",
  );
  const [prompt, setPrompt] = useState("");
  const voice=useDictation(text=>setPrompt(old=>[old,text].filter(Boolean).join(" ")));
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!teammateId && teammates[0]?.id) {
      setTeammateId(teammates[0].id);
    }
  }, [teammateId, teammates]);

  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        setMarks((prev) => prev.slice(0, -1));
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [onCancel]);

  return (
    <div
      className="tm relative flex h-full w-full flex-col justify-end bg-black/45 p-6 select-none"
      role="dialog"
      aria-label="Ask about the screen"
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest("[data-screen-ask-bar]")) return;
        dragStartRef.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerUp={(e) => {
        const dragStart = dragStartRef.current;
        if (!dragStart) return;
        dragStartRef.current = null;
        const rect = normalizeCropRect(dragStart.x, dragStart.y, e.clientX, e.clientY);
        if (rect.width >= 8 && rect.height >= 8) {
          if (tool === "crop") setCrop(rect);
          else if (tool === "redact") setMarks((prev) => [...prev, { kind: "redact", rect }]);
          else
            setMarks((prev) => [
              ...prev,
              {
                kind: "pen",
                points: [dragStart, { x: e.clientX, y: e.clientY }],
                color: "#ef4444",
              },
            ]);
        }
      }}
    >
      {backgroundSrc ? (
        <img
          src={backgroundSrc}
          alt=""
          aria-hidden
          className="pointer-events-none fixed inset-0 h-full w-full object-cover opacity-90"
        />
      ) : null}

      <svg
        className="pointer-events-none fixed inset-0 h-full w-full"
        aria-hidden
      >
        {marks.map((mark, idx) =>
          mark.kind === "redact" ? (
            <rect
              key={`r-${idx}`}
              x={mark.rect.x}
              y={mark.rect.y}
              width={mark.rect.width}
              height={mark.rect.height}
              rx={4}
              fill="#0b0b0d"
              opacity={0.96}
            />
          ) : (
            <polyline
              key={`p-${idx}`}
              fill="none"
              stroke={mark.color}
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              points={mark.points.map((pt) => `${pt.x},${pt.y}`).join(" ")}
            />
          ),
        )}
      </svg>

      {crop ? (
        <div
          data-screen-crop
          className="pointer-events-none fixed rounded-lg border-2 border-[var(--tm-accent)] bg-white/5"
          style={{
            left: crop.x,
            top: crop.y,
            width: crop.width,
            height: crop.height,
          }}
        />
      ) : null}

      <div
        data-screen-ask-bar
        className="relative z-10 mx-auto flex w-full max-w-2xl flex-wrap items-center gap-2 rounded-2xl border border-white/15 bg-[#121318]/95 p-3 text-white shadow-2xl backdrop-blur-xl"
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={`tm-btn tm-btn--sm ${tool === "crop" ? "tm-btn--primary" : ""}`}
            onClick={() => setTool("crop")}
          >
            Select area
          </button>
          <button
            type="button"
            className={`tm-btn tm-btn--sm ${tool === "pen" ? "tm-btn--primary" : ""}`}
            onClick={() => setTool("pen")}
          >
            <Pencil className="size-3" />
            Draw
          </button>
          <button
            type="button"
            className={`tm-btn tm-btn--sm ${tool === "redact" ? "tm-btn--primary" : ""}`}
            onClick={() => setTool("redact")}
          >
            Redact
          </button>
          {marks.length > 0 ? (
            <button
              type="button"
              className="tm-icon-btn size-7"
              title="Undo mark"
              aria-label="Undo mark"
              onClick={() => setMarks((prev) => prev.slice(0, -1))}
            >
              <RotateCcw className="size-3.5" />
            </button>
          ) : null}
        </div>

        <select
          aria-label="Target teammate"
          className="tm-select"
          value={teammateId}
          onChange={(e) => setTeammateId(e.target.value)}
        >
          {teammates.length === 0 ? (
            <option value="">No teammates</option>
          ) : (
            teammates.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))
          )}
        </select>

        {voice.capability.supported && <button type="button" className="tm-btn" aria-pressed={voice.status==="listening"} onClick={voice.toggle}>{voice.status==="listening"?"Stop":"Dictate"}</button>}
        {voice.error && <span role="alert">{voice.error}</span>}
        <input
          ref={inputRef}
          type="text"
          className="tm-input flex-1 text-[12.5px]"
          placeholder="Ask about this screen selection…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && prompt.trim() && teammateId) {
              onSubmit({ teammateId, prompt: prompt.trim(), crop, marks });
            }
          }}
        />

        <button
          type="button"
          className="tm-btn tm-btn--sm tm-btn--primary"
          disabled={!prompt.trim() || !teammateId}
          onClick={() => onSubmit({ teammateId, prompt: prompt.trim(), crop, marks })}
        >
          <CornerDownRight className="size-3" />
          Ask
        </button>

        <button
          type="button"
          className="tm-icon-btn size-7"
          aria-label="Close Screen Ask"
          onClick={onCancel}
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
