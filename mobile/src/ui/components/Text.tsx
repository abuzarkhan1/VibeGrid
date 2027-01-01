import { Text, type TextProps } from "react-native"
import { useLook } from "../theme"
import type { Theme } from "../tokens"
import { family, type Role, scaled } from "../typography"

export type Tone =
  | "text"
  | "muted"
  | "action"
  | "danger"
  | "positive"
  | "attention"
  | "working"
  | "asking"
  | "onAction"
  | "disabled"

export type TxtProps = TextProps & {
  role?: never
  as?: Role
  tone?: Tone
  strong?: boolean
  medium?: boolean
  center?: boolean
  cap?: number
}

export const toneOf = (theme: Theme, tone: Tone) => (tone === "action" ? theme.link : theme[tone])

export function Txt({ as = "body", tone = "text", strong, medium, center, cap, style, ...rest }: TxtProps) {
  const { theme, scale } = useLook()
  return (
    <Text
      maxFontSizeMultiplier={cap ?? 2}
      {...rest}
      style={[
        scaled(as, cap ? Math.min(scale, cap) : scale),
        { color: toneOf(theme, tone) },
        strong && { fontFamily: as === "code" ? family.codeStrong : family.strong },
        medium && { fontFamily: family.medium },
        center && { textAlign: "center" },
        style,
      ]}
    />
  )
}
