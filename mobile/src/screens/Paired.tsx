import { useCallback, useEffect } from "react"
import { AccessibilityInfo, Pressable, StyleSheet } from "react-native"
import Animated from "react-native-reanimated"
import { useStore } from "zustand"
import { useApp } from "../app/context"
import { rise, space, Tick, Txt, useFeedback, useLook, vanish } from "../ui"

const STAY = 2000

export function Paired() {
  const app = useApp()
  const name = useStore(app.pairing.store, view =>
    view.state.step === "paired" ? view.state.host.name : null,
  )
  return name === null ? null : <Moment name={name} />
}

function Moment({ name }: { name: string }) {
  const app = useApp()
  const { theme, reduced } = useLook()
  const feedback = useFeedback()
  const finish = useCallback(() => {
    app.prefs.set({ setupStep: "welcome" })
    app.pairing.reset()
  }, [app])
  useEffect(() => {
    feedback.confirm()
    AccessibilityInfo.announceForAccessibility(`Connected to ${name}`)
    const timer = setTimeout(finish, STAY)
    return () => clearTimeout(timer)
  }, [feedback, finish, name])
  return (
    <Animated.View
      exiting={vanish(reduced)}
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.canvas }]}
      testID="Paired"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Connected to ${name}. Continue`}
        onPress={finish}
        style={styles.fill}
      >
        <Tick size={96} />
        <Animated.View entering={rise(reduced, 7)} style={styles.words}>
          <Txt as="large" center>
            Connected
          </Txt>
          <Txt tone="muted" center>
            {name}
          </Txt>
        </Animated.View>
      </Pressable>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.xxl, padding: space.xxl },
  words: { alignItems: "center", gap: space.xs },
})
