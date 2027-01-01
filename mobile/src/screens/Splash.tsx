import { StyleSheet, View } from "react-native"
import { useApp } from "../app/context"
import { Button, Mark, size, space, Txt, useLook, useOverlays } from "../ui"

export function Splash() {
  const { theme } = useLook()
  return (
    <View style={[styles.fill, { backgroundColor: theme.canvas }]} testID="Screen.25">
      <Mark size={96} />
    </View>
  )
}

export function Repair() {
  const app = useApp()
  const { theme } = useLook()
  const { confirm } = useOverlays()
  return (
    <View style={[styles.fill, styles.pad, { backgroundColor: theme.canvas }]} testID="Screen.25.repair">
      <Mark />
      <Txt as="title" center accessibilityRole="header">
        This phone needs to be set up again
      </Txt>
      <Txt tone="muted" center>
        The saved keys on this phone can not be read. This can happen after you change the screen lock or
        restore a backup. Your chats are safe on your computer.
      </Txt>
      <Button
        label="Reset this phone"
        kind="primary"
        onPress={async () => {
          const ok = await confirm({
            title: "Reset this phone?",
            body: "Saved computers, drafts and bookmarks on this phone are deleted. Remove this phone on your computer too, in Settings, then Mobile.",
            action: "Reset",
            danger: true,
          })
          if (ok) await app.reset()
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg },
  pad: { padding: size.gutter * 2 },
})
