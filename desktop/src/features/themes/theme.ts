import type { ThemeInput } from "@streamdown/code";

export const effects = ["dots", "rain", "ascii", "none"] as const;
export type Effect = (typeof effects)[number];
export type Scene = {
  effect: Effect;
  speed: number;
  density: number;
  opacity: number;
};
export type Design = {
  name: string;
  accent: string;
  secondary: string;
  base: string;
  wallpapers: { home: Scene; chat: Scene };
};
export type Mode = "light" | "dark";
export const syntaxRoles = {
  keyword: ["keyword", "storage", "constant.language"],
  callable: ["entity.name.function", "support.function"],
  type: ["entity.name.type", "support.type"],
  string: ["string"],
  number: ["constant.numeric"],
  comment: ["comment"],
  property: [
    "variable.other.property",
    "support.type.property-name",
    "entity.other.attribute-name",
  ],
  tag: ["entity.name.tag"],
  meta: ["meta.preprocessor", "punctuation"],
  invalid: ["invalid"],
};
type Role = keyof typeof syntaxRoles;
const roles = Object.keys(syntaxRoles) as Role[];
export const HEX = /^#[a-f0-9]{6}$/i;
export const isHex = (value: unknown): value is string =>
  typeof value === "string" && HEX.test(value);
const rgb = (c: string) =>
  [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export function hex(values: number[]) {
  return (
    "#" +
    values.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")
  );
}
export function mix(a: string, b: string, t: number) {
  const end = rgb(b);
  return hex(rgb(a).map((v, i) => v + (end[i] - v) * t));
}
function luminance(c: string) {
  const [r, g, b] = rgb(c)
    .map((v) => v / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const x = luminance(a) + 0.05,
    y = luminance(b) + 0.05;
  return Math.max(x, y) / Math.min(x, y);
}
function palette(d: Design, mode: Mode) {
  const dark = mode === "dark",
    paper = dark ? "#090a0d" : "#ffffff",
    ink = dark ? "#ffffff" : "#090a0d";
  const bg = mix(paper, d.base, dark ? 0.09 : 0.055);
  const surface = mix(bg, ink, dark ? 0.058 : 0.038);
  const raised = mix(bg, ink, dark ? 0.1 : 0.073);
  const text = mix(ink, d.base, 0.09);
  const selection = mix(bg, d.accent, dark ? 0.17 : 0.12);
  const readable = (color: string) => {
    for (let i = 0; i < 20; i++) {
      const result = mix(color, ink, i / 20);
      if (
        [raised, selection, bg, surface].every(
          (v) => contrast(result, v) >= 4.55,
        )
      )
        return result;
    }
    return ink;
  };
  const accent = readable(d.accent);
  const muted = readable(mix(text, bg, 0.33));
  const colors = [
    d.accent,
    d.secondary,
    mix(d.accent, "#6ccfea", 0.58),
    mix(d.secondary, "#58bd83", 0.6),
    mix(d.secondary, "#ec9144", 0.68),
    muted,
    mix(text, d.accent, 0.55),
    d.accent,
    mix(d.secondary, text, 0.4),
    "#dc4050",
  ];
  const syntax = Object.fromEntries(
    roles.map((r, i) => [r, readable(colors[i])]),
  ) as Record<Role, string>;
  return {
    bg,
    surface,
    raised,
    text,
    muted,
    accent,
    selection,
    syntax,
    onAccent:
      contrast(accent, "#ffffff") > contrast(accent, "#000000")
        ? "#ffffff"
        : "#000000",
    danger: readable("#dc4050"),
    success: readable("#18885c"),
    warning: readable("#c67c11"),
    foreground: readable(d.secondary),
  };
}
export const starter: Design = {
  name: "Monsoon",
  accent: "#23b6ae",
  secondary: "#a684ee",
  base: "#284566",
  wallpapers: {
    home: { effect: "rain", speed: 45, density: 55, opacity: 35 },
    chat: { effect: "dots", speed: 22, density: 30, opacity: 12 },
  },
};
export const validName = (s: unknown): s is string =>
  typeof s === "string" &&
  s.trim().length > 0 &&
  s.length <= 64 &&
  !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(s);
export function buildTheme(
  d: Design,
  id: string = crypto.randomUUID(),
  revision = 1,
  seed = Math.floor(Math.random() * 2147483647),
) {
  const { name, accent, base, secondary, wallpapers } = d;
  if (!validName(name) || ![accent, secondary, base].every(isHex))
    throw Error("Enter a theme name and valid colors.");
  return {
    schemaVersion: 1,
    id,
    revision,
    seed,
    name: name.trim(),
    accent,
    base,
    secondary,
    wallpapers,
    variants: { light: palette(d, "light"), dark: palette(d, "dark") },
  };
}
export type Theme = ReturnType<typeof buildTheme>;
function sameShape(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    !a ||
    !b ||
    typeof a !== "object" ||
    typeof b !== "object" ||
    Array.isArray(a) ||
    Array.isArray(b)
  )
    return false;
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(
      ([k, v]) =>
        Object.prototype.hasOwnProperty.call(b, k) &&
        sameShape(v, (b as Record<string, unknown>)[k]),
    )
  );
}
export function parseTheme(raw: string): Theme {
  const invalid = Error("Invalid theme. Choose a VibeGrid theme JSON file.");
  if (new TextEncoder().encode(raw).length > 65536)
    throw Error("Theme exceeds 64 KiB.");
  let t: Theme;
  try {
    t = JSON.parse(raw);
  } catch {
    throw invalid;
  }
  if (t?.schemaVersion !== 1)
    throw Error("Unsupported theme version. Use a version 1 theme.");
  if (
    typeof t.id !== "string" ||
    !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(t.id) ||
    !Number.isInteger(t.revision) ||
    t.revision < 1 ||
    t.revision > 2147483647 ||
    !Number.isInteger(t.seed) ||
    t.seed < 0 ||
    t.seed > 2147483647
  )
    throw invalid;
  function scene(s: Scene) {
    if (
      !s ||
      !effects.includes(s.effect) ||
      ![s.speed, s.density, s.opacity].every(
        (n) => Number.isInteger(n) && n >= 0 && n <= 100,
      )
    )
      throw invalid;
    return {
      effect: s.effect,
      speed: s.speed,
      density: s.density,
      opacity: s.opacity,
    };
  }
  let safe: Theme;
  try {
    safe = buildTheme(
      {
        ...t,
        wallpapers: {
          home: scene(t.wallpapers?.home),
          chat: scene(t.wallpapers?.chat),
        },
      },
      t.id,
      t.revision,
      t.seed,
    );
  } catch {
    throw invalid;
  }
  if (!sameShape(t, safe)) throw invalid;
  return safe;
}
export function sameTheme(a: Theme, b: Theme) {
  return sameShape({ ...a, id: b.id, revision: b.revision, seed: b.seed }, b);
}
export function variables(p: Theme["variants"][Mode]) {
  return {
    "--color-background-base": p.bg,
    "--color-content": p.text,
    "--color-content-muted": p.muted,
    "--color-surface": p.surface,
    "--color-surface-hi": p.raised,
    "--color-editor": p.bg,
    "--color-chrome": p.surface,
    "--color-rail": p.surface,
    "--color-rail-hover": p.raised,
    "--color-accent": p.accent,
    "--color-accent-foreground": p.onAccent,
    "--color-ring": p.accent,
    "--color-usage-accent": p.foreground,
    "--color-mention": p.foreground,
    "--color-skill": p.foreground,
    "--color-selection": p.selection,
    "--color-selection-hover": p.raised,
    "--color-danger-fg": p.danger,
    "--color-warn-fg": p.warning,
    "--color-state-done": p.success,
    "--color-state-danger": p.danger,
    "--color-state-working": p.warning,
    "--color-markdown-heading": p.text,
    "--link-color": p.accent,
    ...Object.fromEntries(roles.map((r) => ["--syntax-" + r, p.syntax[r]])),
  };
}
export function shikiThemes(t: Theme): [ThemeInput, ThemeInput] {
  function make(mode: Mode): ThemeInput {
    const p = t.variants[mode];
    return {
      name: `vg-${t.id}-${t.revision}-${mode}`,
      type: mode,
      colors: { "editor.background": p.bg, "editor.foreground": p.text },
      tokenColors: roles.map((role) => ({
        scope: syntaxRoles[role],
        settings: { foreground: p.syntax[role] },
      })),
    };
  }
  return [make("light"), make("dark")];
}
