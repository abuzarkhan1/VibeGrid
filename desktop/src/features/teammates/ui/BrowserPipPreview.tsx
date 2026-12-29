import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import "../styles/teammates.css";
import { X } from "../../../shared/ui/icons";
import { useCrewText } from "../model/crewI18n";

const VIEWPORT_MARGIN = 8;
const DEFAULT_WIDTH = 256;
const DEFAULT_HEIGHT = 160;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function BrowserPipPreview({
  teammateName,
  url,
  screenshotSrc,
  onExpand,
  onClose,
}: {
  readonly teammateName: string;
  readonly url: string;
  readonly screenshotSrc?: string | undefined;
  readonly onExpand: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useCrewText();
  const asideRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{
    pointerX: number;
    pointerY: number;
    startLeft: number;
    startTop: number;
    width: number;
    height: number;
  } | null>(null);
  const [position, setPosition] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [screenshotSrc]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPointerMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - drag.width - VIEWPORT_MARGIN);
      const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - drag.height - VIEWPORT_MARGIN);
      setPosition({
        x: clamp(drag.startLeft + (event.clientX - drag.pointerX), VIEWPORT_MARGIN, maxX),
        y: clamp(drag.startTop + (event.clientY - drag.pointerY), VIEWPORT_MARGIN, maxY),
      });
    };
    const onPointerUp = () => {
      dragRef.current = null;
    };
    const onResize = () => {
      setPosition((current) => {
        if (!current) return current;
        const rect = asideRef.current?.getBoundingClientRect();
        const width = rect && rect.width > 0 ? rect.width : DEFAULT_WIDTH;
        const height = rect && rect.height > 0 ? rect.height : DEFAULT_HEIGHT;
        const maxX = Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN);
        const maxY = Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);
        return {
          x: clamp(current.x, VIEWPORT_MARGIN, maxX),
          y: clamp(current.y, VIEWPORT_MARGIN, maxY),
        };
      });
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const handleHeaderPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target?.closest("button")) return;
    const rect = asideRef.current?.getBoundingClientRect();
    const width = rect && rect.width > 0 ? rect.width : DEFAULT_WIDTH;
    const height = rect && rect.height > 0 ? rect.height : DEFAULT_HEIGHT;
    const startLeft =
      position?.x ??
      (rect && rect.width > 0
        ? rect.left
        : Math.max(VIEWPORT_MARGIN, window.innerWidth - width - 16));
    const startTop =
      position?.y ??
      (rect && rect.height > 0
        ? rect.top
        : Math.max(VIEWPORT_MARGIN, window.innerHeight - height - 16));
    dragRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      startLeft,
      startTop,
      width,
      height,
    };
  };

  const showImage = Boolean(screenshotSrc && screenshotSrc !== failedSrc);

  return (
    <aside
      ref={asideRef}
      className="tm fixed bottom-4 right-4 z-40 w-64 overflow-hidden rounded-xl border border-[var(--tm-border)] bg-surface shadow-xl"
      style={
        position
          ? {
              left: `${position.x}px`,
              top: `${position.y}px`,
              right: "auto",
              bottom: "auto",
            }
          : undefined
      }
      aria-label={t("crew.browser.pipAria", { name: teammateName })}
      data-browser-pip
    >
      <div
        data-browser-pip-handle
        onPointerDown={handleHeaderPointerDown}
        className="flex cursor-grab select-none items-center justify-between gap-2 border-b border-[var(--tm-border)] px-2.5 py-1.5 text-[11px] active:cursor-grabbing"
      >
        <span className="truncate font-semibold text-content">
          {t("crew.browser.pipTitle", { name: teammateName })}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="rounded px-1.5 py-0.5 text-[10.5px] text-content-muted hover:bg-content/10 hover:text-content"
            onClick={onExpand}
          >
            {t("crew.browser.pipFocus")}
          </button>
          <button
            type="button"
            className="tm-icon-btn size-5"
            aria-label={t("crew.browser.pipClose")}
            onClick={onClose}
          >
            <X className="size-3" />
          </button>
        </div>
      </div>
      <div className="h-32 bg-content/[0.04]">
        {showImage ? (
          <img
            src={screenshotSrc}
            alt={url}
            className="h-full w-full object-cover"
            onError={() => setFailedSrc(screenshotSrc ?? null)}
          />
        ) : (
          <div className="grid h-full place-items-center px-3 text-center text-[11px] text-content-muted">
            {t("crew.browser.pipBrowsing", { url })}
          </div>
        )}
      </div>
    </aside>
  );
}
