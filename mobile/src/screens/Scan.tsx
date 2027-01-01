import { useFocusEffect } from "@react-navigation/native"
import { Flashlight, FlashlightOff, Keyboard, QrCode } from "lucide-react-native"
import { useCallback, useEffect, useRef, useState } from "react"
import { AppState, StyleSheet, View } from "react-native"
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated"
import { type InviteProblem, parseInvite } from "../api/pairing"
import { useApp, usePorts, useShield } from "../app/context"
import { Scanner } from "../native/Scanner"
import { useNav } from "../navigation/routes"
import { easing } from "../ui/motion"
import { FIXED } from "../ui/tokens"
import {
  Banner,
  Button,
  Empty,
  IconButton,
  pop,
  radius,
  Screen,
  space,
  Trail,
  Txt,
  useFeedback,
  useLook,
} from "../ui"

const PROBLEMS: Record<InviteProblem, string> = {
  not_vibegrid: "That is not a VibeGrid code.",
  newer_version: "Update this app first. The code is from a newer VibeGrid.",
  bad_address: "This app does not trust the address in that code.",
}

const FRAME = 240
const CORNERS = [
  { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: radius.card },
  { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: radius.card },
  { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: radius.card },
  { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: radius.card },
] as const

function Finder() {
  const { theme, reduced } = useLook()
  const sweep = useSharedValue(0)
  useEffect(() => {
    if (reduced) return
    sweep.value = withRepeat(withTiming(1, { duration: 1800, easing: easing.standard }), -1, true)
    return () => cancelAnimation(sweep)
  }, [reduced, sweep])
  const line = useAnimatedStyle(() => ({ transform: [{ translateY: 20 + sweep.value * (FRAME - 42) }] }))
  return (
    <Animated.View entering={pop(reduced)} style={styles.frame}>
      {CORNERS.map((corner, at) => (
        <View key={at} style={[styles.corner, corner, { borderColor: FIXED.white }]} />
      ))}
      {reduced ? null : <Animated.View style={[styles.sweep, { backgroundColor: theme.signal }, line]} />}
    </Animated.View>
  )
}

export function Scan() {
  const nav = useNav()
  const app = useApp()
  const { theme } = useLook()
  const { permit, openSettings } = usePorts()
  const feedback = useFeedback()
  const [allowed, setAllowed] = useState<"ask" | "yes" | "no" | "blocked">("ask")
  const [torch, setTorch] = useState(false)
  const [focused, setFocused] = useState(false)
  const [awake, setAwake] = useState(true)
  useShield(focused)
  const [problem, setProblem] = useState<string | null>(null)
  const done = useRef(false)

  useFocusEffect(
    useCallback(() => {
      done.current = false
      setFocused(true)
      return () => {
        setFocused(false)
        setTorch(false)
      }
    }, []),
  )
  useEffect(() => {
    const watch = AppState.addEventListener("change", state => setAwake(state === "active"))
    return () => watch.remove()
  }, [])

  const start = async () => {
    const answer = await permit("camera")
    setAllowed(answer === "granted" ? "yes" : answer === "blocked" ? "blocked" : "no")
  }

  const scanned = (value: string) => {
    if (done.current) return
    const invite = parseInvite(value)
    if (typeof invite === "string") {
      setProblem(PROBLEMS[invite])
      return
    }
    done.current = true
    feedback.select()
    setProblem(null)
    void app.pairing.start(invite)
    nav.navigate("PairStatus")
  }

  return (
    <Screen
      title="Scan the code"
      onBack={nav.canGoBack() ? () => nav.goBack() : undefined}
      scroll={false}
      testID="Screen.03"
      footer={
        <Button
          label="Enter the code instead"
          icon={Keyboard}
          onPress={() => nav.navigate("ManualPair")}
          testID="Scan.manual"
        />
      }
    >
      {allowed === "yes" ? (
        <View style={styles.fill}>
          <Scanner
            style={styles.fill}
            active={focused && awake}
            torch={torch}
            onScanned={scanned}
            onTrouble={() => setProblem("The camera could not start. Enter the code instead.")}
          />
          <View pointerEvents="none" style={styles.center}>
            <Finder />
          </View>
          <View style={[styles.bar, { backgroundColor: theme.canvas }]}>
            <Txt as="label" style={styles.fill}>
              Point at the code on your computer
            </Txt>
            <IconButton
              icon={torch ? FlashlightOff : Flashlight}
              label={torch ? "Turn off the light" : "Turn on the light"}
              selected={torch}
              onPress={() => setTorch(!torch)}
            />
          </View>
        </View>
      ) : (
        <Empty
          icon={QrCode}
          title="Open the code on your computer"
          action={allowed === "blocked" ? "Open Android settings" : "Use the camera"}
          onAction={() => {
            if (allowed !== "blocked") return void start()
            setAllowed("ask")
            void openSettings().catch(() => setProblem("Android settings could not open."))
          }}
        >
          <Trail steps={["Settings", "Mobile", "Pair a phone"]} />
        </Empty>
      )}
      {allowed === "no" || allowed === "blocked" ? (
        <Banner
          tone="attention"
          title="The camera is off"
          detail={
            allowed === "blocked"
              ? "Allow it in Android settings, then come back."
              : "Allow it to scan, or enter the code."
          }
        />
      ) : null}
      {problem ? <Banner tone="danger" title={problem} /> : null}
    </Screen>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  frame: { width: FRAME, height: FRAME },
  corner: { position: "absolute", width: 44, height: 44 },
  sweep: { position: "absolute", top: 0, left: 20, right: 20, height: 2, borderRadius: 1 },
  bar: { flexDirection: "row", alignItems: "center", paddingStart: space.lg, paddingVertical: space.sm },
})
