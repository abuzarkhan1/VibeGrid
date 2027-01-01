import type { BottomTabBarProps } from "@react-navigation/bottom-tabs"
import { getFocusedRouteNameFromRoute } from "@react-navigation/native"
import { Folder, Inbox, type LucideIcon, MessageSquare, Settings } from "lucide-react-native"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { I18nManager, Keyboard, Pressable, StyleSheet, View } from "react-native"
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { Badge, radius, size, Txt, useLook } from "../ui"
import { mix } from "../ui/color"
import { spring, timing } from "../ui/motion"
import { FULL, type TabName } from "./routes"

const TABS: Record<TabName, { label: string; icon: LucideIcon }> = {
  HomeTab: { label: "Chats", icon: MessageSquare },
  ProjectsTab: { label: "Projects", icon: Folder },
  InboxTab: { label: "Inbox", icon: Inbox },
  SettingsTab: { label: "Settings", icon: Settings },
}

const WAY = I18nManager.isRTL ? -1 : 1

function useTyping() {
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setTyping(true))
    const hide = Keyboard.addListener("keyboardDidHide", () => setTyping(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return typing
}

export function TabBar({
  state,
  navigation,
  rail,
  waiting,
}: BottomTabBarProps & { rail: boolean; waiting: number }) {
  const { theme } = useLook()
  const insets = useSafeAreaInsets()
  const typing = useTyping()
  const back = theme.rail
  const route = state.routes[state.index]
  const inside = route ? getFocusedRouteNameFromRoute(route) : undefined
  if (!rail && (typing || (inside && FULL.has(inside)))) return null
  return (
    <View
      accessibilityRole="tablist"
      style={[
        rail ? styles.rail : styles.bar,
        {
          backgroundColor: rail ? theme.header : back,
          borderTopWidth: theme.art && !rail ? 1 : 0,
          borderTopColor: theme.cardLine,
          paddingBottom: rail ? 0 : insets.bottom,
          paddingTop: rail ? Math.max(insets.top, 12) + size.header : 0,
          paddingStart: rail ? insets.left : 0,
        },
      ]}
    >
      <View style={rail ? styles.column : styles.row}>
        <Mover
          index={state.index}
          count={state.routes.length}
          rail={rail}
          color={theme.art ? theme.art.plates.blue.back : mix(back, theme.text, theme.dark ? 0.16 : 0.09)}
        />
        {state.routes.map((entry, index) => {
          const { label, icon: Icon } = TABS[entry.name as TabName]
          const on = index === state.index
          const count = entry.name === "InboxTab" ? waiting : 0
          return (
            <Pressable
              key={entry.key}
              accessibilityRole="tab"
              accessibilityLabel={count ? `${label}, ${count} waiting` : label}
              accessibilityState={{ selected: on }}
              testID={`Tab.${entry.name}`}
              onPress={() => {
                const event = navigation.emit({
                  type: "tabPress",
                  target: entry.key,
                  canPreventDefault: true,
                })
                if (!on && !event.defaultPrevented) navigation.navigate(entry.name)
              }}
              style={[styles.tab, rail && styles.railTab]}
            >
              <View style={styles.lozenge}>
                <Bounce on={on}>
                  <Icon
                    size={size.icon}
                    color={
                      on ? (theme.dark ? undefined : theme.art?.plates.blue.ink) ?? theme.text : theme.muted
                    }
                  />
                </Bounce>
                {count ? (
                  <View style={styles.badge}>
                    <Badge count={count} label="waiting" />
                  </View>
                ) : null}
              </View>
              <Txt
                as="caption"
                medium={!on}
                strong={on}
                tone={on ? "text" : "muted"}
                numberOfLines={1}
                cap={1.2}
              >
                {label}
              </Txt>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

function Bounce({ on, children }: { on: boolean; children: ReactNode }) {
  const { reduced } = useLook()
  const scale = useSharedValue(1)
  const before = useRef(on)
  useEffect(() => {
    if (on && !before.current && !reduced)
      scale.value = withSequence(withTiming(0.82, timing("tap", reduced)), withSpring(1, spring.pop))
    before.current = on
  }, [on, reduced, scale])
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return <Animated.View style={style}>{children}</Animated.View>
}

function Mover({
  index,
  count,
  rail,
  color,
}: {
  index: number
  count: number
  rail: boolean
  color: string
}) {
  const { reduced } = useLook()
  const [length, setLength] = useState(0)
  const step = length / count
  const at = useSharedValue(index)
  useEffect(() => {
    at.value = reduced ? index : withSpring(index, spring.slide)
  }, [at, index, reduced])
  const style = useAnimatedStyle(() => {
    const along = at.value * step
    const stretch = 1 + Math.min(0.35, Math.abs(at.value - Math.round(at.value)) * 0.7)
    return {
      transform: rail ? [{ translateY: along }] : [{ translateX: along * WAY }, { scaleX: stretch }],
    }
  })
  return (
    <View
      pointerEvents="none"
      style={rail ? styles.trackRail : styles.track}
      onLayout={event => setLength(event.nativeEvent.layout[rail ? "height" : "width"])}
    >
      {step ? (
        <Animated.View style={[rail ? { height: step } : { width: step }, styles.stop, style]}>
          <View style={[styles.lozenge, styles.round, { backgroundColor: color }]} />
        </Animated.View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {},
  rail: { flexGrow: 0 },
  row: { flexDirection: "row", paddingHorizontal: 4 },
  column: { width: size.rail },
  track: { position: "absolute", top: 12, start: 4, end: 4, height: 32, flexDirection: "row" },
  trackRail: { position: "absolute", top: 4, bottom: 0, start: 0, end: 0 },
  stop: { alignItems: "center" },
  tab: { flex: 1, height: size.tabs, alignItems: "center", paddingTop: 12, gap: 4 },
  railTab: { flexGrow: 0, flexShrink: 0, flexBasis: 64, width: size.rail, paddingTop: 4 },
  lozenge: { width: 64, height: 32, alignItems: "center", justifyContent: "center" },
  round: { borderRadius: radius.pill },
  badge: { position: "absolute", top: -4, start: 34 },
})
