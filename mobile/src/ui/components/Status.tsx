import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Circle,
  CircleDashed,
  CircleSlash,
  Info,
  Clock,
  type LucideIcon,
  MessageCircleQuestion,
} from "lucide-react-native"
import { type ReactNode, useContext, useEffect, useState } from "react"
import { AccessibilityInfo, Pressable, StyleSheet, View } from "react-native"
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated"
import { useLook } from "../theme"
import { radius, size, space } from "../tokens"
import { Button } from "./Button"
import { appear, pop, Pulse, rise } from "./Motion"
import { Inset } from "./Row"
import { Halo, inkOf } from "./Sky"
import { Txt, type Tone } from "./Text"

export type RunStatus =
  | "idle"
  | "running"
  | "waiting"
  | "stopped"
  | "failed"
  | "completed"
  | "queued"
  | "unknown"

export const RUN: Record<RunStatus, { label: string; icon: LucideIcon; tone: Tone }> = {
  idle: { label: "Idle", icon: Circle, tone: "muted" },
  running: { label: "Working", icon: CircleDashed, tone: "working" },
  waiting: { label: "Needs you", icon: MessageCircleQuestion, tone: "attention" },
  stopped: { label: "Stopped", icon: CircleSlash, tone: "muted" },
  failed: { label: "Failed", icon: AlertCircle, tone: "danger" },
  completed: { label: "Done", icon: CheckCircle2, tone: "positive" },
  queued: { label: "Queued", icon: Clock, tone: "muted" },
  unknown: { label: "Unknown", icon: Info, tone: "muted" },
}

export function StatusPill({ status, label }: { status: RunStatus; label?: string }) {
  const { theme, reduced } = useLook()
  const { icon: Icon, tone, label: fallback } = RUN[status]
  const text = label ?? fallback
  return (
    <Animated.View
      key={`${status}:${text}`}
      entering={appear(reduced)}
      style={styles.pill}
      accessible
      accessibilityLabel={text}
    >
      {status === "running" ? <Pulse /> : <Icon size={15.6} color={theme[tone]} />}
      <Txt as="meta" tone={tone} strong>
        {text}
      </Txt>
    </Animated.View>
  )
}

export function Badge({ count, label }: { count: number; label: string }) {
  const { theme, reduced } = useLook()
  if (!count) return null
  return (
    <Animated.View
      key={count}
      entering={pop(reduced)}
      style={[styles.badge, { backgroundColor: theme.attention }]}
      accessible
      accessibilityLabel={`${count} ${label}`}
    >
      <Txt as="caption" style={{ color: theme.canvas }} strong cap={1.3}>
        {count > 99 ? "99+" : count}
      </Txt>
    </Animated.View>
  )
}

export function Banner({
  tone = "info",
  title,
  detail,
  action,
  onAction,
  children,
  testID,
}: {
  tone?: "info" | "attention" | "danger" | "positive"
  title: string
  detail?: string | null
  action?: string
  onAction?: () => void
  children?: ReactNode
  testID?: string
}) {
  const { theme, reduced } = useLook()
  const inset = useContext(Inset)
  const look = {
    info: { back: theme.raised, front: "muted", icon: Info },
    attention: { back: theme.notice, front: "attention", icon: AlertTriangle },
    danger: { back: theme.removed, front: "danger", icon: AlertCircle },
    positive: { back: theme.inserted, front: "positive", icon: CheckCircle2 },
  }[tone] as { back: string; front: Tone; icon: LucideIcon }
  const Icon = look.icon
  return (
    <Animated.View
      entering={appear(reduced)}
      style={[styles.banner, !inset && styles.outside, { backgroundColor: look.back }]}
      accessibilityLiveRegion={tone === "danger" ? "assertive" : "polite"}
      testID={testID}
    >
      <Icon size={20} color={theme[look.front]} />
      <View style={styles.bannerText}>
        <Txt as="label" strong>
          {title}
        </Txt>
        {detail ? (
          <Txt as="meta" style={{ color: tone === "info" ? theme.muted : theme.text }}>
            {detail}
          </Txt>
        ) : null}
        {children}
      </View>
      {action ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={action}
          onPress={onAction}
          style={({ pressed }) => [styles.bannerAction, pressed && { backgroundColor: theme.pressed }]}
        >
          <Txt as="button" style={{ color: tone === "info" ? theme.link : theme.text }}>
            {action}
          </Txt>
        </Pressable>
      ) : null}
    </Animated.View>
  )
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  const { theme, reduced } = useLook()
  const [shown, setShown] = useState(false)
  const glow = useSharedValue(0.5)
  useEffect(() => {
    const timer = setTimeout(() => {
      setShown(true)
      AccessibilityInfo.announceForAccessibility("Loading")
    }, 200)
    if (!reduced) glow.value = withRepeat(withTiming(1, { duration: 900 }), -1, true)
    return () => clearTimeout(timer)
  }, [glow, reduced])
  const style = useAnimatedStyle(() => ({ opacity: reduced ? 0.8 : glow.value }))
  return (
    <View accessibilityLabel="Loading" accessible testID="Skeleton">
      {Array.from({ length: rows }, (_, index) => (
        <Animated.View key={index} style={[styles.skeleton, !shown && styles.hidden, style]}>
          <View style={[styles.circle, { backgroundColor: theme.raised }]} />
          <View style={styles.lines}>
            <View style={[styles.line, { backgroundColor: theme.raised, width: "62%" }]} />
            <View style={[styles.line, { backgroundColor: theme.raised, width: "38%" }]} />
          </View>
        </Animated.View>
      ))}
    </View>
  )
}

export function Empty({
  icon: Icon,
  title,
  detail,
  action,
  onAction,
  children,
}: {
  icon?: LucideIcon
  title: string
  detail?: string
  action?: string
  onAction?: () => void
  children?: ReactNode
}) {
  const { theme, reduced } = useLook()
  return (
    <Animated.View entering={rise(reduced)} style={styles.empty}>
      {Icon ? (
        <Halo>
          <Icon size={theme.art ? 30 : 36} strokeWidth={theme.art ? 1.8 : 1.5} color={inkOf(theme, "blue")} />
        </Halo>
      ) : null}
      <View style={styles.emptyText}>
        <Txt as="section" center accessibilityRole="header">
          {title}
        </Txt>
        {detail ? (
          <Txt tone="muted" center>
            {detail}
          </Txt>
        ) : null}
      </View>
      {children}
      {action ? <Button label={action} kind="primary" onPress={onAction} /> : null}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  pill: { flexDirection: "row", alignItems: "center", gap: space.xs },
  badge: {
    minWidth: 20,
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
    alignItems: "center",
  },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    borderRadius: radius.card,
    paddingHorizontal: size.gutter,
    paddingVertical: space.md,
    minHeight: size.banner,
  },
  outside: { marginHorizontal: size.page, marginVertical: space.sm },
  bannerText: { flex: 1, gap: 2 },
  bannerAction: {
    minHeight: size.touch,
    minWidth: size.touch,
    paddingHorizontal: space.sm,
    marginVertical: -space.sm,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  skeleton: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    height: size.tall,
    paddingHorizontal: size.page,
  },
  hidden: { opacity: 0 },
  circle: { width: 20, height: 20, borderRadius: radius.code },
  lines: { flex: 1, gap: space.sm },
  line: { height: 12, borderRadius: radius.code },
  empty: { alignItems: "center", justifyContent: "center", gap: space.lg, padding: space.xxl, flexGrow: 1 },
  emptyText: { maxWidth: 300, gap: space.xs },
})
