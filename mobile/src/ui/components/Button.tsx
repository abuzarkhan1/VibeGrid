import type { LucideIcon } from "lucide-react-native"
import { type ReactNode, useState } from "react"
import { ActivityIndicator, Pressable, StyleSheet, View, type ViewStyle } from "react-native"
import Animated from "react-native-reanimated"
import { travel } from "../motion"
import { useLook } from "../theme"
import { FIXED, radius, size, space, type Theme } from "../tokens"
import { usePress } from "./Motion"
import { Txt } from "./Text"

export type ButtonKind = "primary" | "secondary" | "ghost" | "danger" | "prominent" | "outline" | "destroy"

type Shared = {
  onPress?: () => void
  disabled?: boolean
  busy?: boolean
  reason?: string
  testID?: string
  onLongPress?: () => void
}

function paint(theme: Theme, kind: ButtonKind): { back: string; front: string; edge: string } {
  const clear = "transparent"
  switch (kind) {
    case "primary":
      return { back: theme.action, front: theme.onAction, edge: clear }
    case "prominent":
      return { back: theme.prominent, front: theme.onProminent, edge: clear }
    case "destroy":
      return { back: FIXED.destroy, front: FIXED.white, edge: clear }
    case "danger":
      return { back: theme.removed, front: theme.danger, edge: clear }
    case "outline":
      return { back: clear, front: theme.text, edge: theme.inputLine }
    case "ghost":
      return { back: clear, front: theme.link, edge: clear }
    case "secondary":
      return { back: theme.subtle, front: theme.text, edge: theme.line }
  }
}

export function Button({
  label,
  kind = "secondary",
  icon: Icon,
  onPress,
  onLongPress,
  disabled,
  busy,
  reason,
  grow,
  testID,
}: Shared & { label: string; kind?: ButtonKind; icon?: LucideIcon; grow?: boolean }) {
  const { theme, reduced } = useLook()
  const press = usePress(reduced)
  const [focused, setFocused] = useState(false)
  const off = disabled || busy
  const { back, front, edge } = paint(theme, kind)
  const plain = kind === "ghost" || kind === "outline"
  const dull = !!theme.art && !!disabled && !busy && (kind === "primary" || kind === "prominent")
  const solid = !off && (kind === "primary" || kind === "prominent") ? theme.art : null
  const [held, setHeld] = useState(false)
  const color = held && solid ? solid.press.front : dull ? theme.muted : front
  const look: ViewStyle = {
    backgroundColor: dull ? theme.raised : back,
    borderColor: edge,
    opacity: off && !busy && !dull ? 0.5 : 1,
  }
  return (
    <Animated.View style={[grow && styles.grow, press.style]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={disabled ? reason : undefined}
        accessibilityState={{ disabled: !!off, busy: !!busy }}
        disabled={off}
        onPress={onPress}
        onLongPress={onLongPress}
        onPressIn={() => {
          press.down()
          setHeld(true)
        }}
        onPressOut={() => {
          press.up()
          setHeld(false)
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        testID={testID}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
          styles.button,
          look,
          held && solid && { backgroundColor: solid.press.back },
          focused && { outlineColor: theme.signal, outlineWidth: 2, outlineOffset: 2, outlineStyle: "solid" },
          (pressed || hovered) && plain && { backgroundColor: pressed ? theme.pressed : theme.hover },
          (pressed || hovered) && !plain && !solid && styles.dim,
        ]}
      >
        <View style={[styles.content, busy && styles.hidden]}>
          {Icon ? <Icon size={size.inline} color={color} /> : null}
          <Txt as="button" style={{ color }} numberOfLines={2} center>
            {label}
          </Txt>
        </View>
        {busy ? <ActivityIndicator style={StyleSheet.absoluteFill} color={color} /> : null}
      </Pressable>
      {disabled && reason ? (
        <Txt as="caption" tone="muted" center style={styles.reason}>
          {reason}
        </Txt>
      ) : null}
    </Animated.View>
  )
}

export function IconButton({
  icon: Icon,
  label,
  onPress,
  onLongPress,
  disabled,
  busy,
  tone,
  filled,
  selected,
  small,
  badge,
  testID,
}: Shared & {
  icon: LucideIcon
  label: string
  tone?: "text" | "muted" | "action" | "danger"
  filled?: boolean
  small?: boolean
  selected?: boolean
  badge?: ReactNode
}) {
  const { theme, reduced } = useLook()
  const press = usePress(reduced, travel.icon)
  const [focused, setFocused] = useState(false)
  const color = disabled
    ? theme.disabled
    : filled
    ? theme.onAction
    : selected
    ? theme.link
    : tone === "action"
    ? theme.link
    : theme[tone ?? "text"]
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, busy: !!busy, selected }}
      disabled={disabled || busy}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={press.down}
      onPressOut={press.up}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      testID={testID}
      hitSlop={small ? 10 : undefined}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        small ? styles.small : styles.icon,
        filled && { backgroundColor: disabled ? theme.raised : theme.action },
        !filled && (pressed || hovered) && { backgroundColor: pressed ? theme.pressed : theme.hover },
        focused && { outlineColor: theme.signal, outlineWidth: 2, outlineOffset: -2, outlineStyle: "solid" },
      ]}
    >
      {busy ? (
        <ActivityIndicator color={color} />
      ) : (
        <Animated.View style={press.style}>
          <Icon size={small ? 16 : size.icon} color={color} />
        </Animated.View>
      )}
      {badge}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  grow: { flex: 1 },
  button: {
    minHeight: size.touch,
    minWidth: size.touch,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  content: { flexDirection: "row", alignItems: "center", gap: space.sm },
  hidden: { opacity: 0 },
  dim: { opacity: 0.88 },
  small: { width: 28, height: 28, borderRadius: radius.code, alignItems: "center", justifyContent: "center" },
  reason: { marginTop: space.xs },
  icon: {
    width: size.touch,
    height: size.touch,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
})
