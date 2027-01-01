import { ArrowDownToLine, type LucideIcon, PackageCheck, ShieldCheck, Smartphone } from "lucide-react-native"
import { useEffect } from "react"
import { StyleSheet, View } from "react-native"
import Animated, { useAnimatedProps, useSharedValue, withTiming } from "react-native-reanimated"
import Svg, { Circle } from "react-native-svg"
import type { Step } from "../../app/updates"
import { appear, Tick, useLook } from "../../ui"
import { easing } from "../../ui/motion"

const SIDE = 88
const ROUND = 2 * Math.PI * 21
const Arc = Animated.createAnimatedComponent(Circle)
const ICONS: Partial<Record<Step, LucideIcon>> = {
  verifying: ShieldCheck,
  ready: PackageCheck,
  installing: Smartphone,
  done: PackageCheck,
}

export function UpdateRing({ step, part, current }: { step: Step; part: number; current: boolean }) {
  const { theme, reduced } = useLook()
  const shown = useSharedValue(part)
  useEffect(() => {
    shown.value = withTiming(part, { duration: reduced ? 0 : 260, easing: easing.standard })
  }, [part, reduced, shown])
  const around = useAnimatedProps(() => ({ strokeDashoffset: ROUND * (1 - shown.value) }))
  if (current) return <Tick size={SIDE} />
  const Icon = ICONS[step] ?? ArrowDownToLine
  return (
    <View style={styles.side} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Svg width={SIDE} height={SIDE} viewBox="0 0 48 48" style={styles.turned}>
        <Circle cx="24" cy="24" r="21" fill={theme.raised} stroke={theme.line} strokeWidth="2.5" />
        {part > 0 ? (
          <Arc
            cx="24"
            cy="24"
            r="21"
            fill="none"
            stroke={theme.signal}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={[ROUND, ROUND]}
            animatedProps={around}
          />
        ) : null}
      </Svg>
      <Animated.View key={step} entering={appear(reduced)} style={[StyleSheet.absoluteFill, styles.middle]}>
        <Icon size={30} strokeWidth={1.75} color={theme.text} />
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  side: { width: SIDE, height: SIDE },
  turned: { transform: [{ rotate: "-90deg" }] },
  middle: { alignItems: "center", justifyContent: "center" },
})
