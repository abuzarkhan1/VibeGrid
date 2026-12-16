// Click ripple shared by the dark ASCII landing field. The constants and math
// match Synara's EmptyChatBackdrop ripple exactly: a plain click expands a
// wobbling ring with a trailing trough, up to four rings at once.

/** How fast a ripple front travels outward, in CSS pixels per millisecond. */
export const ASCII_RIPPLE_SPEED_PX_PER_MS = 0.5;
/** Width of the lit crest and trailing trough, in CSS pixels. */
export const ASCII_RIPPLE_BAND_PX = 26;
/** How long a ripple lives before it disappears, in milliseconds. */
export const ASCII_RIPPLE_LIFETIME_MS = 2400;
/** Maximum radial wobble of the ring, in CSS pixels. */
export const ASCII_RIPPLE_WOBBLE_PX = 22;
/** How strongly the crest brightens the field. */
export const ASCII_RIPPLE_STRENGTH = 0.7;
/** How strongly the trailing trough dims the field. */
export const ASCII_RIPPLE_TROUGH_STRENGTH = 0.6;
/** Distance the trough trails behind the crest, in CSS pixels. */
export const ASCII_RIPPLE_TROUGH_LAG_PX = 30;
/** How far the lit crest moves the ink toward white (0..1). */
export const ASCII_RIPPLE_HIGHLIGHT_MIX = 0.6;
/** Cells farther than this from a ring's radius are untouched by it. */
export const ASCII_RIPPLE_REACH_PX =
  ASCII_RIPPLE_BAND_PX * 2.5 +
  ASCII_RIPPLE_WOBBLE_PX +
  ASCII_RIPPLE_TROUGH_LAG_PX;
/** Most rings kept at once; the oldest is dropped when a new one arrives. */
export const MAX_ASCII_RIPPLES = 4;

export type AsciiRipple = {
  /** Center x in CSS pixels from the container's left edge. */
  x: number;
  /** Center y in CSS pixels from the container's top edge. */
  y: number;
  /** Age of the ripple in milliseconds. */
  ageMs: number;
  /** Random phase so every ripple wobbles differently. */
  phaseA: number;
  /** Second random phase for the higher-frequency wobble. */
  phaseB: number;
};

export type AsciiRippleSample = {
  /** Crest contribution, 0..1 after life fade. */
  crest: number;
  /** Trailing trough contribution, 0..1 after life fade. */
  trough: number;
  /** Net density change applied to the field (positive brightens). */
  delta: number;
  /** How far the crest pushes the ink toward the highlight colour (0..1). */
  lit: number;
};

/** Samples one ripple at a field cell, in CSS pixels from the top-left. */
export function sampleAsciiRipple(
  x: number,
  y: number,
  ripple: AsciiRipple,
): AsciiRippleSample | null {
  const age = ripple.ageMs;
  if (age < 0 || age >= ASCII_RIPPLE_LIFETIME_MS) return null;
  const dx = x - ripple.x;
  const dy = y - ripple.y;
  const distance = Math.hypot(dx, dy);
  const radius = age * ASCII_RIPPLE_SPEED_PX_PER_MS;
  if (Math.abs(distance - radius) > ASCII_RIPPLE_REACH_PX) return null;
  const angle = Math.atan2(dy, dx);
  const wobble =
    ASCII_RIPPLE_WOBBLE_PX *
    (0.6 * Math.sin(angle * 3 + ripple.phaseA + age / 400) +
      0.4 * Math.sin(angle * 5 + ripple.phaseB));
  const offset = (distance + wobble - radius) / ASCII_RIPPLE_BAND_PX;
  const troughOffset = offset + ASCII_RIPPLE_TROUGH_LAG_PX / ASCII_RIPPLE_BAND_PX;
  const life = 1 - age / ASCII_RIPPLE_LIFETIME_MS;
  const fade = life * life;
  const crest = Math.exp(-offset * offset) * fade;
  const trough = Math.exp(-troughOffset * troughOffset) * fade;
  return {
    crest,
    trough,
    delta: ASCII_RIPPLE_STRENGTH * crest - ASCII_RIPPLE_TROUGH_STRENGTH * trough,
    lit: Math.min(1, crest * 1.4),
  };
}
