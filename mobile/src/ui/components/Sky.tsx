import type { LucideIcon } from "lucide-react-native"
import { type ReactNode, useEffect, useId } from "react"
import { StyleSheet, useWindowDimensions, View } from "react-native"
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated"
import Svg, { Circle, Defs, LinearGradient, Pattern, RadialGradient, Rect, Stop } from "react-native-svg"
import { easing } from "../motion"
import { useLook } from "../theme"
import type { Theme } from "../tokens"
import type { Art, PlateTone } from "../themes/signature"

const useIds = () => {
  const id = useId().replace(/\W/g, "")
  return (name: string) => `${name}${id}`
}

function Backdrop({
  art,
  canvas,
  width,
  height,
  horizon,
}: {
  art: Art
  canvas: string
  width: number
  height: number
  horizon?: number
}) {
  const id = useIds()
  const radius = Math.max(width * 1.35, 560)
  const middle = (horizon ?? 0) * height + radius
  return (
    <Svg width={width} height={height}>
      <Defs>
        <LinearGradient id={id("sky")} x1="0" y1="0" x2="0" y2="1">
          {art.sky.map(stop => (
            <Stop key={stop.at} offset={stop.at} stopColor={stop.color} stopOpacity={stop.opacity} />
          ))}
        </LinearGradient>
        {art.glows.map((glow, at) => (
          <RadialGradient
            key={glow.color}
            id={id(`glow${at}`)}
            gradientUnits="userSpaceOnUse"
            cx={glow.x * width}
            cy={glow.y * height}
            r={glow.reach * Math.min(width, 520)}
          >
            <Stop offset={0} stopColor={glow.color} stopOpacity={glow.opacity} />
            <Stop offset={1} stopColor={glow.color} stopOpacity={0} />
          </RadialGradient>
        ))}
        <Pattern id={id("dots")} width="16" height="16" patternUnits="userSpaceOnUse">
          <Circle cx="2" cy="2" r="0.9" fill={art.dot} fillOpacity={art.dotOpacity} />
        </Pattern>
        <LinearGradient id={id("veil")} x1="0" y1="0" x2="0" y2="1">
          <Stop offset={0} stopColor={canvas} stopOpacity={0} />
          <Stop offset={1} stopColor={canvas} stopOpacity={1} />
        </LinearGradient>
        <LinearGradient id={id("rim")} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={width} y2="0">
          <Stop offset={0} stopColor={art.glow} stopOpacity={0} />
          <Stop offset={0.28} stopColor={art.glow} stopOpacity={0.7 * art.rimOpacity} />
          <Stop offset={0.5} stopColor={art.rim} stopOpacity={art.rimOpacity} />
          <Stop offset={0.72} stopColor={art.glow} stopOpacity={0.7 * art.rimOpacity} />
          <Stop offset={1} stopColor={art.glow} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      <Rect width={width} height={height} fill={`url(#${id("sky")})`} />
      {art.glows.map((glow, at) => (
        <Rect key={glow.color} width={width} height={height} fill={`url(#${id(`glow${at}`)})`} />
      ))}
      {art.dotOpacity ? <Rect width={width} height={height} fill={`url(#${id("dots")})`} /> : null}
      {horizon ? (
        <>
          {(art.haze ? [54, 30, 13, 5] : []).map((wide, at) => (
            <Circle
              key={wide}
              cx={width / 2}
              cy={middle}
              r={radius}
              fill="none"
              stroke={`url(#${id("rim")})`}
              strokeWidth={wide}
              strokeOpacity={[0.06, 0.1, 0.18, 0.32][at]}
            />
          ))}
          <Circle
            cx={width / 2}
            cy={middle}
            r={radius}
            fill={canvas}
            stroke={`url(#${id("rim")})`}
            strokeWidth={1.5}
          />
        </>
      ) : (
        <Rect y={height * 0.55} width={width} height={height * 0.45} fill={`url(#${id("veil")})`} />
      )}
    </Svg>
  )
}

export function Sky({
  height = 260,
  horizon,
  scroll,
}: {
  height?: number
  horizon?: number
  scroll?: SharedValue<number>
}) {
  const { theme, reduced } = useLook()
  const { width } = useWindowDimensions()
  const still = reduced || !horizon
  const shown = useSharedValue(still ? 1 : 0)
  useEffect(() => {
    shown.value = still ? 1 : withTiming(1, { duration: 900, easing: easing.enter })
  }, [shown, still])
  const style = useAnimatedStyle(() => ({
    opacity: shown.value * (scroll ? 1 - 0.7 * Math.min(1, Math.max(0, scroll.value / 180)) : 1),
    transform: [{ translateY: (1 - shown.value) * 36 }],
  }))
  if (!theme.art || (!theme.art.sky.length && !horizon)) return null
  return (
    <Animated.View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={[styles.sky, style]}
    >
      <Backdrop art={theme.art} canvas={theme.canvas} width={width} height={height} horizon={horizon} />
    </Animated.View>
  )
}

export function Plate({ icon: Icon, tone, side = 34 }: { icon: LucideIcon; tone: PlateTone; side?: number }) {
  const { theme } = useLook()
  const look = theme.art?.plates[tone]
  if (!look) return <Icon size={24} color={theme.text} />
  return (
    <View
      style={[
        styles.plate,
        { width: side, height: side, borderRadius: side * 0.3, backgroundColor: look.back },
      ]}
    >
      <Icon size={side * 0.53} strokeWidth={2} color={look.ink} />
    </View>
  )
}

const HALO = { width: 232, height: 128 }

export function Halo({ children, tone = "blue" }: { children: ReactNode; tone?: PlateTone }) {
  const { theme, reduced } = useLook()
  const id = useIds()
  const from = reduced ? 1 : 0
  const arc = useSharedValue(from)
  const plate = useSharedValue(from)
  useEffect(() => {
    if (reduced) return
    arc.value = withTiming(1, { duration: 700, easing: easing.enter })
    plate.value = withDelay(120, withTiming(1, { duration: 520, easing: easing.enter }))
  }, [arc, plate, reduced])
  const around = useAnimatedStyle(() => ({
    opacity: arc.value,
    transform: [{ translateY: (1 - arc.value) * 16 }],
  }))
  const settle = useAnimatedStyle(() => ({
    opacity: plate.value,
    transform: [{ translateY: (1 - plate.value) * 22 }, { scale: 0.86 + plate.value * 0.14 }],
  }))
  const { art } = theme
  if (!art) return <>{children}</>
  return (
    <View style={styles.halo} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Animated.View style={[StyleSheet.absoluteFill, around]}>
        <Svg width={HALO.width} height={HALO.height}>
          <Defs>
            <LinearGradient id={id("ring")} x1="0" y1="0" x2="0" y2="1">
              <Stop offset={0} stopColor={art.rim} stopOpacity={0.9 * art.rimOpacity} />
              <Stop offset={0.62} stopColor={art.glow} stopOpacity={0} />
            </LinearGradient>
            <RadialGradient id={id("light")} cx="0.5" cy="0.5" r="0.5">
              <Stop offset={0} stopColor={art.glow} stopOpacity={0.42 * art.haze} />
              <Stop offset={1} stopColor={art.glow} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect width={HALO.width} height={HALO.height} fill={`url(#${id("light")})`} />
          {[46, 72, 98].map((reach, at) => (
            <Circle
              key={reach}
              cx={HALO.width / 2}
              cy={104}
              r={reach}
              fill="none"
              stroke={`url(#${id("ring")})`}
              strokeWidth={1.5}
              strokeOpacity={[1, 0.6, 0.32][at]}
            />
          ))}
        </Svg>
      </Animated.View>
      <Animated.View
        style={[styles.token, { backgroundColor: art.plates[tone].back, boxShadow: art.lift }, settle]}
      >
        {children}
      </Animated.View>
    </View>
  )
}

export const inkOf = (theme: Theme, tone: PlateTone) => theme.art?.plates[tone].ink ?? theme.muted

const styles = StyleSheet.create({
  sky: { position: "absolute", top: 0, start: 0, end: 0 },
  plate: { alignItems: "center", justifyContent: "center" },
  halo: { width: HALO.width, height: HALO.height, alignItems: "center", justifyContent: "center" },
  token: { width: 68, height: 68, borderRadius: 21, alignItems: "center", justifyContent: "center" },
})
