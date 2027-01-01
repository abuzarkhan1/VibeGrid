import { ArrowDownToLine, PackageCheck, X } from "lucide-react-native"
import { StyleSheet, View } from "react-native"
import Animated from "react-native-reanimated"
import { useUpdates } from "../../app/useUpdates"
import { useNav } from "../../navigation/routes"
import { Chevron, drop, IconButton, radius, size, space, Tap, Txt, useLook, vanish } from "../../ui"
import { bytes } from "../files/text"

export function UpdateStrip() {
  const nav = useNav()
  const { theme, reduced } = useLook()
  const { updates, offer, hidden, step, received } = useUpdates()
  const moving = step === "downloading" || step === "verifying"
  if (!offer || (hidden === offer.versionCode && !moving)) return null
  const ready = step === "ready" || step === "allow" || step === "installing"
  const part = Math.min(1, received / offer.bytes)
  const title = moving ? "Downloading the update" : ready ? "Update ready to install" : "Update available"
  const detail = moving ? `${Math.round(part * 100)}%` : `VibeGrid ${offer.version} · ${bytes(offer.bytes)}`
  const Icon = ready ? PackageCheck : ArrowDownToLine
  return (
    <Animated.View
      entering={drop(reduced)}
      exiting={vanish(reduced)}
      style={[styles.strip, { backgroundColor: theme.card }]}
    >
      <Tap
        outer={styles.grow}
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${detail}`}
        onPress={() => nav.navigate("Updates")}
        style={styles.press}
        testID="UpdateStrip"
      >
        <Icon size={size.inline} color={theme.link} />
        <View style={styles.grow}>
          <Txt as="label" strong>
            {title}
          </Txt>
          <Txt as="meta" tone="muted">
            {detail}
          </Txt>
        </View>
        {moving ? <Chevron /> : null}
      </Tap>
      {moving ? null : (
        <IconButton
          icon={X}
          label="Hide this update"
          tone="muted"
          onPress={() => updates.hide()}
          testID="UpdateStrip.hide"
        />
      )}
      {moving ? (
        <View style={[styles.bar, { backgroundColor: theme.signal, width: `${part * 100}%` }]} />
      ) : null}
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: size.page,
    marginVertical: space.sm,
    borderRadius: radius.card,
    overflow: "hidden",
  },
  grow: { flex: 1 },
  press: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: size.touch,
    paddingHorizontal: size.gutter,
    paddingVertical: space.md,
  },
  bar: { position: "absolute", left: 0, bottom: 0, height: 2 },
})
