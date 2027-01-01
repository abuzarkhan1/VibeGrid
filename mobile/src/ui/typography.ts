import type { TextStyle } from "react-native"

export type Role =
  | "display"
  | "large"
  | "title"
  | "section"
  | "body"
  | "button"
  | "label"
  | "meta"
  | "caption"
  | "micro"
  | "code"

const sans = { regular: "DMSans-Regular", medium: "DMSans-Medium", bold: "DMSans-Bold" }
const mono = { regular: "JetBrainsMono-Regular", medium: "JetBrainsMono-Medium" }

export const type: Record<Role, TextStyle> = {
  display: { fontFamily: sans.bold, fontSize: 32, lineHeight: 39, letterSpacing: -1.25 },
  large: { fontFamily: sans.medium, fontSize: 26, lineHeight: 32, letterSpacing: -0.6 },
  title: { fontFamily: sans.regular, fontSize: 21, lineHeight: 28 },
  section: { fontFamily: sans.bold, fontSize: 18, lineHeight: 23 },
  body: { fontFamily: sans.regular, fontSize: 16, lineHeight: 23 },
  button: { fontFamily: sans.medium, fontSize: 14, lineHeight: 19 },
  label: { fontFamily: sans.regular, fontSize: 14, lineHeight: 19 },
  meta: { fontFamily: sans.regular, fontSize: 13, lineHeight: 17 },
  caption: { fontFamily: sans.regular, fontSize: 12, lineHeight: 16 },
  micro: { fontFamily: sans.bold, fontSize: 11, lineHeight: 14, letterSpacing: 1.1 },
  code: { fontFamily: mono.regular, fontSize: 13, lineHeight: 20, fontVariant: ["no-contextual"] },
}

export const family = {
  regular: sans.regular,
  medium: sans.medium,
  strong: sans.bold,
  code: mono.regular,
  codeStrong: mono.medium,
}

export const TEXT_SCALES = [0.85, 1, 1.15, 1.3, 1.5, 2] as const

const sized = new Map<string, TextStyle>()

export function scaled(role: Role, scale: number): TextStyle {
  const style = type[role]
  if (scale === 1) return style
  const key = `${role}:${scale}`
  const known = sized.get(key)
  if (known) return known
  const next = {
    ...style,
    fontSize: (style.fontSize ?? 16) * scale,
    lineHeight: (style.lineHeight ?? 24) * scale,
  }
  sized.set(key, next)
  return next
}
