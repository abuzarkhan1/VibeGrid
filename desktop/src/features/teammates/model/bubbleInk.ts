import { MASCOT_TONES } from "../kit/mascotTones";

const WHITE = "#ffffff";
const INK = "#111111";

function channel(value: number): number {
  const scaled = value / 255;
  return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number | null {
  const match = /^#?([0-9a-f]{6})$/iu.exec(hex.trim());
  if (!match?.[1]) return null;
  const value = Number.parseInt(match[1], 16);
  return (
    0.2126 * channel((value >> 16) & 0xff) +
    0.7152 * channel((value >> 8) & 0xff) +
    0.0722 * channel(value & 0xff)
  );
}

const KEPT_ACCENTS: ReadonlySet<string> = new Set(
  MASCOT_TONES.filter((tone) => tone.key === "teal" || tone.key === "yellow").map(
    (tone) => tone.color,
  ),
);

export const BUBBLE_TEXT_CONTRAST = 4.5;

export function contrastRatio(fgHex: string, bgHex: string): number | null {
  const fg = relativeLuminance(fgHex);
  const bg = relativeLuminance(bgHex);
  if (fg === null || bg === null) return null;
  const light = Math.max(fg, bg);
  const dark = Math.min(fg, bg);
  return (light + 0.05) / (dark + 0.05);
}

export function contrastWithWhite(hex: string): number | null {
  const luminance = relativeLuminance(hex);
  return luminance === null ? null : 1.05 / (luminance + 0.05);
}

const toHex = (channels: readonly number[]) =>
  `#${channels.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

function darkened(hex: string, factor: number): string {
  const value = Number.parseInt(hex.replace(/^#/u, ""), 16);
  return toHex([(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff].map((c) => c * factor));
}

export function bubbleColors(hex: string): { readonly fill: string; readonly ink: string } {
  const contrast = contrastWithWhite(hex);
  if (KEPT_ACCENTS.has(hex.toLowerCase())) {
    return { fill: hex, ink: contrast !== null && contrast < 3 ? INK : WHITE };
  }
  if (contrast === null || contrast >= BUBBLE_TEXT_CONTRAST) return { fill: hex, ink: WHITE };
  let low = 0;
  let high = 1;
  for (let step = 0; step < 16; step += 1) {
    const middle = (low + high) / 2;
    if ((contrastWithWhite(darkened(hex, middle)) ?? 0) >= BUBBLE_TEXT_CONTRAST) low = middle;
    else high = middle;
  }
  return { fill: darkened(hex, low), ink: WHITE };
}
