import type { MascotShape } from "../model/types";

export const SOVEREIGN_BISQUE = "#efe7d6";

export const VIBE_PATH =
  "M 24 11 C 35 11 42 15.5 50 15.5 C 58 15.5 65 11 76 11 C 87.5 11 91.5 19.5 90.5 30.5 C 89.8 39.5 86.5 44.5 86.5 50 C 86.5 55.5 89.8 60.5 90.5 69.5 C 91.5 80.5 87.5 89 76 89 C 65 89 58 84.5 50 84.5 C 42 84.5 35 89 24 89 C 12.5 89 8.5 80.5 9.5 69.5 C 10.2 60.5 13.5 55.5 13.5 50 C 13.5 44.5 10.2 39.5 9.5 30.5 C 8.5 19.5 12.5 11 24 11 Z";

export const STRAYS_FORMS: Record<
  MascotShape,
  { readonly name: string; readonly role: string; readonly tag: string; readonly defaultColor: string }
> = {
  circle: { name: "Rascal", role: "The wildcard", tag: "Bone horns · brass rings · fang grin", defaultColor: "#d95b36" },
  square: { name: "Maven", role: "The archivist", tag: "Sculpted sweep · brass hoop earring", defaultColor: "#7b8496" },
  pill: { name: "Lop", role: "The listener", tag: "One upright ear · one dropped low", defaultColor: "#2d64d6" },
  triangle: { name: "Corvid", role: "The scout", tag: "Swept crest · sculpted brass beak", defaultColor: "#209c9e" },
  hexagon: { name: "Shade", role: "The strategist", tag: "Deep cowl · luminous eyes in shadow", defaultColor: "#7a52c7" },
  gem: { name: "Regent", role: "The editor", tag: "Faceted crown · 24k gilded band", defaultColor: "#cc3c44" },
  clover: { name: "Sprout", role: "The grower", tag: "Three-leaf headdress · jungle resin", defaultColor: "#3d8b5a" },
  star: { name: "Nova", role: "The critic", tag: "Plump star · famously unimpressed", defaultColor: "#dca02b" },
  drop: { name: "Ember", role: "The catalyst", tag: "Asymmetric flame · molten core", defaultColor: "#d95b36" },
  heart: { name: "Riot", role: "The rebel", tag: "Crack seam · brass earring · lip ring", defaultColor: "#7a52c7" },
  vibegrid: { name: "Sovereign", role: "Lead · The chase", tag: "Ivory bisque · 24k kintsugi · gold halo", defaultColor: SOVEREIGN_BISQUE },
};

export const STRAYS_SHAPES: readonly MascotShape[] = [
  "circle",
  "square",
  "pill",
  "triangle",
  "hexagon",
  "gem",
  "clover",
  "star",
  "drop",
  "heart",
  "vibegrid",
];

export type StraysFraming = "bust" | "full";

export function isMascotShape(value: unknown): value is MascotShape {
  return typeof value === "string" && (STRAYS_SHAPES as readonly string[]).includes(value);
}

export function straysFramingForPx(px: number): StraysFraming {
  return px < 42 ? "bust" : "full";
}

export function straysViewBox(shape: MascotShape, framing: StraysFraming): string {
  if (framing === "full") return "-8 -16 176 176";
  switch (shape) {
    case "circle":
      return "14 -4 132 132";
    case "pill":
      return "17 -12 126 126";
    case "triangle":
      return "10 -8 134 134";
    case "hexagon":
      return "20 -4 122 122";
    case "clover":
      return "10 -14 140 140";
    case "star":
      return "18 -4 124 124";
    case "drop":
      return "20 -6 120 122";
    case "heart":
      return "18 -4 124 124";
    case "vibegrid":
      return "18 -6 124 124";
    default:
      return "16 -2 128 128";
  }
}

type Point = readonly [number, number];

function rgbChannels(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = Number.parseInt(full.slice(0, 6), 16);
  if (!Number.isFinite(n)) return [26, 128, 250];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHexChannels(channels: readonly number[]): string {
  return (
    "#" +
    channels
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"))
      .join("")
  );
}

export function normalizeHexColor(color: string, fallback = "#1a80fa"): string {
  const value = color.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(value) || /^#[0-9a-f]{6}$/.test(value)) {
    return toHexChannels(rgbChannels(value));
  }
  const rgbMatch = value.match(/^rgba?\(([^)]+)\)$/);
  if (rgbMatch) {
    const parts = rgbMatch[1]!.split(/[\s,/]+/).filter(Boolean).map(Number.parseFloat);
    if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
      return toHexChannels(parts.slice(0, 3));
    }
  }
  return toHexChannels(rgbChannels(fallback));
}

export function mixHex(a: string, b: string, t: number): string {
  const ca = rgbChannels(a);
  const cb = rgbChannels(b);
  return toHexChannels(ca.map((v, i) => v + (cb[i]! - v) * t));
}

export type StraysTones = {
  readonly hi: string;
  readonly lit: string;
  readonly base: string;
  readonly shade: string;
  readonly deep: string;
  readonly ao: string;
  readonly warmBounce: string;
};

export function straysTones(color: string): StraysTones {
  const base = normalizeHexColor(color);
  const bisque = base === normalizeHexColor(SOVEREIGN_BISQUE);
  return {
    hi: mixHex(base, "#ffffff", bisque ? 0.88 : 0.52),
    lit: mixHex(base, "#fff4e6", 0.24),
    base,
    shade: mixHex(base, "#1b1533", 0.3),
    deep: mixHex(base, "#140f29", 0.54),
    ao: mixHex(base, "#120d22", 0.68),
    warmBounce: mixHex(base, "#ff9f66", 0.5),
  };
}

export function roundPoly(pts: ReadonlyArray<Point>, r: number): string {
  let d = "";
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[(i - 1 + pts.length) % pts.length]!;
    const cur = pts[i]!;
    const next = pts[(i + 1) % pts.length]!;
    const d1 = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) || 1;
    const d2 = Math.hypot(next[0] - cur[0], next[1] - cur[1]) || 1;
    const rr = Math.min(r, d1 * 0.42, d2 * 0.42);
    const p1x = cur[0] + ((prev[0] - cur[0]) / d1) * rr;
    const p1y = cur[1] + ((prev[1] - cur[1]) / d1) * rr;
    const p2x = cur[0] + ((next[0] - cur[0]) / d2) * rr;
    const p2y = cur[1] + ((next[1] - cur[1]) / d2) * rr;
    d += `${i === 0 ? "M" : "L"} ${p1x.toFixed(2)} ${p1y.toFixed(2)} Q ${cur[0].toFixed(2)} ${cur[1].toFixed(2)} ${p2x.toFixed(2)} ${p2y.toFixed(2)} `;
  }
  return `${d}Z`;
}

export function starPath(cx: number, cy: number, outerR: number, innerR: number, points: number, rotDeg: number): string {
  const pts: Point[] = [];
  for (let i = 0; i < points * 2; i++) {
    const ang = ((rotDeg + i * (180 / points)) * Math.PI) / 180;
    const rad = i % 2 === 0 ? outerR : innerR;
    pts.push([cx + Math.cos(ang) * rad, cy + Math.sin(ang) * rad]);
  }
  let d = "";
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[(i - 1 + pts.length) % pts.length]!;
    const cur = pts[i]!;
    const next = pts[(i + 1) % pts.length]!;
    const k = i % 2 === 0 ? 0.74 : 0.66;
    const p1x = cur[0] + (prev[0] - cur[0]) * (1 - k);
    const p1y = cur[1] + (prev[1] - cur[1]) * (1 - k);
    const p2x = cur[0] + (next[0] - cur[0]) * (1 - k);
    const p2y = cur[1] + (next[1] - cur[1]) * (1 - k);
    d += `${i === 0 ? "M" : "L"} ${p1x.toFixed(2)} ${p1y.toFixed(2)} Q ${cur[0].toFixed(2)} ${cur[1].toFixed(2)} ${p2x.toFixed(2)} ${p2y.toFixed(2)} `;
  }
  return `${d}Z`;
}

const HEX_COWL = roundPoly([[80, 8], [122, 33], [124, 79], [104, 102], [56, 102], [36, 79], [38, 33]], 8);
const CROWN_PATH = roundPoly(
  [[56, 20], [70, 27], [80, 10], [90, 27], [104, 20], [126, 46], [118, 87], [96, 102], [64, 102], [42, 87], [34, 46]],
  4,
);
const STAR_HEAD = starPath(80, 62, 52, 35, 5, -90);

export function straysHeadPath(shape: MascotShape): string {
  switch (shape) {
    case "circle":
      return "M 80 25 C 110 25 125 41 125 63 C 125 86 109 101 80 101 C 51 101 35 86 35 63 C 35 41 50 25 80 25 Z";
    case "square":
      return "M 52 24 L 108 24 Q 126 24 126 43 L 126 84 Q 126 102 106 102 L 54 102 Q 34 102 34 83 L 34 43 Q 34 24 52 24 Z";
    case "pill":
      return "M 80 17 C 106 17 118 32 118 53 L 118 76 C 118 94 102 102 80 102 C 58 102 42 94 42 76 L 42 53 C 42 32 54 17 80 17 Z";
    case "triangle":
      return "M 62 12 C 80 14 106 30 118 50 C 130 70 122 92 103 99 C 88 104 62 103 50 96 C 34 87 32 64 40 46 C 46 32 52 14 62 12 Z";
    case "hexagon":
      return HEX_COWL;
    case "gem":
      return CROWN_PATH;
    case "clover":
      return "M 80 23 C 108 23 123 40 123 63 C 123 86 107 101 80 101 C 53 101 37 86 37 63 C 37 40 52 23 80 23 Z";
    case "star":
      return STAR_HEAD;
    case "drop":
      return "M 86 0 C 102 12 124 34 123 68 C 122 90 104 101 80 101 C 56 101 38 90 37 68 C 36 46 56 30 62 18 C 68 22 74 24 78 20 C 80 13 82 5 86 0 Z";
    case "heart":
      return "M 80 41 C 63 17 31 20 29 48 C 27 74 54 92 72 101 Q 80 105 88 101 C 106 92 133 74 131 48 C 129 20 97 17 80 41 Z";
    case "vibegrid":
      return VIBE_PATH;
  }
}

export const STRAYS_COWL_INNER = roundPoly(
  [[80, 26], [110, 43], [111, 79], [99, 97], [61, 97], [49, 79], [50, 43]],
  9,
);

export type StraysFaceSpec = {
  readonly lx: number;
  readonly rx: number;
  readonly ey: number;
  readonly ew: number;
  readonly eh: number;
  readonly mx: number;
  readonly my: number;
  readonly nose: boolean | "beak";
  readonly glow?: boolean;
};

export function straysFaceSpec(shape: MascotShape): StraysFaceSpec {
  const base: StraysFaceSpec = { lx: 62, rx: 98, ey: 61, ew: 9.6, eh: 10.2, mx: 80, my: 81, nose: true };
  switch (shape) {
    case "square":
      return { ...base, lx: 61, rx: 99, ey: 65, my: 85 };
    case "pill":
      return { ...base, lx: 63, rx: 97, ey: 63, my: 84, ew: 9.2 };
    case "triangle":
      return { ...base, lx: 62, rx: 98, ey: 58, my: 89, nose: "beak", ew: 9.2, eh: 9.8 };
    case "hexagon":
      return { ...base, lx: 65, rx: 95, ey: 67, my: 84, ew: 8.8, eh: 10, nose: false, glow: true };
    case "star":
      return { ...base, lx: 62, rx: 98, ey: 64, my: 82, ew: 9.4 };
    case "drop":
      return { ...base, lx: 62, rx: 98, ey: 66, my: 86, ew: 9.6 };
    case "heart":
      return { ...base, lx: 62, rx: 98, ey: 64, my: 84, ew: 9.4 };
    case "gem":
      return { ...base, lx: 62, rx: 98, ey: 63, my: 83 };
    default:
      return base;
  }
}
