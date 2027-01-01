import { Component, type ReactNode } from "react"
import { StyleSheet, View } from "react-native"
import type { EventLog } from "../api/log"
import { Button, size, space, Txt, useLook } from "../ui"

function Failed({ onRetry }: { onRetry: () => void }) {
  const { theme } = useLook()
  return (
    <View style={[styles.fill, { backgroundColor: theme.canvas }]} testID="Boundary">
      <Txt as="title" center accessibilityRole="header">
        This screen stopped working
      </Txt>
      <Txt tone="muted" center>
        Your drafts are saved. Open the screen again to go on. If it happens again, share a problem report
        from Help.
      </Txt>
      <Button label="Open it again" kind="primary" onPress={onRetry} />
    </View>
  )
}

export class Boundary extends Component<{ log: EventLog; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override componentDidCatch() {
    this.props.log.add("error", "screen_failed")
  }

  override render() {
    return this.state.failed ? (
      <Failed onRetry={() => this.setState({ failed: false })} />
    ) : (
      this.props.children
    )
  }
}

const styles = StyleSheet.create({
  fill: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, padding: size.gutter * 2 },
})
