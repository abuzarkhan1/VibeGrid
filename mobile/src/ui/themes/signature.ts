import type { Palette } from "../tokens"

export type PlateTone = "blue" | "violet" | "peach" | "lime"

export type Art = {
  sky: { at: number; color: string; opacity: number }[]
  glows: { x: number; y: number; reach: number; color: string; opacity: number }[]
  rim: string
  rimOpacity: number
  haze: number
  glow: string
  dot: string
  dotOpacity: number
  plates: Record<PlateTone, { back: string; ink: string }>
  signal: string
  working: string
  asking: string
  link: string
  rail: string
  card: string
  cardLine: string
  line: string
  press: { back: string; front: string }
  lift: string
  raise: string
}

export const SIGNATURE_LIGHT: Palette = {
  canvas: "#FFFFFF",
  surface: "#FFFFFF",
  raised: "#EAF2FB",
  text: "#0A0A0A",
  muted: "#4D565F",
  action: "#0A0A0A",
  onAction: "#FFFFFF",
  positive: "#096541",
  inserted: "#E4F6EC",
  danger: "#AA243C",
  removed: "#FDECEF",
  attention: "#8B4805",
  notice: "#FFF1E2",
  edge: "#6B7884",
  selection: "#E4F3FF",
  code: "#0A0A0A",
  keyword: "#6738A7",
  literal: "#126438",
}

export const SIGNATURE_DARK: Palette = {
  canvas: "#0E0E0E",
  surface: "#161616",
  raised: "#1E1F21",
  text: "#FFFFFF",
  muted: "#A3A7AD",
  action: "#FFFFFF",
  onAction: "#141414",
  positive: "#69DFAC",
  inserted: "#10281E",
  danger: "#FF929D",
  removed: "#33161B",
  attention: "#FFBB70",
  notice: "#33230F",
  edge: "#84898F",
  selection: "#22262C",
  code: "#FFFFFF",
  keyword: "#CCA7FF",
  literal: "#92DFAB",
}

export const ART: Record<"light" | "dark", Art> = {
  light: {
    sky: [
      { at: 0, color: "#A6DAFE", opacity: 1 },
      { at: 0.34, color: "#CCEAFF", opacity: 0.9 },
      { at: 0.7, color: "#F2F9FF", opacity: 0.7 },
      { at: 1, color: "#FFFFFF", opacity: 0 },
    ],
    glows: [{ x: 0.1, y: 0, reach: 0.8, color: "#FFFFFF", opacity: 0.55 }],
    rim: "#63B6FF",
    rimOpacity: 1,
    haze: 1,
    glow: "#7CC8FF",
    dot: "#175CAA",
    dotOpacity: 0.16,
    plates: {
      blue: { back: "#CFEAFF", ink: "#134D87" },
      violet: { back: "#E3DCFF", ink: "#4A3398" },
      peach: { back: "#FFE2CB", ink: "#7D3C0A" },
      lime: { back: "#D9F5B1", ink: "#315011" },
    },
    signal: "#1765CF",
    working: "#1765CF",
    asking: "#6738A7",
    link: "#175CAA",
    rail: "#F3F8FD",
    card: "#F3F8FD",
    cardLine: "#E1EBF5",
    line: "#E1EBF5",
    press: { back: "#B5E36B", front: "#141414" },
    lift: "0 14px 34px rgba(23, 92, 170, 0.16), 0 2px 6px rgba(10, 10, 10, 0.07)",
    raise: "0 10px 24px rgba(23, 92, 170, 0.28), 0 2px 5px rgba(10, 10, 10, 0.2)",
  },
  dark: {
    sky: [],
    glows: [],
    rim: "#FFFFFF",
    rimOpacity: 0.32,
    haze: 0,
    glow: "#FFFFFF",
    dot: "#FFFFFF",
    dotOpacity: 0,
    plates: {
      blue: { back: "#232427", ink: "#A9DCFF" },
      violet: { back: "#232427", ink: "#D0C4FF" },
      peach: { back: "#232427", ink: "#FFCFA8" },
      lime: { back: "#232427", ink: "#CDF08F" },
    },
    signal: "#42A0FF",
    working: "#6BB4FF",
    asking: "#C4ABFF",
    link: "#6BB4FF",
    rail: "#141415",
    card: "#161616",
    cardLine: "#242629",
    line: "#242629",
    press: { back: "#B5E36B", front: "#141414" },
    lift: "0 16px 38px rgba(0, 0, 0, 0.5), 0 1px 0 rgba(255, 255, 255, 0.05) inset",
    raise: "0 12px 28px rgba(0, 0, 0, 0.55)",
  },
}
