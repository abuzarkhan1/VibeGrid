import { useState } from "react"
import { Modal, Pressable, StyleSheet, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useStore } from "zustand"
import { space, Txt, useLook } from "../ui"
import type { FakeHost } from "./fakeHost"
import { Playground } from "./Playground"

export function DemoBar({ host }: { host: FakeHost }) {
  const { theme } = useLook()
  const insets = useSafeAreaInsets()
  const calls = useStore(host.counter, view => view.calls)
  const [open, setOpen] = useState(false)
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open the demo tools"
        onPress={() => setOpen(true)}
        style={[styles.bar, { backgroundColor: theme.notice, paddingBottom: insets.bottom }]}
        testID="Demo.bar"
      >
        <Txt as="caption" tone="attention" maxFontSizeMultiplier={1.2}>
          Demo data
        </Txt>
        <Txt as="caption" tone="attention" maxFontSizeMultiplier={1.2}>
          {`Desktop calls ${calls}`}
        </Txt>
      </Pressable>
      <Modal visible={open} onRequestClose={() => setOpen(false)}>
        <View style={styles.fill}>
          <Playground host={host} onClose={() => setOpen(false)} />
        </View>
      </Modal>
    </>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: { flexDirection: "row", justifyContent: "center", gap: space.lg, paddingVertical: 2 },
})
