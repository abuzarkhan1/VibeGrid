export const ASCII_RIPPLE_SPEED_PX_PER_MS = 0.5;
export const ASCII_RIPPLE_BAND_PX = 26;
export const ASCII_RIPPLE_LIFETIME_MS = 2400;
export const ASCII_RIPPLE_WOBBLE_PX = 22;
export const ASCII_RIPPLE_STRENGTH = 0.7;
export const ASCII_RIPPLE_TROUGH_STRENGTH = 0.6;
export const ASCII_RIPPLE_TROUGH_LAG_PX = 30;
export const ASCII_RIPPLE_HIGHLIGHT_MIX = 0.6;
export const ASCII_RIPPLE_REACH_PX =
  ASCII_RIPPLE_BAND_PX * 2.5 +
  ASCII_RIPPLE_WOBBLE_PX +
  ASCII_RIPPLE_TROUGH_LAG_PX;
export const MAX_ASCII_RIPPLES = 4;

export type AsciiRipple = {
  x: number;
  y: number;
  ageMs: number;
  phaseA: number;
  phaseB: number;
};

export type AsciiRippleSample = {
  crest: number;
  trough: number;
  delta: number;
  lit: number;
};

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
