import { Archive } from "lucide-react-native"
import { type ReactNode, useRef } from "react"
import { Pressable, StyleSheet } from "react-native"
import Swipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable"
import Animated, { type SharedValue, useAnimatedStyle } from "react-native-reanimated"
import { radius, Txt, useLook } from "../../ui"

const REACH = 92

function Slide({ shift, children }: { shift: SharedValue<number>; children: ReactNode }) {
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: Math.max(0, shift.value + REACH) }] }))
  return <Animated.View style={[styles.wrap, style]}>{children}</Animated.View>
}

export function SwipeRow({
  enabled,
  onArchive,
  children,
}: {
  enabled: boolean
  onArchive: () => void
  children: ReactNode
}) {
  const { theme } = useLook()
  const row = useRef<SwipeableMethods>(null)
  if (!enabled) return children
  return (
    <Swipeable
      ref={row}
      friction={1.5}
      rightThreshold={48}
      overshootRight={false}
      renderRightActions={(_, shift) => (
        <Slide shift={shift}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Archive"
            onPress={() => {
              row.current?.close()
              onArchive()
            }}
            style={[styles.action, { backgroundColor: theme.signal }]}
          >
            <Archive size={20} color={theme.onAction} />
            <Txt as="caption" medium tone="onAction">
              Archive
            </Txt>
          </Pressable>
        </Slide>
      )}
    >
      {children}
    </Swipeable>
  )
}

const styles = StyleSheet.create({
  wrap: { paddingVertical: 2, paddingEnd: 8 },
  action: {
    flex: 1,
    width: 84,
    borderRadius: radius.card,
    alignItems: "center",
    justifyContent: "center",
    gap: 3.5,
  },
})
