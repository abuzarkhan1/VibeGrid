import { useEffect } from "react"
import { StyleSheet, View } from "react-native"
import Animated, {
  cancelAnimation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated"
import Svg, { Defs, G, Line, LinearGradient, Path, Rect, Stop } from "react-native-svg"
import { easing } from "../motion"
import { useLook } from "../theme"
import { alpha } from "../color"

export function Mark({ size = 72 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024" accessibilityLabel="VibeGrid">
      <Defs>
        <LinearGradient id="plate" x1="0" y1="0" x2="0.32" y2="1">
          <Stop offset="0" stopColor="#303238" />
          <Stop offset="0.49" stopColor="#17181B" />
          <Stop offset="1" stopColor="#08090B" />
        </LinearGradient>
        <LinearGradient id="fold" x1="0.25" y1="0.1" x2="0.76" y2="0.94">
          <Stop offset="0" stopColor="#D1D2D6" />
          <Stop offset="0.48" stopColor="#9A9DA5" />
          <Stop offset="1" stopColor="#5B5E68" />
        </LinearGradient>
      </Defs>
      <Rect x="3" y="3" width="1018" height="1018" rx="230" fill="url(#plate)" />
      <G strokeLinejoin="round" strokeWidth="22">
        <Path
          d="M147 250H338L551 677L492 760L461 784Q416 784 395 741Z"
          fill="url(#fold)"
          stroke="url(#fold)"
        />
        <Path
          d="M395 741L557 417H750L590 738Q567 784 517 784H464Q415 784 395 741Z"
          fill="#F4F4F5"
          stroke="#F4F4F5"
        />
        <Path d="M594 342L653 224H846L787 342Z" fill="#FFFFFF" stroke="#FFFFFF" />
      </G>
    </Svg>
  )
}

function Spark({
  clock,
  from,
  to,
  color,
}: {
  clock: SharedValue<number>
  from: number
  to: number
  color: string
}) {
  const style = useAnimatedStyle(() => {
    const [enter, leave] = from > to ? [0, 0.45] : [0.5, 0.95]
    const along = interpolate(clock.value, [enter, leave], [0, 1], "clamp")
    return {
      opacity: interpolate(along, [0, 0.15, 0.85, 1], [0, 1, 1, 0]),
      transform: [{ translateX: interpolate(along, [0, 1], [from, to]) }],
    }
  })
  return <Animated.View style={[styles.spark, { backgroundColor: color }, style]} />
}

export function LinkArt() {
  const { theme, reduced } = useLook()
  const clock = useSharedValue(0)
  useEffect(() => {
    if (reduced) return
    clock.value = withRepeat(withTiming(1, { duration: 3600, easing: easing.standard }), -1)
    return () => cancelAnimation(clock)
  }, [clock, reduced])
  return (
    <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={styles.art}>
      <View>
        <Svg width={260} height={112} viewBox="0 0 260 112">
          <Rect
            x="6"
            y="14"
            width="52"
            height="88"
            rx="9"
            fill={theme.surface}
            stroke={theme.edge}
            strokeWidth="2"
          />
          <Rect x="16" y="30" width="32" height="5" rx="2.5" fill={theme.signal} />
          <Rect x="16" y="42" width="24" height="5" rx="2.5" fill={theme.line} />
          <Rect x="16" y="54" width="28" height="5" rx="2.5" fill={theme.line} />
          <Line
            x1="70"
            y1="58"
            x2="128"
            y2="58"
            stroke={theme.signal}
            strokeWidth="2"
            strokeDasharray="5 5"
          />
          <Rect
            x="90"
            y="46"
            width="18"
            height="24"
            rx="5"
            fill={theme.canvas}
            stroke={theme.signal}
            strokeWidth="2"
          />
          <Path d="M94 55v-3a5 5 0 0 1 10 0v3" stroke={theme.signal} strokeWidth="2" fill="none" />
          <Rect
            x="140"
            y="10"
            width="114"
            height="76"
            rx="8"
            fill={theme.surface}
            stroke={theme.edge}
            strokeWidth="2"
          />
          <Path d="M184 86v12M210 86v12M172 100h50" stroke={theme.edge} strokeWidth="2" />
          <Rect x="150" y="22" width="24" height="52" rx="4" fill={theme.raised} />
          <Rect x="182" y="24" width="60" height="5" rx="2.5" fill={theme.signal} />
          <Rect x="182" y="36" width="46" height="5" rx="2.5" fill={theme.line} />
          <Rect x="182" y="48" width="54" height="5" rx="2.5" fill={theme.line} />
        </Svg>
        {reduced ? null : (
          <>
            <Spark clock={clock} from={132} to={60} color={theme.signal} />
            <Spark clock={clock} from={60} to={132} color={theme.positive} />
          </>
        )}
      </View>
    </View>
  )
}

export function Wash() {
  const { theme } = useLook()
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          experimental_backgroundImage: `linear-gradient(120deg, ${alpha(theme.signal, 0.08)}, ${alpha(
            theme.signal,
            0,
          )})`,
        } as object,
      ]}
    />
  )
}

const styles = StyleSheet.create({
  art: { alignItems: "center" },
  spark: { position: "absolute", top: 54.5, left: 0, width: 7, height: 7, borderRadius: 4 },
})
