// Perceptual color helpers for the Design Canvas inspector: parsing CSS
// colors and converting between sRGB, OKLab/OKLCH, an OKLCH-based OKHSV
// picker space, HSL and hex. All functions are pure and round-trip safe.

export interface Rgba {
  /** sRGB channels 0..1. */
  r: number;
  g: number;
  b: number;
  /** 0..1 */
  a: number;
}

export interface Hsl {
  h: number;
  s: number;
  l: number;
  a: number;
}

export interface Oklch {
  l: number;
  c: number;
  h: number;
  a: number;
}

/**
 * Perceptual picker space: `h` is OKLCH hue, `v` is OKLCH lightness and `s`
 * is chroma relative to the sRGB gamut at that lightness and hue. This keeps
 * the picker area smooth and fully invertible for in-gamut colors.
 */
export interface Okhsv {
  h: number;
  s: number;
  v: number;
  a: number;
}

const NAMED_COLORS: Record<string, string> = {
  transparent: "#00000000",
  black: "#000000",
  white: "#ffffff",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  cyan: "#00ffff",
  aqua: "#00ffff",
  magenta: "#ff00ff",
  fuchsia: "#ff00ff",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  maroon: "#800000",
  olive: "#808000",
  lime: "#00ff00",
  teal: "#008080",
  navy: "#000080",
  purple: "#800080",
  orange: "#ffa500",
  pink: "#ffc0cb",
  brown: "#a52a2a",
  gold: "#ffd700",
  indigo: "#4b0082",
  violet: "#ee82ee",
  coral: "#ff7f50",
  crimson: "#dc143c",
  rebeccapurple: "#663399",
  lightgray: "#d3d3d3",
  lightgrey: "#d3d3d3",
  darkgray: "#a9a9a9",
  darkgrey: "#a9a9a9",
  whitesmoke: "#f5f5f5",
  currentcolor: "#000000",
};

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

function normalizeHue(hue: number): number {
  const wrapped = hue % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

// ---------------------------------------------------------------------------
// Parsing / formatting
// ---------------------------------------------------------------------------

export function parseColor(input: string | null | undefined): Rgba | null {
  if (input == null) return null;
  let text = input.trim().toLowerCase();
  if (!text) return null;
  if (NAMED_COLORS[text]) text = NAMED_COLORS[text];
  if (text.startsWith("#")) return parseHex(text);
  if (text.startsWith("rgb(") || text.startsWith("rgba(")) return parseRgbFunction(text);
  if (text.startsWith("hsl(") || text.startsWith("hsla(")) {
    const hsl = parseHslFunction(text);
    return hsl ? hslToRgb(hsl) : null;
  }
  return null;
}

function parseHex(hex: string): Rgba | null {
  const body = hex.slice(1);
  if (!/^[0-9a-f]+$/.test(body)) return null;
  if (body.length === 3 || body.length === 4) {
    const r = Number.parseInt(body[0] + body[0], 16) / 255;
    const g = Number.parseInt(body[1] + body[1], 16) / 255;
    const b = Number.parseInt(body[2] + body[2], 16) / 255;
    const a = body.length === 4 ? Number.parseInt(body[3] + body[3], 16) / 255 : 1;
    return { r, g, b, a };
  }
  if (body.length === 6 || body.length === 8) {
    const r = Number.parseInt(body.slice(0, 2), 16) / 255;
    const g = Number.parseInt(body.slice(2, 4), 16) / 255;
    const b = Number.parseInt(body.slice(4, 6), 16) / 255;
    const a = body.length === 8 ? Number.parseInt(body.slice(6, 8), 16) / 255 : 1;
    return { r, g, b, a };
  }
  return null;
}

function splitFunctionArgs(body: string): { channels: string[]; alpha?: string } | null {
  const slash = body.split("/");
  if (slash.length > 2) return null;
  const alpha = slash[1]?.trim();
  const channels = slash[0]
    .split(/[,\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  // Legacy comma syntax allows a fourth alpha channel: `rgba(r, g, b, a)`.
  if (alpha === undefined && channels.length === 4) {
    return { channels: channels.slice(0, 3), alpha: channels[3] };
  }
  return { channels, alpha };
}

function parseAlpha(raw: string | undefined): number | null {
  if (raw === undefined) return 1;
  const trimmed = raw.trim();
  if (trimmed.endsWith("%")) {
    const value = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(value) ? clamp01(value / 100) : null;
  }
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) ? clamp01(value) : null;
}

function parseRgbChannel(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.endsWith("%")) {
    const value = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(value) ? clamp01(value / 100) : null;
  }
  const value = Number.parseFloat(trimmed);
  return Number.isFinite(value) ? clamp01(value / 255) : null;
}

function parseRgbFunction(text: string): Rgba | null {
  const open = text.indexOf("(");
  if (open < 0 || !text.endsWith(")")) return null;
  const body = text.slice(open + 1, -1).trim();
  const parsed = splitFunctionArgs(body);
  if (!parsed || parsed.channels.length !== 3) return null;
  const r = parseRgbChannel(parsed.channels[0]);
  const g = parseRgbChannel(parsed.channels[1]);
  const b = parseRgbChannel(parsed.channels[2]);
  const a = parseAlpha(parsed.alpha);
  if (r === null || g === null || b === null || a === null) return null;
  return { r, g, b, a };
}

function parseHue(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.endsWith("turn")) {
    const value = Number.parseFloat(trimmed.slice(0, -4));
    return Number.isFinite(value) ? value * 360 : null;
  }
  if (trimmed.endsWith("rad")) {
    const value = Number.parseFloat(trimmed.slice(0, -3));
    return Number.isFinite(value) ? (value * 180) / Math.PI : null;
  }
  if (trimmed.endsWith("grad")) {
    const value = Number.parseFloat(trimmed.slice(0, -4));
    return Number.isFinite(value) ? value * 0.9 : null;
  }
  const value = Number.parseFloat(trimmed.replace(/deg$/, ""));
  return Number.isFinite(value) ? value : null;
}

function parsePercent(raw: string): number | null {
  const trimmed = raw.trim();
  const value = Number.parseFloat(trimmed.endsWith("%") ? trimmed.slice(0, -1) : trimmed);
  return Number.isFinite(value) ? clamp01(value / 100) : null;
}

function parseHslFunction(text: string): Hsl | null {
  const open = text.indexOf("(");
  if (open < 0 || !text.endsWith(")")) return null;
  const body = text.slice(open + 1, -1).trim();
  const parsed = splitFunctionArgs(body);
  if (!parsed || parsed.channels.length !== 3) return null;
  const h = parseHue(parsed.channels[0]);
  const s = parsePercent(parsed.channels[1]);
  const l = parsePercent(parsed.channels[2]);
  const a = parseAlpha(parsed.alpha);
  if (h === null || s === null || l === null || a === null) return null;
  return { h: normalizeHue(h), s, l, a };
}

function toByte(channel: number): string {
  return Math.round(clamp01(channel) * 255)
    .toString(16)
    .padStart(2, "0");
}

export function formatHex(color: Rgba, includeAlpha = true): string {
  const base = `#${toByte(color.r)}${toByte(color.g)}${toByte(color.b)}`;
  if (includeAlpha && color.a < 0.999) {
    return `${base}${toByte(color.a)}`;
  }
  return base;
}

export function formatRgb(color: Rgba): string {
  const r = Math.round(clamp01(color.r) * 255);
  const g = Math.round(clamp01(color.g) * 255);
  const b = Math.round(clamp01(color.b) * 255);
  if (color.a < 0.999) {
    return `rgba(${r}, ${g}, ${b}, ${Number(color.a.toFixed(3))})`;
  }
  return `rgb(${r}, ${g}, ${b})`;
}

export function formatHsl(color: Rgba): string {
  const hsl = rgbToHsl(color);
  const h = Math.round(hsl.h);
  const s = Math.round(hsl.s * 100);
  const l = Math.round(hsl.l * 100);
  if (color.a < 0.999) {
    return `hsla(${h}, ${s}%, ${l}%, ${Number(color.a.toFixed(3))})`;
  }
  return `hsl(${h}, ${s}%, ${l}%)`;
}

export function formatOklch(color: Rgba): string {
  const oklch = rgbToOklch(color);
  const l = Number((oklch.l * 100).toFixed(2));
  const c = Number(oklch.c.toFixed(4));
  const h = Number(oklch.h.toFixed(1));
  if (color.a < 0.999) {
    return `oklch(${l}% ${c} ${h} / ${Number(color.a.toFixed(3))})`;
  }
  return `oklch(${l}% ${c} ${h})`;
}

/** Serializes a color as hex when opaque, rgba() otherwise. */
export function colorToCss(color: Rgba): string {
  return color.a < 0.999 ? formatRgb(color) : formatHex(color, false);
}

export function withAlpha(color: Rgba, alpha: number): Rgba {
  return { ...color, a: clamp01(alpha) };
}

export function colorsEqual(a: Rgba | null, b: Rgba | null): boolean {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.r - b.r) < 1 / 512 &&
    Math.abs(a.g - b.g) < 1 / 512 &&
    Math.abs(a.b - b.b) < 1 / 512 &&
    Math.abs(a.a - b.a) < 1 / 512
  );
}

// ---------------------------------------------------------------------------
// Color space conversions
// ---------------------------------------------------------------------------

function srgbToLinear(channel: number): number {
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(channel: number): number {
  return channel <= 0.0031308
    ? 12.92 * channel
    : 1.055 * channel ** (1 / 2.4) - 0.055;
}

function linearRgbToOklab(r: number, g: number, b: number): { l: number; a: number; b: number } {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);
  return {
    l: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  };
}

function oklabToLinearRgb(l: number, a: number, b: number): { r: number; g: number; b: number } {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const l3 = l_ * l_ * l_;
  const m3 = m_ * m_ * m_;
  const s3 = s_ * s_ * s_;
  return {
    r: 4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    g: -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    b: -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  };
}

export function rgbToOklch(color: Rgba): Oklch {
  const lab = linearRgbToOklab(
    srgbToLinear(color.r),
    srgbToLinear(color.g),
    srgbToLinear(color.b),
  );
  const c = Math.hypot(lab.a, lab.b);
  const h = c < 1e-7 ? 0 : normalizeHue((Math.atan2(lab.b, lab.a) * 180) / Math.PI);
  return { l: lab.l, c, h, a: color.a };
}

export function oklchToRgb(color: Oklch): Rgba {
  const radians = (color.h * Math.PI) / 180;
  const a = color.c * Math.cos(radians);
  const b = color.c * Math.sin(radians);
  const linear = oklabToLinearRgb(color.l, a, b);
  return {
    r: clamp01(linearToSrgb(linear.r)),
    g: clamp01(linearToSrgb(linear.g)),
    b: clamp01(linearToSrgb(linear.b)),
    a: clamp01(color.a),
  };
}

function linearRgbInGamut(l: number, a: number, b: number): boolean {
  const linear = oklabToLinearRgb(l, a, b);
  const epsilon = 1e-4;
  return (
    linear.r >= -epsilon &&
    linear.r <= 1 + epsilon &&
    linear.g >= -epsilon &&
    linear.g <= 1 + epsilon &&
    linear.b >= -epsilon &&
    linear.b <= 1 + epsilon
  );
}

/** Maximum in-gamut chroma for an OKLCH lightness/hue pair. */
export function maxChromaFor(l: number, h: number): number {
  if (l <= 0 || l >= 1) return 0;
  const radians = (h * Math.PI) / 180;
  let low = 0;
  let high = 0.5;
  for (let index = 0; index < 24; index += 1) {
    const mid = (low + high) / 2;
    if (linearRgbInGamut(l, mid * Math.cos(radians), mid * Math.sin(radians))) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return low;
}

export function rgbToOkhsv(color: Rgba): Okhsv {
  const oklch = rgbToOklch(color);
  const l = clamp01(oklch.l);
  const max = maxChromaFor(l, oklch.h);
  const s = max > 1e-6 ? clamp01(oklch.c / max) : 0;
  return { h: oklch.h, s, v: l, a: color.a };
}

export function okhsvToRgb(color: Okhsv): Rgba {
  const v = clamp01(color.v);
  const h = normalizeHue(color.h);
  const c = clamp01(color.s) * maxChromaFor(v, h);
  return oklchToRgb({ l: v, c, h, a: color.a });
}

export function rgbToHsl(color: Rgba): Hsl {
  const r = clamp01(color.r);
  const g = clamp01(color.g);
  const b = clamp01(color.b);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (delta > 1e-9) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: clamp01(s), l: clamp01(l), a: color.a };
}

export function hslToRgb(hsl: Hsl): Rgba {
  const h = normalizeHue(hsl.h);
  const s = clamp01(hsl.s);
  const l = clamp01(hsl.l);
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return { r: clamp01(r + m), g: clamp01(g + m), b: clamp01(b + m), a: clamp01(hsl.a) };
}

// ---------------------------------------------------------------------------
// Contrast helpers (used by the inspector and Phase 5 design QA)
// ---------------------------------------------------------------------------

export function relativeLuminance(color: Rgba): number {
  const r = srgbToLinear(clamp01(color.r));
  const g = srgbToLinear(clamp01(color.g));
  const b = srgbToLinear(clamp01(color.b));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: Rgba, b: Rgba): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

/** CSS gradient stops for the hue slider at a given saturation/value. */
export function hueSliderGradient(): string {
  const stops: string[] = [];
  for (let hue = 0; hue <= 360; hue += 30) {
    const color = okhsvToRgb({ h: hue, s: 1, v: 0.75, a: 1 });
    stops.push(`${formatHex(color, false)} ${(hue / 360) * 100}%`);
  }
  return `linear-gradient(to right, ${stops.join(", ")})`;
}
