import { Check } from "lucide-react-native"
import { type ReactNode, useEffect, useId } from "react"
import { StyleSheet, useColorScheme, View } from "react-native"
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated"
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, Rect, Stop } from "react-native-svg"
import type { Preferences } from "../../state/preferences"
import { radius, size, space, Tap, Txt, useFeedback, useLook } from "../../ui"
import { spring } from "../../ui/motion"
import { isSignature, resolveTheme, type ThemeChoice } from "../../ui/themes/presets"
import type { Theme } from "../../ui/tokens"

export type ThemeOption = { value: ThemeChoice; label: string; detail?: string }

const TALL = 96

function Scene({ theme, width }: { theme: Theme; width: number }) {
  const id = useId().replace(/\W/g, "")
  const { art } = theme
  const middle = width / 2
  return (
    <G>
      <Defs>
        <LinearGradient id={`sky${id}`} x1="0" y1="0" x2="0" y2="1">
          {(art?.sky ?? []).map(stop => (
            <Stop key={stop.at} offset={stop.at} stopColor={stop.color} stopOpacity={stop.opacity} />
          ))}
        </LinearGradient>
      </Defs>
      <Rect width={width} height={TALL} fill={theme.canvas} />
      {art ? (
        <>
          <Rect width={width} height={74} fill={`url(#sky${id})`} />
          {(art.haze ? [12, 5] : []).map(wide => (
            <Circle
              key={wide}
              cx={middle}
              cy={54 + width}
              r={width}
              fill="none"
              stroke={art.glow}
              strokeOpacity={0.2}
              strokeWidth={wide}
            />
          ))}
          <Circle
            cx={middle}
            cy={54 + width}
            r={width}
            fill={theme.canvas}
            stroke={art.rim}
            strokeOpacity={art.rimOpacity}
            strokeWidth={1.4}
          />
        </>
      ) : null}
      <Rect
        x={middle - 44}
        y={40}
        width={88}
        height={34}
        rx={11}
        fill={theme.composer}
        stroke={theme.inputLine}
      />
      <Rect x={middle - 34} y={50} width={38} height={4} rx={2} fill={theme.muted} fillOpacity={0.6} />
      <Circle cx={middle + 32} cy={62} r={7} fill={theme.action} />
      <Rect x={middle - 26} y={22} width={52} height={6} rx={3} fill={theme.text} fillOpacity={0.9} />
    </G>
  )
}

function Mark({ on }: { on: boolean }) {
  const { theme, reduced } = useLook()
  const shown = useSharedValue(on ? 1 : 0)
  useEffect(() => {
    shown.value = reduced ? Number(on) : withSpring(on ? 1 : 0, spring.feedback)
  }, [on, reduced, shown])
  const style = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ scale: shown.value }] }))
  return (
    <View style={[styles.ring, { borderColor: on ? theme.signal : theme.edge }]}>
      <Animated.View style={[styles.tick, { backgroundColor: theme.signal }, style]}>
        <Check size={13} strokeWidth={3} color={theme.canvas} />
      </Animated.View>
    </View>
  )
}

function Tile({
  option,
  on,
  wide,
  onPress,
  children,
}: {
  option: ThemeOption
  on: boolean
  wide?: boolean
  onPress: () => void
  children: ReactNode
}) {
  const { theme } = useLook()
  return (
    <Tap
      outer={wide ? styles.wide : styles.half}
      accessibilityRole="radio"
      accessibilityLabel={option.label}
      accessibilityHint={option.detail}
      accessibilityState={{ checked: on }}
      onPress={onPress}
      testID={`Theme.${option.value}`}
      style={[styles.tile, { backgroundColor: theme.card, borderColor: on ? theme.signal : theme.line }]}
    >
      <View style={styles.scene}>{children}</View>
      <View style={styles.name}>
        <View style={styles.words}>
          <Txt as="label" medium numberOfLines={2}>
            {option.label}
          </Txt>
          {option.detail ? (
            <Txt as="caption" tone="muted" numberOfLines={2}>
              {option.detail}
            </Txt>
          ) : null}
        </View>
        <Mark on={on} />
      </View>
    </Tap>
  )
}

export function ThemeTiles({
  options,
  value,
  onChange,
  prefs,
}: {
  options: ThemeOption[]
  value: ThemeChoice
  onChange: (value: ThemeChoice) => void
  prefs: Pick<Preferences, "themes" | "desktopTheme">
}) {
  const systemDark = useColorScheme() !== "light"
  const feedback = useFeedback()
  const id = useId().replace(/\W/g, "")
  const show = (choice: ThemeChoice, dark = systemDark) =>
    resolveTheme({
      choice,
      systemDark: dark,
      strong: false,
      saved: prefs.themes,
      desktop: prefs.desktopTheme,
      system: null,
    })
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Theme" style={styles.grid}>
      {options.map(option => {
        const signature = isSignature(option.value)
        const split = signature || option.value === "system"
        const width = signature ? 320 : 156
        return (
          <Tile
            key={option.value}
            option={option}
            wide={signature}
            on={signature ? isSignature(value) : value === option.value}
            onPress={() => {
              feedback.select()
              if (!signature || !isSignature(value)) onChange(option.value)
            }}
          >
            <Svg
              width="100%"
              height={TALL}
              viewBox={`0 0 ${width} ${TALL}`}
              preserveAspectRatio="xMidYMid slice"
            >
              <Defs>
                <ClipPath id={`half${id}${width}`}>
                  <Rect x={width / 2} width={width / 2} height={TALL} />
                </ClipPath>
              </Defs>
              <Scene theme={show(option.value, split ? false : systemDark)} width={width} />
              {split ? (
                <G clipPath={`url(#half${id}${width})`}>
                  <Scene theme={show(option.value, true)} width={width} />
                </G>
              ) : null}
            </Svg>
          </Tile>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  wide: { width: "100%" },
  half: { flexGrow: 1, flexBasis: "46%" },
  tile: { borderWidth: 1.5, borderRadius: radius.card, overflow: "hidden" },
  scene: { height: TALL, overflow: "hidden" },
  name: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    minHeight: size.touch,
    paddingHorizontal: size.gutter,
    paddingVertical: space.sm,
  },
  words: { flex: 1 },
  ring: {
    width: 22,
    height: 22,
    borderWidth: 1.5,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  tick: {
    position: "absolute",
    width: 22,
    height: 22,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
})
