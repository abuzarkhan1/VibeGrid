import { alpha, contrast, isHex, mix, readable } from "./color"
import type { Art } from "./themes/signature"

export type Palette = {
  canvas: string
  surface: string
  raised: string
  text: string
  muted: string
  action: string
  onAction: string
  positive: string
  inserted: string
  danger: string
  removed: string
  attention: string
  notice: string
  edge: string
  selection: string
  code: string
  keyword: string
  literal: string
}

export type Theme = Palette & {
  id: string
  name: string
  dark: boolean
  line: string
  scrim: string
  pressed: string
  hover: string
  disabled: string
  link: string
  header: string
  subtle: string
  bubble: string
  composer: string
  composerLine: string
  inputLine: string
  prominent: string
  onProminent: string
  working: string
  asking: string
  signal: string
  card: string
  cardLine: string
  rail: string
  art: Art | null
}

export const LIGHT: Palette = {
  canvas: "#FCFCFC",
  surface: "#FFFFFF",
  raised: "#F4F4F5",
  text: "#27272A",
  muted: "#6F6F79",
  action: "#1B4ED8",
  onAction: "#FFFFFF",
  positive: "#007A55",
  inserted: "#E6F5EE",
  danger: "#C10007",
  removed: "#FCEBEC",
  attention: "#BB4D00",
  notice: "#FCF4E8",
  edge: "#71717B",
  selection: "#E0E6F7",
  code: "#27272A",
  keyword: "#7C3AED",
  literal: "#007A55",
}

export const DARK: Palette = {
  canvas: "#0A0A0A",
  surface: "#111111",
  raised: "#1A1B1B",
  text: "#F5F5F5",
  muted: "#838383",
  action: "#346BF1",
  onAction: "#FFFFFF",
  positive: "#5EE9B5",
  inserted: "#0B2A20",
  danger: "#FF6467",
  removed: "#301214",
  attention: "#FFB900",
  notice: "#312108",
  edge: "#818181",
  selection: "#121B34",
  code: "#F5F5F5",
  keyword: "#C4B4FF",
  literal: "#5EE9B5",
}

export const AMOLED: Palette = {
  ...DARK,
  canvas: "#000000",
  surface: "#0A0A0A",
  raised: "#161616",
}

export const PALETTE_KEYS = Object.keys(LIGHT) as (keyof Palette)[]

type Finish = Pick<
  Theme,
  "line" | "header" | "subtle" | "bubble" | "composer" | "composerLine" | "inputLine" | "working" | "asking"
>

const FINISH: Record<"light" | "dark", Finish> = {
  light: {
    line: "#E4E4E7",
    header: "#FCFCFC",
    subtle: "#FAFAFA",
    bubble: "#EFEFF1",
    composer: "#F4F4F5",
    composerLine: "rgba(228, 228, 231, 0.8)",
    inputLine: "#D4D4D8",
    working: "#0084D1",
    asking: "#4F39F6",
  },
  dark: {
    line: "#191919",
    header: "#0A0A0A",
    subtle: "#111111",
    bubble: "#161616",
    composer: "#1A1B1B",
    composerLine: "rgba(25, 25, 25, 0.8)",
    inputLine: "#1E1E1E",
    working: "#00BCFF",
    asking: "#A3B3FF",
  },
}

function finish(palette: Palette, dark: boolean): Finish {
  const base = FINISH[dark ? "dark" : "light"]
  if (palette === LIGHT || palette === DARK) return base
  const backs = [palette.canvas, palette.surface, palette.raised]
  return {
    line: mix(palette.surface, palette.edge, dark ? 0.12 : 0.24),
    header: palette.canvas,
    subtle: mix(palette.canvas, palette.raised, 0.5),
    bubble: palette.raised,
    composer: palette.raised,
    composerLine: mix(palette.surface, palette.edge, dark ? 0.12 : 0.24),
    inputLine: mix(palette.surface, palette.edge, dark ? 0.18 : 0.32),
    working: readable(base.working, backs, 4.5),
    asking: readable(base.asking, backs, 4.5),
  }
}

function signed(palette: Palette, art: Art, strong: boolean) {
  const line = strong ? palette.edge : art.line
  return {
    line,
    header: palette.canvas,
    subtle: art.rail,
    bubble: palette.selection,
    composer: palette.surface,
    composerLine: line,
    inputLine: strong ? palette.edge : mix(art.line, palette.edge, 0.3),
    working: art.working,
    asking: art.asking,
    signal: art.signal,
    link: art.link,
    rail: art.rail,
    card: art.card,
    cardLine: strong ? palette.edge : art.cardLine,
    onProminent: palette.onAction,
  }
}

export function theme(
  id: string,
  name: string,
  dark: boolean,
  palette: Palette,
  strong = false,
  art: Art | null = null,
): Theme {
  const base = strong
    ? {
        ...palette,
        muted: mix(palette.muted, palette.text, 0.7),
        edge: mix(palette.edge, palette.text, 0.7),
      }
    : palette
  const look = finish(palette, dark)
  const link = readable(base.action, [base.canvas, base.surface, base.raised], 4.5)
  return {
    ...base,
    ...look,
    ...(strong ? { line: base.edge, composerLine: base.edge, inputLine: base.edge } : null),
    id,
    name,
    dark,
    scrim: dark ? "rgba(0, 0, 0, 0.48)" : "rgba(0, 0, 0, 0.22)",
    pressed: alpha(base.text, 0.08),
    hover: alpha(base.text, 0.04),
    disabled: mix(base.surface, base.muted, 0.6),
    link,
    prominent: base.text,
    onProminent: base.canvas,
    signal: base.action,
    card: base.raised,
    cardLine: "transparent",
    rail: mix(look.header, base.text, 0.05),
    ...(art ? signed(base, art, strong) : null),
    art: strong ? null : art,
  }
}

type Pair = { front: keyof Palette; back: keyof Palette; ratio: number; label: string }
const text = (front: keyof Palette, backs: (keyof Palette)[], label: string): Pair[] =>
  backs.map(back => ({ front, back, ratio: 4.5, label }))

export const PAIRS: Pair[] = [
  ...text("text", ["canvas", "surface", "raised", "selection", "notice", "inserted", "removed"], "Text"),
  ...text("muted", ["canvas", "surface", "raised"], "Secondary text"),
  { front: "action", back: "canvas", ratio: 3, label: "Buttons" },
  { front: "action", back: "surface", ratio: 3, label: "Buttons" },
  ...text("onAction", ["action"], "Button text"),
  ...text("positive", ["canvas", "surface", "inserted"], "Success"),
  ...text("danger", ["canvas", "surface", "removed"], "Errors"),
  ...text("attention", ["canvas", "surface", "notice"], "Requests"),
  ...text("code", ["canvas", "surface", "inserted", "removed"], "Code"),
  ...text("keyword", ["canvas", "surface"], "Code keywords"),
  ...text("literal", ["canvas", "surface"], "Code values"),
  { front: "edge", back: "canvas", ratio: 3, label: "Control edges" },
  { front: "edge", back: "surface", ratio: 3, label: "Control edges" },
]

export type ContrastIssue = {
  front: keyof Palette
  back: keyof Palette
  label: string
  ratio: number
  needs: number
}

export function contrastIssues(palette: Palette): ContrastIssue[] {
  return PAIRS.flatMap(pair => {
    const ratio = contrast(palette[pair.front], palette[pair.back])
    return ratio >= pair.ratio
      ? []
      : [{ front: pair.front, back: pair.back, label: pair.label, ratio, needs: pair.ratio }]
  })
}

export function corrected(palette: Palette): Palette {
  const fixed = { ...palette }
  for (const front of new Set(PAIRS.map(pair => pair.front))) {
    const pairs = PAIRS.filter(pair => pair.front === front)
    fixed[front] = readable(
      fixed[front],
      pairs.map(pair => fixed[pair.back]),
      Math.max(...pairs.map(pair => pair.ratio)),
    )
  }
  return fixed
}

export function parsePalette(value: unknown): Palette | null {
  if (!value || typeof value !== "object") return null
  const source = value as Record<string, unknown>
  if (!PALETTE_KEYS.every(key => isHex(source[key]))) return null
  return Object.fromEntries(PALETTE_KEYS.map(key => [key, source[key]])) as Palette
}

export const space = { xs: 3.5, sm: 7, md: 10.5, lg: 14, xl: 21, xxl: 28 } as const
export const radius = {
  code: 7,
  control: 14,
  message: 20,
  card: 20,
  group: 28,
  sheet: 28,
  pill: 999,
} as const
export const size = {
  header: 56,
  tabs: 80,
  row: 49,
  tall: 63,
  touch: 48,
  icon: 24,
  inline: 18,
  banner: 49,
  heading: 28,
  gutter: 14,
  page: 17.5,
  dock: 10.5,
  bar: 5.5,
  rail: 72,
  master: 320,
  dialog: 560,
  tablet: 600,
  readable: 720,
  wide: 840,
} as const
export const elevation = { row: 0, bar: 0, floating: 3, dialog: 6 } as const

export const FIXED = { white: "#FFFFFF", destroy: "#C10007" } as const
