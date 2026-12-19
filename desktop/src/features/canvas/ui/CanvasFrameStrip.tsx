import { useMemo } from "react";
import type { DesignFrame } from "../model/types";
import { CanvasFramePreview } from "./CanvasFramePreview";

export const CANVAS_SURFACE_CLASS_NAME = "bg-[var(--canvas-backdrop)]";

const THUMB_HEIGHT = 112;
const FRAME_GAP = 18;
const INNER_WIDTH = 268;
const MAX_FRAMES = 4;
const MORE_TILE_WIDTH = 36;
const MAX_FITTED_ASPECT = 2.2;

export function canvasFrameStripScale(
  frames: readonly Pick<DesignFrame, "width" | "height">[],
  reserved = 0,
): number {
  if (frames.length === 0) return 1;
  const totalWidth = frames.reduce((sum, frame) => sum + frame.width, 0);
  const tallest = Math.max(
    ...frames.map((frame) => Math.min(frame.height, frame.width * MAX_FITTED_ASPECT)),
  );
  return Math.min(
    THUMB_HEIGHT / tallest,
    (INNER_WIDTH - reserved - FRAME_GAP * (frames.length - 1)) / totalWidth,
  );
}

export function CanvasFrameStrip({
  frames,
  workId,
  onOpenFrame,
  frameLabel,
  className,
}: {
  frames: readonly DesignFrame[];
  workId?: string;
  onOpenFrame?: (frame: DesignFrame) => void;
  frameLabel?: (frame: DesignFrame) => string;
  className?: string;
}) {
  const more = frames.length > MAX_FRAMES ? frames.length - (MAX_FRAMES - 1) : 0;
  const shown = frames.slice(0, more ? MAX_FRAMES - 1 : MAX_FRAMES);
  const scale = canvasFrameStripScale(shown, more ? MORE_TILE_WIDTH + FRAME_GAP : 0);
  const firstMore = frames[shown.length];
  return (
    <div
      data-canvas-frame-strip
      className={`flex h-32 shrink-0 items-start justify-center gap-[18px] overflow-hidden px-4 pt-3 ${CANVAS_SURFACE_CLASS_NAME} ${className ?? ""}`}
    >
      {shown.length === 0 ? (
        <span
          data-canvas-strip-empty
          className="m-auto text-[11px] text-content-muted"
          aria-hidden
        >
          No frames
        </span>
      ) : (
        shown.map((frame) => (
          <StripFrame
            key={frame.id}
            frame={frame}
            scale={scale}
            workId={workId}
            {...(onOpenFrame
              ? {
                  onOpen: () => onOpenFrame(frame),
                  label: frameLabel?.(frame) ?? frame.title,
                }
              : {})}
          />
        ))
      )}
      {more > 0 && firstMore ? (
        <MoreFramesTile
          count={more}
          height={Math.min(
            THUMB_HEIGHT,
            Math.max(...shown.map((frame) => frame.height * scale)),
          )}
          {...(onOpenFrame ? { onOpen: () => onOpenFrame(firstMore) } : {})}
        />
      ) : null}
    </div>
  );
}

function MoreFramesTile({
  count,
  height,
  onOpen,
}: {
  count: number;
  height: number;
  onOpen?: () => void;
}) {
  const label = count === 1 ? `${count} more frame` : `${count} more frames`;
  const content = (
    <>
      <span className="invisible text-[10px] leading-tight" aria-hidden>
        {"\u00a0"}
      </span>
      <span
        className="flex shrink-0 items-center justify-center rounded-sm text-[11px] tabular-nums text-content-muted ring-1 ring-content/10 group-hover/frame:font-semibold group-hover/frame:text-content group-hover/frame:ring-[1.5px] group-hover/frame:ring-content/25 group-focus-visible/frame:ring-[1.5px] group-focus-visible/frame:ring-content/25"
        style={{ width: MORE_TILE_WIDTH, height }}
      >
        +{count}
      </span>
    </>
  );
  const shell = "group/frame flex shrink-0 flex-col gap-1 text-start";
  return onOpen ? (
    <button
      type="button"
      data-canvas-strip-more={count}
      className={`${shell} cursor-pointer outline-none`}
      aria-label={label}
      onClick={onOpen}
    >
      {content}
    </button>
  ) : (
    <div data-canvas-strip-more={count} role="img" aria-label={label} className={shell}>
      {content}
    </div>
  );
}

function StripFrame({
  frame,
  scale,
  workId,
  onOpen,
  label,
}: {
  frame: DesignFrame;
  scale: number;
  workId?: string;
  onOpen?: () => void;
  label?: string;
}) {
  const preview = useMemo(() => ({ ...frame, style: frame.style ?? "" }), [frame]);
  const width = frame.width * scale;
  const content = (
    <>
      <span className="grid max-w-32 text-[10px] leading-tight">
        <span className="invisible col-start-1 row-start-1 truncate font-semibold" aria-hidden>
          {frame.title}
        </span>
        <span className="col-start-1 row-start-1 truncate text-content-muted group-hover/frame:font-semibold group-hover/frame:text-content group-focus-visible/frame:font-semibold group-focus-visible/frame:text-content">
          {frame.title}
        </span>
      </span>
      <span
        className="block shrink-0 overflow-hidden rounded-sm ring-1 ring-content/10 group-hover/frame:ring-[1.5px] group-hover/frame:ring-content/25 group-focus-visible/frame:ring-[1.5px] group-focus-visible/frame:ring-content/25"
        style={{ width, height: frame.height * scale }}
      >
        <span className="block origin-top-left" style={{ transform: `scale(${scale})` }}>
          <CanvasFramePreview frame={preview} workId={workId} natural />
        </span>
      </span>
    </>
  );
  const shell = "group/frame flex shrink-0 flex-col gap-1 text-start";
  return onOpen ? (
    <button
      type="button"
      className={`${shell} cursor-pointer outline-none`}
      style={{ width }}
      aria-label={label}
      onClick={onOpen}
    >
      {content}
    </button>
  ) : (
    <div className={shell} style={{ width }}>
      {content}
    </div>
  );
}
