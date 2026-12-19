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

export const AGENT_FADE_MS = 400;
export const REVEAL_DURATIONS: Readonly<Record<CanvasAgentActivityKind, number>> = {
  read: 1500,
  write: 1500,
  edit: 1000,
  delete: 800,
};
const RAIN_COLUMNS = 32;
const RAIN_ROWS = 2;

const reducedMotion = () =>
  typeof matchMedia === "function" &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useFadePresence(active: boolean, ms = AGENT_FADE_MS) {
  const [mounted, setMounted] = useState(active);
  const [visible, setVisible] = useState(active);
  if (active && !mounted) setMounted(true);
  if (!active && visible) setVisible(false);
  useEffect(() => {
    if (active) {
      // EXTERNAL(CSS / DOM): Browsers do not trigger a CSS opacity transition if an element
      // mounts directly at the target opacity; waiting one animation frame after mounting at
      // opacity 0 commits the initial state so the fade-in animates.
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
  const [listed, setListed] = useState<ReadonlySet<string>>(agentFrames);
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
          if (Date.now() - entry.at > 1000) continue;
          requestAnimationFrame(() => flash(frameId, layerId, entry.kind));
        }
    };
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
