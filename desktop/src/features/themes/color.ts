export const HEX = /^#[a-f0-9]{6}$/i;
export const isHex = (value: unknown): value is string =>
  typeof value === "string" && HEX.test(value);
const rgb = (c: string) =>
  [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export function hex(values: number[]) {
  return (
    "#" +
    values
      .map((n) =>
        Math.round(Math.max(0, Math.min(255, n)))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
}
export function readHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.trim().replace(/^#/, "");
  if (!/^(?:[a-f0-9]{3,4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(digits)) return null;
  const long =
    digits.length < 6 ? digits.replace(/./g, (c) => c + c) : digits;
  return "#" + long.slice(0, 6).toLowerCase();
}
export function mix(a: string, b: string, t: number) {
  const end = rgb(b);
  return hex(rgb(a).map((v, i) => v + (end[i] - v) * t));
}
const linear = (c: string) =>
  rgb(c)
    .map((v) => v / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
function luminance(c: string) {
  const [r, g, b] = linear(c);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const x = luminance(a) + 0.05,
    y = luminance(b) + 0.05;
  return Math.max(x, y) / Math.min(x, y);
}
export type Lch = { l: number; c: number; h: number };
export function toLch(color: string): Lch {
  const [r, g, b] = linear(color);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.hypot(x, y);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    c: c < 0.002 ? 0 : c,
    h: (Math.atan2(y, x) * 180) / Math.PI,
  };
}
function channels({ l, c, h }: Lch) {
  const x = c * Math.cos((h * Math.PI) / 180),
    y = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * x + 0.2158037573 * y) ** 3;
  const M = (l - 0.1055613458 * x - 0.0638541728 * y) ** 3;
  const S = (l - 0.0894841775 * x - 1.291485548 * y) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}
export function fromLch(color: Lch) {
  const l = Math.max(0, Math.min(1, color.l));
  const fits = (c: number) =>
    channels({ l, c, h: color.h }).every((v) => v >= -0.0005 && v <= 1.0005);
  let c = Math.max(0, color.c);
  if (!fits(c)) {
    let low = 0,
      high = c;
    for (let i = 0; i < 14; i++) {
      const middle = (low + high) / 2;
      if (fits(middle)) low = middle;
      else high = middle;
    }
    c = low;
  }
  return hex(
    channels({ l, c, h: color.h }).map(
      (v) =>
        255 *
        (v <= 0.0031308
          ? 12.92 * Math.max(0, v)
          : 1.055 * v ** (1 / 2.4) - 0.055),
    ),
  );
}
export const adjust = (color: string, change: (value: Lch) => Partial<Lch>) => {
  const value = toLch(color);
  return fromLch({ ...value, ...change(value) });
};
export function readable(
  color: string,
  backgrounds: string[],
  lighten: boolean,
  ratio = 4.55,
) {
  const passes = (c: string) =>
    backgrounds.every((background) => contrast(c, background) >= ratio);
  if (passes(color)) return color;
  const value = toLch(color);
  for (let step = 1; step <= 50; step++) {
    const l = value.l + (lighten ? step : -step) * 0.02;
    if (l <= 0 || l >= 1) break;
    const next = fromLch({ ...value, l });
    if (passes(next)) return next;
  }
  return lighten ? "#ffffff" : "#000000";
}
