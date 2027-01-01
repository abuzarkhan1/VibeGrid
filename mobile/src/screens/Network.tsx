import { Check, ExternalLink, QrCode } from "lucide-react-native"
import { useEffect, useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"
import Animated from "react-native-reanimated"
import { useApp, usePorts } from "../app/context"
import { useNav } from "../navigation/routes"
import { Button, pop, radius, rise, Screen, shuffle, space, Trail, Txt, useLook, useOverlays } from "../ui"

const TAILSCALE = "https://tailscale.com/download"
const HTTPS = "https://tailscale.com/kb/1153/enabling-https"

function Step({
  at,
  title,
  done,
  children,
}: {
  at: number
  title: string
  done?: boolean
  children?: React.ReactNode
}) {
  const { theme, reduced } = useLook()
  return (
    <Animated.View
      entering={rise(reduced, at)}
      layout={shuffle(reduced)}
      style={[styles.step, { backgroundColor: theme.card }]}
    >
      <Animated.View
        key={done ? "done" : "open"}
        entering={done ? pop(reduced) : undefined}
        style={[styles.number, { backgroundColor: done ? theme.positive : theme.prominent }]}
      >
        {done ? (
          <Check size={16} strokeWidth={3} color={theme.canvas} />
        ) : (
          <Txt as="label" strong style={{ color: theme.onProminent }}>
            {at}
          </Txt>
        )}
      </Animated.View>
      <View style={styles.text}>
        <Txt as="section" accessibilityRole="header">
          {title}
        </Txt>
        {children}
      </View>
    </Animated.View>
  )
}

export function Network() {
  const nav = useNav()
  const app = useApp()
  const { device } = usePorts()
  const { toast } = useOverlays()
  const [installed, setInstalled] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void device
      .tailscaleInstalled()
      .then(value => live && setInstalled(value))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [device])
  const open = (url: string) => void device.open(url).catch(() => toast("No browser is available."))
  return (
    <Screen
      title="Connect your devices"
      onBack={nav.canGoBack() ? () => nav.goBack() : undefined}
      padded
      testID="Screen.02"
      footer={
        <>
          <Button
            label="Scan the code"
            icon={QrCode}
            kind="primary"
            onPress={() => {
              app.prefs.set({ setupStep: "scan" })
              nav.navigate("Scan")
            }}
            testID="Network.ready"
          />
          <Button label="Fix a problem" kind="ghost" onPress={() => nav.navigate("Troubleshoot")} />
        </>
      }
    >
      <Step at={1} title={installed ? "Tailscale is on this phone" : "Get Tailscale"} done={!!installed}>
        <Txt tone="muted">Use the same account on your computer.</Txt>
        {installed ? null : (
          <Button label="Get Tailscale" icon={ExternalLink} onPress={() => open(TAILSCALE)} />
        )}
      </Step>
      <Step at={2} title="Show the code on your computer">
        <Trail steps={["Settings", "Mobile", "Pair a phone"]} />
        <Pressable
          accessibilityRole="link"
          hitSlop={14}
          onPress={() => open(HTTPS)}
          style={({ pressed }) => pressed && styles.dim}
        >
          <Txt as="button" tone="action">
            No button there? Turn on HTTPS
          </Txt>
        </Pressable>
      </Step>
      <Step at={3} title="Scan it" />
    </Screen>
  )
}

const styles = StyleSheet.create({
  step: { flexDirection: "row", gap: space.md, borderRadius: radius.group, padding: space.lg },
  number: {
    width: 24,
    height: 24,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  text: { flex: 1, gap: space.md, alignItems: "flex-start" },
  dim: { opacity: 0.6 },
})
