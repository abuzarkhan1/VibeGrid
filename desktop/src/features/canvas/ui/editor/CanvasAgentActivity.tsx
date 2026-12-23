import { CanvasRenderStatus, type Drawing } from "./CanvasRenderStatus";
import { prefersReducedMotion } from "../../../../shared/lib/motion";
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
export const REVEAL_DURATIONS: Readonly<
  Record<CanvasAgentActivityKind, number>
> = {
  read: 1500,
  write: 1500,
  edit: 1000,
  delete: 800,
};
const RAIN_COLUMNS = 32;
const RAIN_ROWS = 2;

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

export type CanvasAgentIndicatorScope = "page" | "frame" | "work" | "otherPage";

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
  delete:
    "color-mix(in oklch, var(--color-state-danger, #ef4444) 22%, transparent)",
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
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const latest = useRef({ frames, renderersRef, frameElsRef });
  useLayoutEffect(() => {
    latest.current = { frames, renderersRef, frameElsRef };
  });
  const refresh = useRef<() => void>(() => {});
  useEffect(() => {
    const seen = new Map<string, number>();
    const animations = new Set<Animation>();
    const track = (animation: Animation, node?: HTMLElement) => {
      animations.add(animation);
      const done = () => {
        animations.delete(animation);
        node?.remove();
      };
      animation.onfinish = animation.oncancel = done;
    };
    let cursor: Animation | undefined;
    const key = canvasActivityKey(workId, pageId);
    const run = () => {
      const host = container.current;
      if (!host || typeof host.animate !== "function" || prefersReducedMotion())
        return;
      const activity = getCanvasActivitySnapshot().layers[key] ?? {};
      for (const [frameId, layers] of Object.entries(activity)) {
        const { frames, frameElsRef, renderersRef } = latest.current;
        const frame = frames.find((f) => f.id === frameId);
        const box = frameElsRef.current.get(frameId);
        const renderer = renderersRef.current.get(frameId);
        if (!frame || !box || !renderer || frame.hidden) continue;
        const fresh = Object.entries(layers).filter(
          ([id, e]) =>
            (e.frameRevision === undefined ||
              frame.revision === e.frameRevision) &&
            e.at > (seen.get(frameId + "/" + id) ?? 0) &&
            Date.now() - e.at < 2000,
        );
        if (!fresh.length) continue;
        const bounds = box.getBoundingClientRect();
        if (!bounds.width) continue;
        const scale = bounds.width / frame.width;
        const targets = new Map<Element, CanvasAgentActivityKind>();
        for (const [id, entry] of fresh) {
          const element =
            id === FRAME_ACTIVITY_KEY || entry.kind === "delete"
              ? box
              : renderer.elementForLayer(id);
          // Activity can arrive before the updated layer tree. Retry after render.
          if (!element) continue;
          seen.set(frameId + "/" + id, entry.at);
          targets.set(element, entry.kind);
        }
        // A write often names both a container and its descendants. Only
        // animate the outermost nodes so nested clips never hide each other.
        const regions = [];
        for (const [element, kind] of targets) {
          let parent = element.parentElement;
          while (parent && !targets.has(parent)) parent = parent.parentElement;
          if (parent || (targets.has(box) && element !== box)) continue;
          const r = element.getBoundingClientRect();
          const shown = clip(
            {
              x: frame.x + (r.left - bounds.left) / scale,
              y: frame.y + (r.top - bounds.top) / scale,
              width: r.width / scale,
              height: r.height / scale,
            },
            frame,
          );
          if (shown) regions.push({ element, kind, shown });
          if (regions.length >= 24) break;
        }
        regions.sort((a, b) => a.shown.y - b.shown.y || a.shown.x - b.shown.x);
        const path: Keyframe[] = [];
        const steps = regions.filter(
          (r) => r.kind === "write" || r.kind === "edit",
        ).length;
        const duration = Math.min(1900, 850 + steps * 180);
        let step = 0;
        for (const { element, shown, kind } of regions) {
          const { x, y, width, height } = shown;
          const drawing = kind === "write" || kind === "edit";
          const overlay = document.createElement("div");
          overlay.dataset.canvasReveal = kind;
          overlay.className = "pointer-events-none absolute";
          Object.assign(overlay.style, {
            left: x + "px",
            top: y + "px",
            width: width + "px",
            height: height + "px",
            background: REVEAL_TINT[kind],
          });
          host.append(overlay);
          const timing = {
            duration: drawing ? duration / steps : REVEAL_DURATIONS[kind],
            delay: drawing ? (duration * step) / steps : 0,
            fill: "backwards" as const,
          };
          track(
            overlay.animate(
              [{ opacity: 0 }, { opacity: 0.65, offset: 0.16 }, { opacity: 0 }],
              timing,
            ),
            overlay,
          );
          if (!drawing) continue;
          if (kind === "write") {
            track(
              element.animate(
                [
                  { clipPath: "inset(0 0 100% 0)" },
                  { clipPath: "inset(0 0 0% 0)" },
                ],
                timing,
              ),
            );
          }
          const passes = Math.min(
            6,
            Math.max(1, Math.ceil((height * scale) / 140)),
          );
          for (let i = 0; i <= passes; i++) {
            const dx = x + width * (i % 2 ? 0.86 : 0.14);
            const dy = y + (height * i) / passes;
            path.push({
              transform: `translate3d(${dx}px,${dy}px,0)`,
              offset: (step + i / passes) / steps,
              easing: "ease-in-out",
            });
          }
          step++;
        }
        if (!path.length) continue;
        cursor?.cancel();
        const marker = document.createElement("div");
        marker.dataset.canvasAgentCursor = frameId;
        marker.setAttribute("aria-hidden", "true");
        marker.className = "absolute left-0 top-0 pointer-events-none";
        const tip = document.createElement("div");
        Object.assign(tip.style, {
          width: "19px",
          height: "23px",
          transformOrigin: "top left",
          transform: "scale(calc(1 / var(--canvas-zoom, 1)))",
          background: AGENT_COLOR,
          clipPath: "polygon(0 0, 100% 57%, 54% 62%, 32% 100%)",
        });
        marker.style.filter =
          "drop-shadow(0 0 1px white) drop-shadow(0 2px 3px #0005)";
        marker.append(tip);
        host.append(marker);
        cursor = marker.animate(path, { duration });
        track(cursor, marker);
        const current = { animation: cursor, frameId, duration, steps };
        setDrawing(current);
        const clear = () =>
          setDrawing((previous) => (previous === current ? null : previous));
        cursor.addEventListener("finish", clear, { once: true });
        cursor.addEventListener("cancel", clear, { once: true });
      }
    };
    refresh.current = run;
    run();
    const unsubscribe = subscribeCanvasActivityStore(run);
    return () => {
      unsubscribe();
      refresh.current = () => {};
      for (const animation of animations) animation.cancel();
    };
  }, [container, pageId, workId]);
  useEffect(() => refresh.current(), [frames]);
  return (
    <CanvasRenderStatus
      workId={workId}
      pageId={pageId}
      frames={frames}
      drawing={drawing}
    />
  );
}
