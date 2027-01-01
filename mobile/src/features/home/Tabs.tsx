import { useEffect, useState } from "react"
import { I18nManager, Pressable, StyleSheet, View } from "react-native"
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated"
import { radius, size, space, Txt, useLook } from "../../ui"
import { mix } from "../../ui/color"
import { spring } from "../../ui/motion"

const WAY = I18nManager.isRTL ? -1 : 1

export function Segments<Value extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: Value
  options: { value: Value; label: string }[]
  onChange: (value: Value) => void
  label: string
}) {
  const { theme, reduced } = useLook()
  const [width, setWidth] = useState(0)
  const index = Math.max(
    0,
    options.findIndex(option => option.value === value),
  )
  const at = useSharedValue(index)
  const step = width ? (width - 6) / options.length : 0
  useEffect(() => {
    at.value = reduced ? index : withSpring(index, spring.slide)
  }, [at, index, reduced])
  const thumb = useAnimatedStyle(() => ({ transform: [{ translateX: at.value * step * WAY }] }))
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={label}
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
      style={[styles.track, { backgroundColor: theme.raised }]}
    >
      {step ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.thumb,
            {
              width: step,
              backgroundColor: theme.dark ? mix(theme.raised, theme.text, 0.16) : theme.surface,
            },
            thumb,
          ]}
        />
      ) : null}
      {options.map(option => {
        const on = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            hitSlop={{ top: 6, bottom: 6 }}
            onPress={() => onChange(option.value)}
            style={styles.tab}
          >
            <Txt as="label" medium={!on} strong={on} tone={on ? "text" : "muted"} numberOfLines={1}>
              {option.label}
            </Txt>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  track: {
    flexDirection: "row",
    minHeight: 40,
    padding: 3,
    borderRadius: radius.pill,
    marginHorizontal: size.page,
    marginVertical: space.sm,
  },
  thumb: { position: "absolute", top: 3, bottom: 3, start: 3, borderRadius: radius.pill },
  tab: {
    flex: 1,
    minHeight: 34,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
})
