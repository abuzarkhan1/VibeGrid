import { Laptop } from "lucide-react-native"
import { useEffect, useRef, useState } from "react"
import { StyleSheet, View } from "react-native"
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"
import { useStore } from "zustand"
import { explain } from "../api/errors"
import { useApp, usePorts, useShield } from "../app/context"
import { useNav } from "../navigation/routes"
import { appear, Banner, Button, Pulse, radius, rise, Screen, space, Txt, useBack, useLook } from "../ui"

function Fuse({ until }: { until: number }) {
  const { theme, reduced } = useLook()
  const { clock } = usePorts()
  const left = Math.max(0, until - clock.now())
  const whole = useRef(Math.max(1, left)).current
  const burnt = useSharedValue(1)
  useEffect(() => {
    if (!reduced) burnt.value = withTiming(0, { duration: whole, easing: Easing.linear })
    return () => cancelAnimation(burnt)
  }, [burnt, reduced, whole])
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: burnt.value }] }))
  const seconds = Math.ceil(left / 1000)
  return (
    <View style={styles.fuse}>
      <View style={[styles.rail, { backgroundColor: theme.raised }]}>
        <Animated.View
          style={[
            styles.burn,
            { backgroundColor: theme.signal },
            reduced ? { width: `${(left / whole) * 100}%` } : style,
          ]}
        />
      </View>
      <Txt as="meta" tone="muted" center style={styles.digits} accessibilityLiveRegion="none">
        {`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}
      </Txt>
    </View>
  )
}

export function PairStatus() {
  const nav = useNav()
  const app = useApp()
  const { theme, reduced } = useLook()
  const state = useStore(app.pairing.store, view => view.state)
  const [, tick] = useState(0)

  useEffect(() => {
    const timer = setInterval(() => tick(value => value + 1), 1000)
    return () => clearInterval(timer)
  }, [])
  useShield()

  const waiting = state.step === "contacting" || state.step === "waiting" || state.step === "verifying"
  const leave = () => {
    if (waiting) void app.pairing.cancel()
    nav.goBack()
  }
  useBack(() => {
    leave()
    return true
  })

  const message = {
    denied: ["This phone was not allowed", "It was rejected on your computer. Make a new code to try again."],
    cancelled: ["Pairing was cancelled", "Make a new code when you are ready."],
    expired: ["The code expired", "Make a new one on your computer."],
  } as const

  return (
    <Screen
      title="Pair this phone"
      onBack={leave}
      padded
      testID="Screen.05"
      footer={
        waiting ? (
          <Button label="Cancel" onPress={leave} />
        ) : (
          <Button label="Go back" kind="primary" onPress={leave} />
        )
      }
    >
      {state.step === "contacting" || state.step === "verifying" ? (
        <Animated.View key={state.step} entering={appear(reduced)} style={styles.stage}>
          <Pulse size={44} color={theme.signal} />
          <Txt as="section" center accessibilityLiveRegion="polite">
            {state.step === "contacting" ? "Finding your computer" : "Allowed. Connecting"}
          </Txt>
        </Animated.View>
      ) : null}
      {state.step === "waiting" ? (
        <View style={styles.stage}>
          <Animated.View entering={rise(reduced)} style={styles.ask}>
            <Txt as="large" center accessibilityRole="header">
              Same words on your computer?
            </Txt>
            <Txt tone="muted" center>
              {`Then allow this phone on ${state.started.hostName}.`}
            </Txt>
          </Animated.View>
          <View
            style={styles.words}
            accessible
            accessibilityLabel={`Words: ${state.started.words.join(", ")}`}
          >
            {state.started.words.map((word, at) => (
              <Animated.View
                key={`${at}-${word}`}
                entering={rise(reduced, at + 2)}
                style={[styles.word, { backgroundColor: theme.raised }]}
              >
                <Txt as="title" strong center numberOfLines={1}>
                  {word}
                </Txt>
              </Animated.View>
            ))}
          </View>
          <Fuse until={state.started.expiresAt} />
        </View>
      ) : null}
      {state.step === "denied" || state.step === "cancelled" || state.step === "expired" ? (
        <Banner tone="attention" title={message[state.step][0]} detail={message[state.step][1]} />
      ) : null}
      {state.step === "failed" ? (
        <>
          <Banner
            tone="danger"
            title={explain(state.code)}
            detail={
              state.retryAfterMs ? `Try again in ${Math.ceil(state.retryAfterMs / 1000)} seconds.` : undefined
            }
          />
          <Button label="Find the problem" icon={Laptop} onPress={() => nav.navigate("Troubleshoot")} />
        </>
      ) : null}
      {state.step === "idle" ? <Txt tone="muted">Scan a code to begin.</Txt> : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  stage: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: space.xxl },
  ask: { alignItems: "center", gap: space.xs },
  words: { flexDirection: "row", flexWrap: "wrap", gap: space.md, maxWidth: 400 },
  word: {
    flexGrow: 1,
    flexBasis: "45%",
    borderRadius: radius.card,
    paddingHorizontal: space.md,
    minHeight: 72,
    justifyContent: "center",
  },
  fuse: { width: 160, gap: space.sm },
  rail: { height: 4, borderRadius: radius.pill, overflow: "hidden" },
  burn: { height: "100%", borderRadius: radius.pill, transformOrigin: "left" },
  digits: { fontVariant: ["tabular-nums"] },
})
