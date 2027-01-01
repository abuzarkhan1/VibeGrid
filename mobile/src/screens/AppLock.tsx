import { Fingerprint } from "lucide-react-native"
import { useEffect } from "react"
import { StyleSheet, useWindowDimensions, View } from "react-native"
import { useApp, useLock } from "../app/context"
import { Button, Mark, Sky, space, Txt, useBack, useLook } from "../ui"

export function AppLock() {
  const app = useApp()
  const lock = useLock()
  const { theme } = useLook()
  const { height } = useWindowDimensions()

  useBack(() => false)
  useEffect(() => {
    void app.lock.unlock()
  }, [app])

  const text =
    lock.result === "locked_out"
      ? "Too many tries. Wait a moment."
      : lock.result === "unavailable"
      ? "Android can not check your screen lock right now."
      : "Fingerprint, face or screen lock"
  return (
    <View
      style={[styles.fill, { backgroundColor: theme.canvas }]}
      testID="Screen.26"
      accessibilityViewIsModal
    >
      <Sky height={height} horizon={0.7} />
      <View>
        <Mark />
      </View>
      <Txt as="title" accessibilityRole="header">
        VibeGrid is locked
      </Txt>
      <Txt tone="muted" center accessibilityLiveRegion="polite">
        {text}
      </Txt>
      <Button
        label="Unlock"
        icon={Fingerprint}
        kind="primary"
        busy={lock.asking}
        onPress={() => void app.lock.unlock()}
      />
    </View>
  )
}

export function Cover() {
  const { theme } = useLook()
  return (
    <View style={[StyleSheet.absoluteFill, styles.fill, { backgroundColor: theme.canvas }]}>
      <Mark />
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, padding: space.xxl },
})
