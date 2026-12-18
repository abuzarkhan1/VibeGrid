// What an agent's work looks like on the canvas: a pulsing outline around the
// frame, a strip of "rain" dots in labels, rows and cards, and per-layer
// reveal flashes for reads, writes, edits and deletes. Reveals are drawn
// outside React from the activity store, so an agent's edits never re-render
// the canvas; reduced motion turns them off.

import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import {
  canvasActivityKey,
  FRAME_ACTIVITY_KEY,
  getCanvasActivitySnapshot,
  subscribeCanvasActivityStore,
  useActiveAgentFrames,
  type CanvasAgentActivityKind,
} from "../../model/canvasActivity";

import { parseInlineStyle } from "../../model/canvasGestures";
import type { CanvasRenderer } from "./canvasRenderer";
import type { DesignFrame } from "../../model/types";

/** The outline and the rain fade in and out over this long. */
export const AGENT_FADE_MS = 400;
/** How long each reveal flash lasts (read 1.5 s, write as read, edit 1.0 s, delete 0.8 s). */
export const REVEAL_DURATIONS: Readonly<Record<CanvasAgentActivityKind, number>> = {
  read: 1500,
  write: 1500,
  edit: 1000,
  delete: 800,
};
/** The rain strip: two rows of at most 32 columns. */
const RAIN_COLUMNS = 32;
const RAIN_ROWS = 2;

const reducedMotion = () =>
  typeof matchMedia === "function" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Keeps something mounted while it fades out: `mounted` stays true for `ms`
 * after `active` turns false, and `visible` drives the opacity.
 */
export function useFadePresence(active: boolean, ms = AGENT_FADE_MS) {
  const [mounted, setMounted] = useState(active);
  const [visible, setVisible] = useState(active);
  // Adjusted while rendering: `mounted` remembers it was shown, `visible` drops at once.
  if (active && !mounted) setMounted(true);
  if (!active && visible) setVisible(false);
  useEffect(() => {
    if (active) {
      // One frame at opacity 0 first, so the fade in runs.
      const id = requestAnimationFrame(() => setVisible(true));
      return () => cancelAnimationFrame(id);
    }
    const timer = setTimeout(() => setMounted(false), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return { mounted: mounted || active, visible: visible && active };
}

const fadeStyle = (visible: boolean): CSSProperties => ({
  opacity: visible ? 1 : 0,
});
/** The 400 ms fade; reduced motion shows and hides at once. */
const FADE_CLASS_NAME =
  "transition-opacity duration-[400ms] ease-out motion-reduce:transition-none";

const AGENT_COLOR = "var(--canvas-agent, var(--color-usage-accent, #f2612d))";

function AgentOutline({
  frame,
  active,
  radius,
}: {
  frame: DesignFrame;
  active: boolean;
  radius: string;
}) {
  const { mounted, visible } = useFadePresence(active);
  if (!mounted) return null;
  return (
    <div
      data-canvas-box={`frame:${frame.id}`}
      data-canvas-agent-outline={frame.id}
      className={`pointer-events-none absolute ${FADE_CLASS_NAME}`}
      style={{
        left: frame.x,
        top: frame.y,
        width: frame.width,
        height: frame.height,
        ...fadeStyle(visible),
      }}
    >
      <div
        className="absolute -inset-px animate-[canvas-agent-pulse_1.6s_ease-in-out_infinite] border-[1.5px] motion-reduce:animate-none"
        style={{
          borderColor: AGENT_COLOR,
          borderRadius: radius,
        }}
      />
    </div>
  );
}

/** Pulsing outlines on the frames an agent is working on, fading in and out. */
export const CanvasAgentOutlines = memo(function CanvasAgentOutlines({
  workId,
  pageId,
  frames,
}: {
  workId: string;
  pageId: string;
  frames: readonly DesignFrame[];
}) {
  const agentFrames = useActiveAgentFrames(workId, pageId);
  // Frames stay listed while their outline fades out.
  const [listed, setListed] = useState<ReadonlySet<string>>(agentFrames);
  // A new agent frame is listed in the same render it arrives.
  const missing = [...agentFrames].filter((id) => !listed.has(id));
  if (missing.length) setListed(new Set([...listed, ...missing]));
  useEffect(() => {
    const timer = setTimeout(
      () =>
        setListed((current) => {
          const kept = [...current].filter((id) => agentFrames.has(id));
          return kept.length === current.size ? current : new Set(kept);
        }),
      AGENT_FADE_MS,
    );
    return () => clearTimeout(timer);
  }, [agentFrames]);
  if (listed.size === 0) return null;
  return (
    <>
      {[...listed].map((frameId) => {
        const frame = frames.find((item) => item.id === frameId);
        if (!frame) return null;
        const radius = parseInlineStyle(frame.style)["border-radius"] ?? "0px";
        return (
          <AgentOutline
            key={frameId}
            frame={frame}
            active={agentFrames.has(frameId)}
            radius={radius}
          />
        );
      })}
    </>
  );
});

/**
 * The rain: two rows of up to 32 dots that run leftward from the right edge,
 * cut off on the left where the space ends. `muted` is the grayscale
 * indicator used in page lists and cards.
 */
export function CanvasAgentRain({
  muted = false,
  visible = true,
  className,
}: {
  muted?: boolean;
  visible?: boolean;
  className?: string;
}) {
  const dots = [];
  for (let column = 0; column < RAIN_COLUMNS; column++)
    for (let row = 0; row < RAIN_ROWS; row++)
      dots.push(
        <span
          key={`${column}:${row}`}
          className={`size-[2px] animate-[canvas-agent-rain_1.2s_linear_infinite] rounded-full motion-reduce:animate-none motion-reduce:opacity-60 ${
            muted ? "bg-content-muted" : ""
          }`}
          style={{
            ...(muted ? {} : { background: AGENT_COLOR }),
            // A column's two dots fall a beat apart; columns run leftward from the right edge.
            animationDelay: `${-((column * 7 + row * 5) % 12) / 10}s`,
          }}
        />,
      );
  return (
    <span
      aria-hidden
      data-canvas-agent-rain=""
      className={`flex min-w-0 shrink justify-end overflow-hidden ${FADE_CLASS_NAME} ${className ?? ""}`}
      style={fadeStyle(visible)}
    >
      <span
        className="grid shrink-0 grid-flow-col gap-[2px]"
        style={{
          gridTemplateRows: `repeat(${RAIN_ROWS}, 2px)`,
          direction: "rtl",
        }}
      >
        {dots}
      </span>
    </span>
  );
}

/** What the muted indicator stands for, which picks its spoken label. */
export type CanvasAgentIndicatorScope =
  | "page"
  | "frame"
  | "work"
  | "otherPage";

const INDICATOR_LABELS: Readonly<Record<CanvasAgentIndicatorScope, string>> = {
  page: "Agent working on this page",
  frame: "Agent working on this frame",
  work: "Agent working on this canvas",
  otherPage: "Agent working on another page",
};

/** Grayscale rain shown outside the canvas in place of an icon. */
export function CanvasAgentPageIndicator({
  scope = "page",
  visible = true,
  className,
}: {
  scope?: CanvasAgentIndicatorScope;
  visible?: boolean;
  className?: string;
}) {
  const label = INDICATOR_LABELS[scope];
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-canvas-page-activity={scope}
      className={`flex w-3.5 shrink-0 ${className ?? ""}`}
    >
      <CanvasAgentRain muted visible={visible} className="w-full" />
    </span>
  );
}

/** The indicator where nothing stands while no agent works. */
export function CanvasAgentIndicator({
  active,
  scope,
  className,
}: {
  active: boolean;
  scope: CanvasAgentIndicatorScope;
  className?: string;
}) {
  const { mounted, visible } = useFadePresence(active);
  return mounted ? (
    <CanvasAgentPageIndicator
      scope={scope}
      visible={visible}
      className={className}
    />
  ) : null;
}

/**
 * An icon that hands its place to the indicator while an agent works there,
 * cross-fading over AGENT_FADE_MS (at once with reduced motion).
 */
export function CanvasAgentIconSlot({
  active,
  scope,
  icon,
  className,
}: {
  active: boolean;
  scope: CanvasAgentIndicatorScope;
  icon: ReactNode;
  className?: string;
}) {
  const { mounted, visible } = useFadePresence(active);
  if (!mounted) return <>{icon}</>;
  return (
    <span
      data-canvas-agent-slot=""
      className={`relative flex shrink-0 items-center justify-center ${className ?? ""}`}
    >
      <span
        aria-hidden
        className={`flex ${FADE_CLASS_NAME}`}
        style={fadeStyle(!visible)}
      >
        {icon}
      </span>
      <span className="absolute inset-0 flex items-center justify-center">
        <CanvasAgentPageIndicator scope={scope} visible={visible} />
      </span>
    </span>
  );
}

/* ---------------------------------------------------------------- reveals */

const REVEAL_TINT: Readonly<Record<CanvasAgentActivityKind, string>> = {
  read: "color-mix(in oklch, var(--canvas-agent, #f2612d) 12%, transparent)",
  write: "color-mix(in oklch, var(--canvas-agent, #f2612d) 22%, transparent)",
  edit: "color-mix(in oklch, var(--canvas-agent, #f2612d) 22%, transparent)",
  delete: "color-mix(in oklch, var(--color-state-danger, #ef4444) 22%, transparent)",
};

type WorldBox = { x: number; y: number; width: number; height: number };

const clip = (rect: WorldBox, outer: WorldBox): WorldBox | null => {
  const x = Math.max(rect.x, outer.x);
  const y = Math.max(rect.y, outer.y);
  const right = Math.min(rect.x + rect.width, outer.x + outer.width);
  const bottom = Math.min(rect.y + rect.height, outer.y + outer.height);
  return right > x && bottom > y
    ? { x, y, width: right - x, height: bottom - y }
    : null;
};

/**
 * Per-layer reveal flashes from the activity store: each new entry flashes an
 * overlay over its layer (or frame), clipped to the frame; a written layer
 * stays hidden until halfway through. Drawn into `container` outside React.
 */
export function CanvasAgentReveals({
  workId,
  pageId,
  frames,
  container,
  renderersRef,
  frameElsRef,
}: {
  workId: string;
  pageId: string;
  frames: readonly DesignFrame[];
  container: RefObject<HTMLElement | null>;
  renderersRef: RefObject<Map<string, CanvasRenderer>>;
  frameElsRef: RefObject<Map<string, HTMLDivElement>>;
}) {
  const latest = useRef({ frames, renderersRef, frameElsRef });
  useLayoutEffect(() => {
    latest.current = { frames, renderersRef, frameElsRef };
  });
  useEffect(() => {
    const seen = new Map<string, number>();
    const flash = (
      frameId: string,
      layerId: string,
      kind: CanvasAgentActivityKind,
    ) => {
      const host = container.current;
      const frame = latest.current.frames.find((item) => item.id === frameId);
      if (!host || !frame) return;
      const frameBox: WorldBox = {
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
      };
      let rect: WorldBox | null = null;
      if (layerId === FRAME_ACTIVITY_KEY) rect = frameBox;
      else if (kind !== "delete") {
        const renderer = latest.current.renderersRef.current?.get(frameId);
        const frameEl = latest.current.frameElsRef.current?.get(frameId);
        const element = renderer?.elementForLayer(layerId);
        if (renderer && frameEl && element) {
          const frameRect = frameEl.getBoundingClientRect();
          const elementRect = element.getBoundingClientRect();
          const scale = frameRect.width > 0 ? frameRect.width / frame.width : 1;
          if (elementRect.width > 0 && elementRect.height > 0) {
            rect = {
              x: frame.x + (elementRect.left - frameRect.left) / scale,
              y: frame.y + (elementRect.top - frameRect.top) / scale,
              width: elementRect.width / scale,
              height: elementRect.height / scale,
            };
          }
          if (kind === "write") {
            element.animate(
              [{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }],
              { duration: REVEAL_DURATIONS.write, easing: "ease-out" },
            );
          }
        }
      }
      // A deleted layer is no longer in the DOM: flash its frame instead.
      if (!rect) rect = kind === "delete" ? frameBox : null;
      const shown = rect ? clip(rect, frameBox) : null;
      if (!shown) return;
      const overlay = host.ownerDocument.createElement("div");
      overlay.dataset.canvasReveal = kind;
      overlay.className = "pointer-events-none absolute";
      Object.assign(overlay.style, {
        left: `${shown.x}px`,
        top: `${shown.y}px`,
        width: `${shown.width}px`,
        height: `${shown.height}px`,
        background: REVEAL_TINT[kind],
      });
      host.append(overlay);
      const animation = overlay.animate(
        [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 0 }],
        { duration: REVEAL_DURATIONS[kind], easing: "ease-out" },
      );
      animation.addEventListener("finish", () => overlay.remove());
      animation.addEventListener("cancel", () => overlay.remove());
    };
    const run = () => {
      if (reducedMotion()) return;
      const key = canvasActivityKey(workId, pageId);
      const framesActivity =
        getCanvasActivitySnapshot().layers[key] ?? {};
      for (const [frameId, layers] of Object.entries(framesActivity))
        for (const [layerId, entry] of Object.entries(layers)) {
          const entryKey = `${frameId}/${layerId}`;
          if ((seen.get(entryKey) ?? 0) >= entry.at) continue;
          seen.set(entryKey, entry.at);
          // Only what arrives while the canvas is open flashes.
          if (Date.now() - entry.at > 1000) continue;
          // After the frame has rendered the change the event follows.
          requestAnimationFrame(() => flash(frameId, layerId, entry.kind));
        }
    };
    // What was already there when the canvas opened does not flash.
    const key = canvasActivityKey(workId, pageId);
    for (const [frameId, layers] of Object.entries(
      getCanvasActivitySnapshot().layers[key] ?? {},
    ))
      for (const [layerId, entry] of Object.entries(layers))
        seen.set(`${frameId}/${layerId}`, entry.at);
    return subscribeCanvasActivityStore(run);
  }, [container, pageId, workId]);
  return null;
}
