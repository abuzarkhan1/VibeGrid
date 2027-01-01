import { ChevronRight, type LucideIcon } from "lucide-react-native"
import { createContext, Fragment, type ReactNode, useContext, useEffect } from "react"
import { I18nManager, Pressable, StyleSheet, Switch, View } from "react-native"
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated"
import { alpha } from "../color"
import { timing } from "../motion"
import { useLook } from "../theme"
import { FIXED, radius, size, space } from "../tokens"
import type { PlateTone } from "../themes/signature"
import { Plate } from "./Sky"
import { Txt, type Tone } from "./Text"

export const Inset = createContext(false)

export function Chevron() {
  const { theme } = useLook()
  return <ChevronRight size={16} strokeWidth={2.5} color={alpha(theme.edge, 0.42)} style={rtl.flip} />
}

export function Row({
  title,
  detail,
  meta,
  icon: Icon,
  iconTone = "text",
  trailing,
  control,
  onPress,
  onLongPress,
  selected,
  disabled,
  lines = 1,
  detailLines = 2,
  chevron,
  strong,
  tone = "text",
  testID,
  label,
  actions,
  leading,
  plate,
}: {
  title: string
  detail?: string | null
  meta?: string | null
  icon?: LucideIcon
  iconTone?: Tone
  trailing?: ReactNode
  control?: ReactNode
  onPress?: () => void
  onLongPress?: () => void
  selected?: boolean
  disabled?: boolean
  lines?: number
  detailLines?: number
  chevron?: boolean
  strong?: boolean
  tone?: Tone
  testID?: string
  label?: string
  actions?: { name: string; label: string; run: () => void }[]
  leading?: ReactNode
  plate?: PlateTone
}) {
  const { theme, compact, scale } = useLook()
  const extra = scale >= 1.3 ? 2 : 0
  const body = (
    <>
      {leading ??
        (Icon && plate && theme.art ? (
          <Plate icon={Icon} tone={plate} />
        ) : Icon ? (
          <Icon size={size.icon} color={theme[tone === "danger" ? "danger" : iconTone]} />
        ) : null)}
      <View style={styles.text}>
        <Txt numberOfLines={lines + extra} strong={strong} tone={tone}>
          {title}
        </Txt>
        {detail ? (
          <Txt as="label" tone="muted" numberOfLines={detailLines + extra}>
            {detail}
          </Txt>
        ) : null}
      </View>
      {meta ? (
        <Txt as="label" tone="muted" numberOfLines={1} style={styles.meta}>
          {meta}
        </Txt>
      ) : null}
      {trailing}
      {chevron ? <Chevron /> : null}
    </>
  )
  const frame = [
    styles.row,
    { minHeight: detail && !compact ? size.tall : size.row },
    disabled && styles.off,
    selected && { backgroundColor: theme.selection },
  ]
  if (!onPress)
    return (
      <View style={frame}>
        {body}
        {control}
      </View>
    )
  const press = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label ?? [title, detail, meta].filter(Boolean).join(", ")}
      accessibilityState={{ selected, disabled }}
      accessibilityActions={actions?.map(({ name, label: text }) => ({ name, label: text }))}
      onAccessibilityAction={event =>
        actions?.find(action => action.name === event.nativeEvent.actionName)?.run()
      }
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      testID={testID}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        frame,
        !!control && styles.beside,
        (pressed || hovered) && { backgroundColor: pressed ? theme.pressed : theme.hover },
      ]}
    >
      {body}
    </Pressable>
  )
  return control ? (
    <View style={[styles.pair, selected && { backgroundColor: theme.selection }]}>
      {press}
      {control}
    </View>
  ) : (
    press
  )
}

export function ToggleRow({
  title,
  detail,
  value,
  onChange,
  disabled,
}: {
  title: string
  detail?: string
  value: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
}) {
  const { theme } = useLook()
  return (
    <Row
      title={title}
      detail={detail}
      detailLines={6}
      lines={3}
      disabled={disabled}
      trailing={
        <Switch
          accessibilityLabel={title}
          accessibilityHint={detail}
          value={value}
          disabled={disabled}
          onValueChange={onChange}
          thumbColor={value ? FIXED.white : theme.edge}
          trackColor={{ true: theme.signal, false: theme.inputLine }}
        />
      }
    />
  )
}

export function Choice<Value extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: Value; label: string; detail?: string; disabled?: boolean }[]
  value: Value
  onChange: (value: Value) => void
  label: string
}) {
  const { theme } = useLook()
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map(option => {
        const on = option.value === value
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityHint={option.detail}
            accessibilityState={{ checked: on, disabled: option.disabled }}
            disabled={option.disabled}
            onPress={() => onChange(option.value)}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
              styles.row,
              { minHeight: option.detail ? size.tall : size.row },
              option.disabled && styles.off,
              (pressed || hovered) && { backgroundColor: pressed ? theme.pressed : theme.hover },
            ]}
          >
            <View style={styles.text}>
              <Txt>{option.label}</Txt>
              {option.detail ? (
                <Txt as="label" tone="muted">
                  {option.detail}
                </Txt>
              ) : null}
            </View>
            <Radio on={on} />
          </Pressable>
        )
      })}
    </View>
  )
}

function Radio({ on }: { on: boolean }) {
  const { theme, reduced } = useLook()
  const shown = useSharedValue(on ? 1 : 0)
  useEffect(() => {
    shown.value = withTiming(on ? 1 : 0, timing(on ? "standard" : "release", reduced, "enter"))
  }, [on, reduced, shown])
  const style = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ scale: shown.value }] }))
  return (
    <View style={[styles.radio, { borderColor: on ? theme.signal : theme.edge }]}>
      <Animated.View style={[styles.dot, { backgroundColor: theme.signal }, style]} />
    </View>
  )
}

export function Trail({ steps }: { steps: string[] }) {
  const { theme } = useLook()
  return (
    <View style={styles.trail} accessible accessibilityLabel={steps.join(", then ")}>
      {steps.map((step, at) => (
        <Fragment key={step}>
          {at ? <ChevronRight size={14} color={theme.muted} style={rtl.flip} /> : null}
          <View style={[styles.stop, { backgroundColor: theme.subtle, borderColor: theme.line }]}>
            <Txt as="label" medium>
              {step}
            </Txt>
          </View>
        </Fragment>
      ))}
    </View>
  )
}

export function Section({
  title,
  trailing,
  footer,
  plain,
  children,
}: {
  title?: string
  trailing?: ReactNode
  footer?: string
  plain?: boolean
  children?: ReactNode
}) {
  const { theme } = useLook()
  const inset = useContext(Inset)
  return (
    <View style={[styles.section, !inset && styles.page]}>
      {title ? (
        <View style={styles.heading}>
          <Txt as="label" medium tone="muted" accessibilityRole="header" style={styles.text}>
            {title}
          </Txt>
          {trailing}
        </View>
      ) : null}
      <View
        style={
          plain
            ? undefined
            : [
                styles.group,
                { backgroundColor: theme.card },
                !!theme.art && { borderWidth: 1, borderColor: theme.cardLine },
              ]
        }
      >
        {children}
      </View>
      {footer ? (
        <Txt as="label" tone="muted" style={styles.footer}>
          {footer}
        </Txt>
      ) : null}
    </View>
  )
}

export function Separator({ inset = size.gutter }: { inset?: number }) {
  const { theme } = useLook()
  return (
    <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.line, marginStart: inset }} />
  )
}

export const rtl = StyleSheet.create({ flip: { transform: [{ scaleX: I18nManager.isRTL ? -1 : 1 }] } })

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: size.gutter,
    paddingVertical: space.md,
  },
  off: { opacity: 0.45 },
  text: { flex: 1, gap: space.xs },
  meta: { flexShrink: 1, maxWidth: "40%", textAlign: "right" },
  pair: { flexDirection: "row", alignItems: "center", paddingEnd: space.sm },
  beside: { flex: 1, paddingEnd: space.xs },
  section: { gap: space.sm, marginBottom: space.lg },
  page: { marginHorizontal: size.page },
  group: { borderRadius: radius.group, overflow: "hidden" },
  heading: {
    minHeight: size.heading,
    paddingHorizontal: size.gutter,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
  },
  footer: { paddingHorizontal: size.gutter },
  trail: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.xs },
  stop: {
    borderWidth: 1,
    borderRadius: radius.control,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: radius.pill,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: { width: 10, height: 10, borderRadius: radius.pill },
})
