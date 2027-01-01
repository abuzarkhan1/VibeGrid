import type { ThemeInput } from "@streamdown/code";
import {
  adjust,
  contrast,
  fromLch,
  isHex,
  mix,
  readable,
  toLch,
} from "./color";

export { contrast, hex, HEX, isHex, mix } from "./color";

export const effects = ["dots", "rain", "ascii", "none"] as const;
export type Effect = (typeof effects)[number];
export type Scene = {
  effect: Effect;
  speed: number;
  density: number;
  opacity: number;
};
export type Colors = {
  background: string;
  text: string;
  accent: string;
  secondary: string;
  syntax: Partial<Record<Role, string>>;
};
export type Design = {
  name: string;
  appearance: Mode | "auto";
  colors: Record<Mode, Colors>;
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
export type Role = keyof typeof syntaxRoles;
export const roles = Object.keys(syntaxRoles) as Role[];
export function normalizeBackground(color: string, mode: Mode) {
  const { l, c } = toLch(color);
  if (mode === "dark" ? l <= 0.36 && c <= 0.12 : l >= 0.9 && c <= 0.07)
    return color.toLowerCase();
  return mode === "dark"
    ? adjust(color, ({ l, c }) => ({
        l: Math.min(l, 0.36),
        c: Math.min(c, 0.12),
      }))
    : adjust(color, ({ l, c }) => ({
        l: Math.max(l, 0.9),
        c: Math.min(c, 0.07),
      }));
}
export function deriveColors(
  source: Pick<Colors, "background" | "accent" | "secondary">,
  mode: Mode,
): Colors {
  const dark = mode === "dark";
  const tint = toLch(source.background);
  const hue = tint.c > 0.006 ? tint : toLch(source.accent);
  const background = fromLch({
    l: dark ? 0.205 : 0.977,
    c: Math.min(hue.c, dark ? 0.03 : 0.014),
    h: hue.h,
  });
  return {
    background,
    text: fromLch({
      l: dark ? 0.94 : 0.24,
      c: Math.min(hue.c, 0.014),
      h: hue.h,
    }),
    accent: source.accent,
    secondary: source.secondary,
    syntax: {},
  };
}
function palette(colors: Colors, mode: Mode) {
  const dark = mode === "dark";
  const bg = normalizeBackground(colors.background, mode);
  const lift = (amount: number, floor: number) =>
    adjust(bg, ({ l, c }) =>
      dark
        ? { l: Math.max(l + amount, floor) }
        : { l: l - amount * 0.72, c: c * 1.1 },
    );
  const surface = lift(0.035, 0.17);
  const raised = lift(0.075, 0.225);
  const selection = mix(bg, colors.accent, dark ? 0.2 : 0.14);
  const backgrounds = [bg, surface, raised, selection];
  const safe = (color: string) => readable(color, backgrounds, dark);
  const text = safe(colors.text);
  const accent = safe(colors.accent);
  const muted = safe(mix(text, bg, 0.34));
  const derived = [
    colors.accent,
    colors.secondary,
    mix(colors.accent, "#6ccfea", 0.58),
    mix(colors.secondary, "#58bd83", 0.6),
    mix(colors.secondary, "#ec9144", 0.68),
    muted,
    mix(text, colors.accent, 0.55),
    colors.syntax.keyword ?? colors.accent,
    mix(colors.secondary, text, 0.4),
    "#dc4050",
  ];
  const syntax = Object.fromEntries(
    roles.map((r, i) => [r, safe(colors.syntax[r] ?? derived[i])]),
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
    danger: safe("#dc4050"),
    success: safe("#18885c"),
    warning: safe("#c67c11"),
    foreground: safe(colors.secondary),
  };
}
const starterSource = {
  background: "#284566",
  accent: "#23b6ae",
  secondary: "#a684ee",
};
export const starter: Design = {
  name: "Monsoon",
  appearance: "auto",
  colors: {
    light: deriveColors(starterSource, "light"),
    dark: deriveColors(starterSource, "dark"),
  },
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
const appearances: readonly unknown[] = ["light", "dark", "auto"];
function cleanColors(value: Colors | undefined): Colors {
  const main = [value?.background, value?.text, value?.accent, value?.secondary];
  const given = Object.entries(value?.syntax ?? {});
  if (
    !value ||
    !main.every(isHex) ||
    !given.every(([role, color]) => Object.prototype.hasOwnProperty.call(syntaxRoles, role) && isHex(color))
  )
    throw Error("Enter a theme name and valid colors.");
  return {
    background: value.background,
    text: value.text,
    accent: value.accent,
    secondary: value.secondary,
    syntax: Object.fromEntries(given),
  };
}
export function buildTheme(
  d: Design,
  id: string = crypto.randomUUID(),
  revision = 1,
  seed = Math.floor(Math.random() * 2147483647),
) {
  const { name, appearance, wallpapers } = d;
  if (!validName(name) || !appearances.includes(appearance))
    throw Error("Enter a theme name and valid colors.");
  const colors = {
    light: cleanColors(d.colors?.light),
    dark: cleanColors(d.colors?.dark),
  };
  return {
    schemaVersion: 1,
    id,
    revision,
    seed,
    name: name.trim(),
    appearance,
    colors,
    wallpapers,
    variants: {
      light: palette(colors.light, "light"),
      dark: palette(colors.dark, "dark"),
    },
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
function sameColors(stored: unknown, built: unknown): boolean {
  if (typeof built === "string") return isHex(stored);
  if (!stored || typeof stored !== "object" || !built) return false;
  const values = stored as Record<string, unknown>;
  const expected = Object.entries(built);
  return (
    Object.keys(values).length === expected.length &&
    expected.every(
      ([key, value]) =>
        Object.prototype.hasOwnProperty.call(values, key) &&
        sameColors(values[key], value),
    )
  );
}
type LegacyTheme = {
  accent: string;
  base: string;
  secondary: string;
  name: string;
  wallpapers: Design["wallpapers"];
  variants: Record<Mode, ReturnType<typeof palette>>;
};
const legacyKeys = [
  "accent",
  "base",
  "id",
  "name",
  "revision",
  "schemaVersion",
  "secondary",
  "seed",
  "variants",
  "wallpapers",
].join();
function upgrade(t: LegacyTheme): Design | null {
  if (
    Object.keys(t).sort().join() !== legacyKeys ||
    ![t.accent, t.base, t.secondary].every(isHex)
  )
    return null;
  const read = (mode: Mode): Colors => {
    const p = t.variants?.[mode];
    return {
      background: p?.bg,
      text: p?.text,
      accent: p?.accent,
      secondary: p?.foreground,
      syntax: { ...p?.syntax },
    };
  };
  return {
    name: t.name,
    appearance: "auto",
    colors: { light: read("light"), dark: read("dark") },
    wallpapers: t.wallpapers,
  };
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
  const legacy = !Object.prototype.hasOwnProperty.call(t, "colors");
  const design = legacy ? upgrade(t as unknown as LegacyTheme) : t;
  if (!design) throw invalid;
  let safe: Theme;
  try {
    safe = buildTheme(
      {
        ...design,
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
  if (
    !legacy &&
    (!sameColors(t.variants, safe.variants) ||
      !sameShape({ ...t, variants: safe.variants }, safe))
  )
    throw invalid;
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
    "--composer-glass-surface": p.surface,
    "--color-state-waiting": p.warning,
    "--color-state-waiting-fg": p.warning,
    "--color-state-modified": p.warning,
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
export function ansiColors(theme: Pick<Theme, "variants">, mode: Mode) {
  const p = theme.variants[mode];
  const dark = mode === "dark";
  const tone = (h: number, l: number) =>
    readable(fromLch({ l, c: 0.14, h }), [p.bg, p.surface], dark);
  const strong = (color: string) =>
    readable(
      adjust(color, ({ l }) => ({ l: l + (dark ? 0.07 : -0.05) })),
      [p.bg, p.surface],
      dark,
    );
  const base = {
    red: p.danger,
    green: p.success,
    yellow: p.warning,
    blue: tone(255, dark ? 0.74 : 0.5),
    magenta: tone(315, dark ? 0.76 : 0.5),
    cyan: tone(205, dark ? 0.8 : 0.5),
  };
  return {
    ...base,
    black: dark ? p.raised : p.text,
    white: dark ? p.text : p.raised,
    brightBlack: p.muted,
    brightWhite: dark ? "#ffffff" : p.bg,
    brightRed: strong(base.red),
    brightGreen: strong(base.green),
    brightYellow: strong(base.yellow),
    brightBlue: strong(base.blue),
    brightMagenta: strong(base.magenta),
    brightCyan: strong(base.cyan),
  };
}
