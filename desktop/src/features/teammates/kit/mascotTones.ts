export type MascotToneKey =
  | "blue"
  | "orange"
  | "green"
  | "purple"
  | "red"
  | "teal"
  | "yellow"
  | "gray";

export const MASCOT_TONES: ReadonlyArray<{
  readonly key: MascotToneKey;
  readonly color: string;
  readonly tone: string;
}> = [
  { key: "blue", color: "#1a80fa", tone: "#2f86f6" },
  { key: "orange", color: "#ff6b0d", tone: "#ff7a1f" },
  { key: "green", color: "#2fb36b", tone: "#34b872" },
  { key: "purple", color: "#8b5cf6", tone: "#8f63f4" },
  { key: "red", color: "#e5484d", tone: "#ea5257" },
  { key: "teal", color: "#14a3a3", tone: "#1aaaa8" },
  { key: "yellow", color: "#d9a400", tone: "#d69e0c" },
  { key: "gray", color: "#8e8e93", tone: "#8c8c95" },
];

export const MASCOT_EYES = "#f6f3ee";

export const MAIN_MASCOT_TONES = {
  ink: { tone: "#2b2a30", eyes: MASCOT_EYES },
  paper: { tone: "#f6f3ee", eyes: "#17151d" },
} as const;

export const TEAMMATE_ACCENT_VAR = "var(--color-accent)";

export function teammateAccent(teammate: {
  readonly kind: string;
  readonly mascot: { readonly color: string };
}): string {
  return teammate.kind === "main" ? TEAMMATE_ACCENT_VAR : teammate.mascot.color;
}

export function userBubbleTint(teammate: {
  readonly kind: string;
  readonly mascot: { readonly color: string };
}): string | null {
  return teammate.kind === "main" ? null : teammate.mascot.color;
}

function channels(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHsl(r8: number, g8: number, b8: number): [number, number, number] {
  const r = r8 / 255;
  const g = g8 / 255;
  const b = b8 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const delta = max - min;
  if (delta < 1e-6) return [0, 0, l];
  const s = delta / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max === r) h = ((g - b) / delta) % 6;
  else if (max === g) h = (b - r) / delta + 2;
  else h = (r - g) / delta + 4;
  return [((h * 60) % 360 + 360) % 360, s, l];
}

export function parseColorHsl(
  raw: string,
): [number, number, number] | null {
  const value = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(value)) return rgbToHsl(...channels(value));
  if (/^#[0-9a-f]{3}$/.test(value)) {
    const n = Number.parseInt(value.slice(1), 16);
    const r = ((n >> 8) & 15) * 17;
    const g = ((n >> 4) & 15) * 17;
    const b = (n & 15) * 17;
    return rgbToHsl(r, g, b);
  }
  const rgbMatch = value.match(/^rgba?\(([^)]+)\)$/);
  if (rgbMatch) {
    const parts = rgbMatch[1]!.split(/[\s,/]+/).filter(Boolean).map(Number.parseFloat);
    if (parts.length >= 3 && parts.every((n) => Number.isFinite(n))) {
      return rgbToHsl(parts[0]!, parts[1]!, parts[2]!);
    }
    return null;
  }
  const hslMatch = value.match(/^hsla?\(([^)]+)\)$/);
  if (hslMatch) {
    const parts = hslMatch[1]!
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map((part) => Number.parseFloat(part.replace(/%$/, "")));
    if (parts.length >= 3 && parts.every((n) => Number.isFinite(n))) {
      const h = ((parts[0]! % 360) + 360) % 360;
      return [h, Math.min(1, Math.max(0, parts[1]! / 100)), Math.min(1, Math.max(0, parts[2]! / 100))];
    }
    return null;
  }
  return null;
}

export function nearestPaletteToneIndex(color: string): number {
  const exact = MASCOT_TONES.find(
    (entry) => entry.color === color.trim().toLowerCase(),
  );
  if (exact) return MASCOT_TONES.indexOf(exact);
  const hsl = parseColorHsl(color) ?? rgbToHsl(...channels("#8e8e93"));
  const [h, s, l] = hsl;
  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  MASCOT_TONES.forEach((entry, index) => {
    const [eh, es, el] = rgbToHsl(...channels(entry.color));
    const rawHue = Math.abs(h - eh);
    const hueDelta = Math.min(rawHue, 360 - rawHue) / 180;
    const satWeight = 0.35 + 0.65 * Math.min(s, es);
    const distance =
      (hueDelta * satWeight) ** 2 * 3 +
      (s - es) ** 2 +
      (l - el) ** 2 * 1.5;
    if (distance < bestDistance - 1e-9) {
      bestDistance = distance;
      bestIndex = index;
    }
  });
  return bestIndex;
}

export function mascotToneKey(color: string): MascotToneKey {
  return MASCOT_TONES[nearestPaletteToneIndex(color)]!.key;
}

export function mascotTone(color: string): string {
  const key = mascotToneKey(color);
  return MASCOT_TONES.find((entry) => entry.key === key)!.tone;
}
