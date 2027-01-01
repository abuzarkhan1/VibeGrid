import { ChevronDown } from "lucide-react-native"
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react"
import {
  Platform,
  Pressable,
  type PressableProps,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native"
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeInDown,
  FadeInUp,
  FadeOut,
  interpolate,
  LinearTransition,
  runOnJS,
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withRepeat,
  withSpring,
  withTiming,
  ZoomIn,
} from "react-native-reanimated"
import Svg, { Circle, Path } from "react-native-svg"
import { duration, easing, spring, timing, travel } from "../motion"
import { useShown } from "../shown"
import { useLook } from "../theme"
import { radius } from "../tokens"

const STAGGER = 32
const STAGGERED = 7

export const appear = (reduced: boolean) => (reduced ? undefined : FadeIn.duration(duration.quick))
export const vanish = (reduced: boolean) => (reduced ? undefined : FadeOut.duration(duration.release))
const native = Platform.OS !== "web"

export const drop = (reduced: boolean) => {
  if (reduced) return undefined
  const move = FadeInUp.duration(duration.emphasis).easing(easing.enter)
  return native ? move.withInitialValues({ opacity: 0, transform: [{ translateY: -travel.setup }] }) : move
}
export const rise = (reduced: boolean, index = 0) => {
  if (reduced) return undefined
  const move = FadeInDown.duration(duration.emphasis)
    .easing(easing.enter)
    .delay(Math.min(index, STAGGERED) * STAGGER)
  return native ? move.withInitialValues({ opacity: 0, transform: [{ translateY: travel.setup }] }) : move
}
export const pop = (reduced: boolean) => {
  if (reduced) return undefined
  const move = ZoomIn.duration(duration.standard).easing(easing.enter)
  return native ? move.withInitialValues({ transform: [{ scale: 0.6 }] }) : move
}
export const shuffle = (reduced: boolean) =>
  reduced ? undefined : LinearTransition.duration(duration.emphasis).easing(easing.enter)

export function usePress(reduced: boolean, depth: number = travel.press) {
  const scale = useSharedValue(1)
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return {
    style,
    down: () => {
      if (!reduced) scale.value = withTiming(depth, timing("tap", reduced))
    },
    up: () => {
      scale.value = reduced ? 1 : withSpring(1, spring.feedback)
    },
  }
}

export function Tap({
  depth,
  outer,
  onPressIn,
  onPressOut,
  ...rest
}: PressableProps & { depth?: number; outer?: StyleProp<ViewStyle> }) {
  const { reduced } = useLook()
  const press = usePress(reduced, depth)
  return (
    <Animated.View style={[outer, press.style]}>
      <Pressable
        {...rest}
        onPressIn={event => {
          press.down()
          onPressIn?.(event)
        }}
        onPressOut={event => {
          press.up()
          onPressOut?.(event)
        }}
      />
    </Animated.View>
  )
}

export function Arrive({ id, fresh, children }: { id: string; fresh: Set<string>; children: ReactNode }) {
  const { reduced } = useLook()
  const shown = useSharedValue(!reduced && fresh.has(id) ? 0 : 1)
  useLayoutEffect(() => {
    cancelAnimation(shown)
    if (!fresh.delete(id) || reduced) {
      shown.value = 1
      return
    }
    shown.value = 0
    shown.value = withTiming(1, timing("emphasis", reduced, "enter"))
  }, [fresh, id, reduced, shown])
  const style = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: (1 - shown.value) * travel.setup }],
  }))
  return <Animated.View style={style}>{children}</Animated.View>
}

export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  const { reduced } = useLook()
  const [mounted, setMounted] = useState(open)
  const before = useRef(open)
  const shown = useSharedValue(open ? 1 : 0)
  const tall = useSharedValue(-1)
  useEffect(() => {
    if (before.current === open) return
    before.current = open
    if (open) setMounted(true)
    shown.value = withTiming(open ? 1 : 0, timing(open ? "emphasis" : "standard", reduced, "enter"), done => {
      if (done && !open) runOnJS(setMounted)(false)
    })
  }, [open, reduced, shown])
  const style = useAnimatedStyle(() => {
    if (tall.value < 0) return shown.value === 1 ? { opacity: 1 } : { opacity: 0, height: 0 }
    return { opacity: shown.value, height: tall.value * shown.value }
  })
  if (!mounted && !open) return null
  return (
    <Animated.View style={[styles.clip, style]}>
      <View
        style={styles.natural}
        onLayout={event => {
          tall.value = event.nativeEvent.layout.height
        }}
      >
        {children}
      </View>
    </Animated.View>
  )
}

export function Turn({ open, size = 16, color }: { open: boolean; size?: number; color?: string }) {
  const { theme, reduced } = useLook()
  const turned = useSharedValue(open ? 1 : 0)
  useEffect(() => {
    turned.value = withTiming(open ? 1 : 0, timing("standard", reduced, "enter"))
  }, [open, reduced, turned])
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${(turned.value - 1) * 90}deg` }] }))
  return (
    <Animated.View style={style}>
      <ChevronDown size={size} color={color ?? theme.muted} />
    </Animated.View>
  )
}

const TRAIL = [0, 1, 2, 5, 8, 7, 6, 3]
const LAP = 1300
const STEPS = 3

function Cell({
  at,
  step,
  side,
  color,
}: {
  at: number
  step: SharedValue<number>
  side: number
  color: string
}) {
  const place = TRAIL.indexOf(at)
  const style = useAnimatedStyle(() => {
    if (place < 0) return { opacity: 0.55 }
    const behind = (step.value / STEPS - place + 8) % 8
    return { opacity: interpolate(behind, [0, 1, 4, 7, 8], [1, 0.9, 0.3, 0.25, 1]) }
  })
  return (
    <Animated.View
      style={[{ width: side, height: side, borderRadius: side * 0.3, backgroundColor: color }, style]}
    />
  )
}

export function Pulse({ size = 15, color }: { size?: number; color?: string }) {
  const { theme, reduced } = useLook()
  const shown = useShown()
  const clock = useSharedValue(0)
  const step = useDerivedValue(() => Math.floor(clock.value * 8 * STEPS))
  useEffect(() => {
    if (reduced || !shown) {
      clock.value = 0
      return
    }
    clock.value = withRepeat(withTiming(1, { duration: LAP, easing: Easing.linear }), -1)
    return () => cancelAnimation(clock)
  }, [clock, reduced, shown])
  return (
    <View
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ width: size, height: size, justifyContent: "space-between" }}
    >
      {[0, 3, 6].map(row => (
        <View key={row} style={styles.cells}>
          {[row, row + 1, row + 2].map(at => (
            <Cell key={at} at={at} step={step} side={size * 0.25} color={color ?? theme.working} />
          ))}
        </View>
      ))}
    </View>
  )
}

const Ring = Animated.createAnimatedComponent(Circle)
const Stroke = Animated.createAnimatedComponent(Path)
const ROUND = 2 * Math.PI * 21
const MARK = 27

export function Tick({ size = 88 }: { size?: number }) {
  const { theme, reduced } = useLook()
  const from = reduced ? 1 : 0
  const ring = useSharedValue(from)
  const mark = useSharedValue(from)
  const wave = useSharedValue(from)
  useEffect(() => {
    if (reduced) return
    ring.value = withTiming(1, { duration: 480, easing: easing.enter })
    mark.value = withDelay(240, withTiming(1, { duration: 320, easing: easing.enter }))
    wave.value = withDelay(320, withTiming(1, { duration: 700, easing: easing.enter }))
  }, [mark, reduced, ring, wave])
  const around = useAnimatedProps(() => ({ strokeDashoffset: ROUND * (1 - ring.value) }))
  const across = useAnimatedProps(() => ({ strokeDashoffset: MARK * (1 - mark.value) }))
  const spread = useAnimatedStyle(() => ({
    opacity: wave.value === 0 ? 0 : (1 - wave.value) * 0.4,
    transform: [{ scale: 1 + wave.value * 0.6 }],
  }))
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View
        style={[StyleSheet.absoluteFill, styles.round, { backgroundColor: theme.positive }, spread]}
      />
      <Svg width={size} height={size} viewBox="0 0 48 48">
        <Circle cx="24" cy="24" r="21" fill={theme.inserted} />
        <Ring
          cx="24"
          cy="24"
          r="21"
          fill="none"
          stroke={theme.positive}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={[ROUND, ROUND]}
          animatedProps={around}
        />
        <Stroke
          d="M15.5 24.5l6 6 11.5-12.5"
          fill="none"
          stroke={theme.positive}
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={[MARK, MARK]}
          animatedProps={across}
        />
      </Svg>
    </View>
  )
}

const styles = StyleSheet.create({
  clip: { overflow: "hidden" },
  natural: { flexShrink: 0 },
  cells: { flexDirection: "row", justifyContent: "space-between" },
  round: { borderRadius: radius.pill },
})
