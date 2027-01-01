import { SquarePen } from "lucide-react-native"
import { useEffect } from "react"
import { StyleSheet } from "react-native"
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated"
import { elevation, size, Tap, Txt, useLook } from "../../ui"
import { timing } from "../../ui/motion"

const LABEL = 84

export function Fab({ open, onPress }: { open: boolean; onPress: () => void }) {
  const { theme, reduced } = useLook()
  const shown = useSharedValue(open ? 1 : 0)
  useEffect(() => {
    shown.value = withTiming(open ? 1 : 0, timing("emphasis", reduced, "enter"))
  }, [open, reduced, shown])
  const label = useAnimatedStyle(() => ({ width: shown.value * LABEL, opacity: shown.value }))
  const { art } = theme
  return (
    <Tap
      outer={styles.place}
      depth={0.94}
      accessibilityRole="button"
      accessibilityLabel="New chat"
      onPress={onPress}
      testID="Home.new"
      style={({ pressed }) => [
        styles.fab,
        { backgroundColor: theme.action },
        !!art && { borderRadius: 28, paddingHorizontal: 18, boxShadow: art.raise },
        pressed && styles.dim,
      ]}
    >
      <SquarePen size={size.icon} color={theme.onAction} />
      <Animated.View style={[styles.label, label]}>
        <Txt as="button" tone="onAction" numberOfLines={1} cap={1.2} style={styles.text}>
          New chat
        </Txt>
      </Animated.View>
    </Tap>
  )
}

const styles = StyleSheet.create({
  place: { position: "absolute", end: size.page, bottom: size.page },
  fab: {
    height: 56,
    minWidth: 56,
    paddingHorizontal: 16,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    elevation: elevation.floating,
    boxShadow: "0 2px 6px rgba(0, 0, 0, 0.24)",
  },
  dim: { opacity: 0.88 },
  label: { overflow: "hidden" },
  text: { width: LABEL, paddingStart: 12, fontSize: 15 },
})
