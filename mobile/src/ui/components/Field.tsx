import { type ComponentRef, type Ref, useState } from "react"
import { StyleSheet, TextInput, type TextInputProps, View } from "react-native"
import { useLook } from "../theme"
import { radius, size, space } from "../tokens"
import { scaled } from "../typography"
import { Txt } from "./Text"

export function Field({
  label,
  help,
  error,
  code,
  ref,
  style,
  ...rest
}: TextInputProps & {
  label: string
  help?: string
  error?: string | null
  code?: boolean
  ref?: Ref<ComponentRef<typeof TextInput>>
}) {
  const { theme, scale } = useLook()
  const [focused, setFocused] = useState(false)
  return (
    <View style={styles.field}>
      <Txt as="label" medium tone="muted" style={styles.name}>
        {label}
      </Txt>
      <TextInput
        ref={ref}
        accessibilityLabel={label}
        accessibilityHint={error ?? help}
        placeholderTextColor={theme.muted}
        selectionColor={theme.signal}
        cursorColor={theme.signal}
        maxFontSizeMultiplier={2}
        {...rest}
        onFocus={event => {
          setFocused(true)
          rest.onFocus?.(event)
        }}
        onBlur={event => {
          setFocused(false)
          rest.onBlur?.(event)
        }}
        style={[
          scaled(code ? "code" : "body", scale),
          styles.input,
          rest.multiline && styles.multiline,
          {
            color: theme.text,
            backgroundColor: theme.surface,
            borderColor: error ? theme.danger : focused ? theme.signal : theme.inputLine,
          },
          style,
        ]}
      />
      {error ? (
        <Txt as="caption" tone="danger" accessibilityLiveRegion="polite">
          {error}
        </Txt>
      ) : help ? (
        <Txt as="caption" tone="muted">
          {help}
        </Txt>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  field: { gap: space.sm },
  name: { paddingHorizontal: space.xs },
  input: {
    minHeight: size.touch,
    borderRadius: radius.control,
    borderWidth: 1,
    paddingHorizontal: 12.25,
    paddingVertical: space.md,
    textAlignVertical: "center",
  },
  multiline: { textAlignVertical: "top", minHeight: 120 },
})
