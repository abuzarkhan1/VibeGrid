import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"
import Animated from "react-native-reanimated"
import type { Session } from "../../api/generated/contract"
import { usePorts } from "../../app/context"
import { Pulse, radius, rise, Txt, useLook, useShown, vanish } from "../../ui"
import { elapsed } from "./blocks"

export function WorkingPill({ session }: { session: Session }) {
  const { clock } = usePorts()
  const { theme, reduced } = useLook()
  const shown = useShown()
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!shown) return
    const timer = setInterval(() => setTick(value => value + 1), 1000)
    return () => clearInterval(timer)
  }, [shown])
  const seconds = session.startedAt ? Math.max(0, Math.floor((clock.now() - session.startedAt) / 1000)) : null
  return (
    <Animated.View
      entering={rise(reduced)}
      exiting={vanish(reduced)}
      pointerEvents="none"
      style={styles.wrap}
    >
      <View style={[styles.pill, { backgroundColor: theme.composer, borderColor: theme.composerLine }]}>
        <Pulse size={14} />
        <Txt as="meta" strong tone="working" style={styles.digits}>
          {seconds === null ? "Working" : `Working ${elapsed(seconds)}`}
        </Txt>
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  wrap: { alignItems: "center", marginTop: -44, height: 44 },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderRadius: radius.pill,
  },
  digits: { fontVariant: ["tabular-nums"] },
})
