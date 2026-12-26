import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import "../styles/teammates.css";
import { Popover } from "../../../shared/ui/Popover";
import { useReducedMotion } from "../kit/useReducedMotion";

export type CrewScrollRailAnchor = {
  readonly id: string;
  readonly prompt: string;
  readonly replyPreview?: string | undefined;
};

const MIN_ANCHORS = 2;
const MAX_VISIBLE_TICKS = 28;

export function CrewScrollRail({
  anchors,
  scrollContainerRef,
  onJump,
}: {
  readonly anchors: readonly CrewScrollRailAnchor[];
  readonly scrollContainerRef: RefObject<HTMLDivElement | null>;
  readonly onJump: (id: string) => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [hovered, setHovered] = useState<{ anchor: CrewScrollRailAnchor; el: HTMLElement } | null>(null);
  const reduced = useReducedMotion();
  const hoverCloseTimer = useRef<number | null>(null);

  const visibleAnchors =
    anchors.length > MAX_VISIBLE_TICKS
      ? anchors.slice(anchors.length - MAX_VISIBLE_TICKS)
      : anchors;

  const measureActive = useCallback(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller || visibleAnchors.length < MIN_ANCHORS) {
      setActiveId(null);
      return;
    }
    const viewport = scroller.getBoundingClientRect();
    if (viewport.height === 0) return;
    const distanceToBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    if (distanceToBottom <= 56) {
      setActiveId(visibleAnchors[visibleAnchors.length - 1]?.id ?? null);
      return;
    }
    const midY = viewport.top + viewport.height * 0.35;
    let bestId = visibleAnchors[0]?.id ?? null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const item of visibleAnchors) {
      const el = scroller.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(item.id)}"], [data-block-id="${CSS.escape(item.id)}"]`,
      );
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const dist = Math.abs(rect.top - midY);
      if (dist < bestDist) {
        bestDist = dist;
        bestId = item.id;
      }
    }
    setActiveId(bestId);
  }, [scrollContainerRef, visibleAnchors]);

  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller || visibleAnchors.length < MIN_ANCHORS) return;
    measureActive();
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        measureActive();
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [scrollContainerRef, visibleAnchors.length, measureActive]);

  useEffect(() => {
    return () => {
      if (hoverCloseTimer.current !== null) window.clearTimeout(hoverCloseTimer.current);
    };
  }, []);

  if (visibleAnchors.length < MIN_ANCHORS) return null;

  const hoveredIndex = hovered
    ? visibleAnchors.findIndex((a) => a.id === hovered.anchor.id)
    : -1;

  return (
    <nav
      className="tm-scroll-rail"
      aria-label="Conversation prompt timeline"
      onMouseLeave={() => {
        hoverCloseTimer.current = window.setTimeout(() => setHovered(null), 90);
      }}
      onMouseEnter={() => {
        if (hoverCloseTimer.current !== null) {
          window.clearTimeout(hoverCloseTimer.current);
          hoverCloseTimer.current = null;
        }
      }}
    >
      <ol className="tm-scroll-rail__list">
        {visibleAnchors.map((item, idx) => {
          const isActive = activeId === item.id;
          const dist = hoveredIndex >= 0 ? Math.abs(hoveredIndex - idx) : 99;
          const width =
            dist === 0 ? 22 : dist === 1 ? 16 : dist === 2 ? 13 : isActive ? 16 : 10;
          return (
            <li key={item.id} className="tm-scroll-rail__item">
              <button
                type="button"
                className="tm-scroll-rail__tick-btn"
                aria-label={`Jump to: ${item.prompt.slice(0, 60)}`}
                aria-current={isActive ? "true" : undefined}
                onMouseEnter={(e) => {
                  if (hoverCloseTimer.current !== null) {
                    window.clearTimeout(hoverCloseTimer.current);
                    hoverCloseTimer.current = null;
                  }
                  setHovered({ anchor: item, el: e.currentTarget });
                }}
                onFocus={(e) => setHovered({ anchor: item, el: e.currentTarget })}
                onClick={() => {
                  setHovered(null);
                  onJump(item.id);
                }}
              >
                <span
                  className={`tm-scroll-rail__tick ${isActive ? "tm-scroll-rail__tick--active" : ""}`}
                  style={{
                    width: `${width}px`,
                    transition: reduced ? "none" : "width 140ms ease, opacity 140ms ease",
                  }}
                />
              </button>
            </li>
          );
        })}
      </ol>
      {hovered ? (
        <Popover
          anchor={hovered.el}
          side="left"
          align="center"
          width={272}
          autoFocus={false}
          onDismiss={() => setHovered(null)}
        >
          <div className="tm tm-scroll-rail__preview" role="tooltip">
            <div className="line-clamp-2 text-[12px] font-medium text-content">
              {hovered.anchor.prompt}
            </div>
            {hovered.anchor.replyPreview ? (
              <div className="mt-1 line-clamp-2 text-[11px] text-content-muted">
                {hovered.anchor.replyPreview}
              </div>
            ) : null}
          </div>
        </Popover>
      ) : null}
    </nav>
  );
}
