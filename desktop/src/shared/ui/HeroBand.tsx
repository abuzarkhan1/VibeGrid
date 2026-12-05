// FILE: HeroBand.tsx
// Purpose: The decorative band that opens a dialog: a faint dot grid with a soft
//          accent glow under a small scene. Shared by the announcement sheets and
//          the tour cards so every overlay opens the same way.
// Layer: Shared UI primitive
// Exports: HeroBand
// Depends on: nothing (pure markup).

import type { CSSProperties, ReactNode } from "react";

/** The two band heights: the quiet strip and the launch illustration. */
const SHORT_BAND = "h-32";
const TALL_BAND = "h-[268px]";

/** The dot grid plus the glow that sits under the hero's object. */
const HERO_GLOW_STYLE: CSSProperties = {
  backgroundImage:
    "radial-gradient(circle at 50% 120%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 62%), radial-gradient(color-mix(in srgb, var(--foreground) 8%, transparent) 1px, transparent 1.3px)",
  backgroundSize: "100% 100%, 14px 14px",
};

/** A 64px app tile standing in the band. */
const HERO_TILE_CLASS =
  "grid size-16 shrink-0 place-items-center rounded-[18px] border border-stroke/40 bg-surface text-content/80 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.3)]";

/**
 * The band. `tall` is the launch presentation: a full-bleed illustration that
 * carries its own close button, instead of the quiet 64px strip a one-time
 * notice opens with.
 */
export function HeroBand({
  children,
  tall = false,
  context = "announcement",
}: {
  children: ReactNode;
  tall?: boolean;
  /** What opened the band, so a selector can tell an overlay from the tour. */
  context?: "announcement" | "tour";
}) {
  return (
    <div
      aria-hidden="true"
      data-hero-band={context}
      data-hero-tall={tall ? "true" : undefined}
      className={
        tall
          ? `relative flex ${TALL_BAND} shrink-0 select-none items-center justify-center overflow-hidden`
          : `relative flex ${SHORT_BAND} shrink-0 select-none items-center justify-center overflow-hidden bg-content/[.04]`
      }
      style={HERO_GLOW_STYLE}
    >
      {tall ? (
        <div className="relative flex items-center justify-center">{children}</div>
      ) : (
        <div className={HERO_TILE_CLASS}>{children}</div>
      )}
    </div>
  );
}
