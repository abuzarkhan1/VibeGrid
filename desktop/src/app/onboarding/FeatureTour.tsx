// FILE: FeatureTour.tsx
// Purpose: The spotlight tour. Dims the shell, cuts a hole around the control a
//          step describes, and hangs the card beside it. Steps whose control is
//          not mounted are skipped; with no control at all the cards center.
// Layer: Onboarding UI
// Exports: FeatureTour

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LAYER } from "../../shared/lib/layers";
import {
  Archive,
  Bot,
  FolderTree,
  Inbox,
  MessageSquare,
  Sparkles,
  type IconComponent,
} from "../../shared/ui/icons";
import { loadTourSeen, markTourSeen, TOUR_SPOTS } from "./model/featureTour";
import { HeroBand } from "../../shared/ui/HeroBand";
import { placeTourCard, resolveTourSteps, type TourRect } from "./spotlight";

type Props = {
  onClose: () => void;
};

/**
 * Placement needs a size before the card has been laid out: 340px wide, and tall
 * enough for a full 5-line body under the 128px band (measured, not guessed — the
 * band made the card ~80px taller than the old 264, which put the action row
 * under the fold in short windows). The measured box replaces it before paint.
 */
const CARD = { width: 340, height: 344 };

/** The glyph standing in each step's hero band, mirroring what the control does. */
const SPOT_GLYPH: Record<string, IconComponent> = {
  rail: FolderTree,
  composer: MessageSquare,
  changes: Archive,
  browser: Bot,
  inbox: Inbox,
};
/** Breathing room around the highlighted control. */
const SPOT_PAD = 6;

function anchorRect(id: string): TourRect | null {
  if (typeof document === "undefined") return null;
  const element = document.querySelector<HTMLElement>(`[data-tour="${id}"]`);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const shown = rect.width > 0 && rect.height > 0;
  const onScreen =
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < window.innerHeight &&
    rect.left < window.innerWidth;
  return shown && onScreen ? rect : null;
}

/** Walks the `data-tour` anchors; a step whose control is missing is skipped
 * rather than pointing a highlight at nothing. */
export function FeatureTour({ onClose }: Props) {
  const [anchored] = useState(() =>
    resolveTourSteps(
      TOUR_SPOTS.map((spot) => ({ ...spot, anchor: spot.id })),
      (id) => anchorRect(id) !== null,
    ),
  );
  const [index, setIndex] = useState(() => {
    const seen = new Set(loadTourSeen());
    const firstUnseen = anchored.findIndex((entry) => !seen.has(entry.step.id));
    return Math.max(firstUnseen, 0);
  });
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [cardSize, setCardSize] = useState(CARD);
  const [box, setBox] = useState<TourRect | null>(null);

  const entry = anchored[index];
  const spot = entry.step;
  const last = index === anchored.length - 1;

  // The highlight follows the control as the window resizes or the shell scrolls.
  useLayoutEffect(() => {
    if (!entry.anchored) {
      setBox(null);
      return;
    }
    const follow = () => {
      const rect = anchorRect(spot.id);
      setBox(
        rect && {
          left: rect.left - SPOT_PAD,
          top: rect.top - SPOT_PAD,
          width: rect.width + SPOT_PAD * 2,
          height: rect.height + SPOT_PAD * 2,
        },
      );
    };
    follow();
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    return () => {
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
    };
  }, [entry.anchored, spot.id]);

  // Before paint, so the card never flashes at the guessed position: a step's
  // body wraps to a different number of lines, so the height is per step.
  useLayoutEffect(() => {
    const measured = cardRef.current?.getBoundingClientRect();
    if (measured && measured.width > 0) {
      setCardSize({ width: measured.width, height: measured.height });
    }
  }, [index]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const placement = useMemo(
    () =>
      placeTourCard({
        anchor: box,
        card: cardSize,
        viewport:
          typeof window === "undefined"
            ? { width: 1024, height: 768 }
            : { width: window.innerWidth, height: window.innerHeight },
      }),
    [box, cardSize],
  );

  const next = () => {
    markTourSeen(spot.id);
    if (last) onClose();
    else setIndex(index + 1);
  };

  const skip = () => {
    for (const item of anchored) markTourSeen(item.step.id);
    onClose();
  };

  return (
    <div
      className="fixed inset-0"
      style={{ zIndex: LAYER.dialog }}
      data-testid="feature-tour"
      data-tour-spotlight={box ? spot.id : undefined}
      data-tour-side={placement.side}
    >
      <div
        className="absolute inset-0 bg-black/45"
        onClick={onClose}
        style={
          box
            ? {
                // A ring this large darkens everything except the highlighted control.
                boxShadow: `0 0 0 9999px rgba(0, 0, 0, 0.45)`,
                background: "transparent",
                left: box.left,
                top: box.top,
                width: box.width,
                height: box.height,
                borderRadius: 10,
              }
            : undefined
        }
      />
      <div
        ref={cardRef}
        role="dialog"
        aria-label="Feature tour"
        data-tour-bubble={spot.id}
        className="fixed rounded-xl border border-stroke/70 bg-surface p-4 shadow-lg"
        style={{
          left: placement.left,
          top: placement.top,
          width: CARD.width,
          maxWidth: "calc(100vw - 24px)",
          zIndex: LAYER.dialog,
        }}
      >
        {placement.caret !== null ? (
          <span
            aria-hidden
            data-tour-caret={placement.side}
            className="absolute size-2.5 rotate-45 border-stroke/70 bg-surface"
            style={{
              ...(placement.side === "right" || placement.side === "left"
                ? { top: placement.caret - 5 }
                : { left: placement.caret - 5 }),
              ...(placement.side === "right"
                ? { left: -6, borderLeftWidth: 1, borderBottomWidth: 1 }
                : placement.side === "left"
                  ? { right: -6, borderRightWidth: 1, borderTopWidth: 1 }
                  : placement.side === "bottom"
                    ? { top: -6, borderLeftWidth: 1, borderTopWidth: 1 }
                    : { bottom: -6, borderRightWidth: 1, borderBottomWidth: 1 }),
            }}
          />
        ) : null}
        {/* The same band the announcements open with, so every overlay in the
            app reads as one family. */}
        <HeroBand context="tour">
          {(() => {
            const Glyph = SPOT_GLYPH[spot.id] ?? Sparkles;
            return <Glyph className="size-7" strokeWidth={1.5} />;
          })()}
        </HeroBand>
        <p className="pt-3 text-[11px] font-medium uppercase tracking-wide text-content-muted">
          Tour {index + 1} of {anchored.length}
        </p>
        <h3 className="mt-1 text-[14px] font-semibold tracking-tight text-content">
          {spot.title}
        </h3>
        <p className="mt-1 text-[12px] leading-relaxed text-content-muted">{spot.body}</p>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={skip}
            className="h-7 rounded-md px-2 text-[12px] text-content-muted hover:bg-content/5 hover:text-content"
          >
            Skip tour
          </button>
          <div className="flex-1" />
          <button
            type="button"
            disabled={index === 0}
            onClick={() => setIndex(index - 1)}
            className="h-7 rounded-md bg-content/8 px-2.5 text-[12px] font-medium text-content hover:bg-content/12 disabled:cursor-default disabled:opacity-40"
          >
            Back
          </button>
          <button
            type="button"
            onClick={next}
            className="h-7 rounded-md bg-accent px-2.5 text-[12px] font-medium text-accent-foreground hover:brightness-110"
          >
            {last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
