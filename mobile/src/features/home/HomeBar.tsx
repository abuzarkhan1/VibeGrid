import { useIsFocused } from "@react-navigation/native"
import { ArrowLeft, ListFilter, Search, X } from "lucide-react-native"
import { type ComponentRef, useEffect, useRef } from "react"
import { Pressable, StyleSheet, TextInput, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { displayName } from "../../api/hosts"
import { useHosts, useSession, useStatus } from "../../app/context"
import { IconButton, Mark, radius, rtl, size, Txt, useBack, useLook } from "../../ui"
import { scaled } from "../../ui/typography"

export function HomeBar({
  text,
  searching,
  filtered,
  onSearch,
  onText,
  onFilter,
  onHost,
}: {
  text: string
  searching: boolean
  filtered: boolean
  onSearch: (open: boolean) => void
  onText: (text: string) => void
  onFilter: () => void
  onHost: () => void
}) {
  const { theme, scale } = useLook()
  const insets = useSafeAreaInsets()
  const status = useStatus()
  const { hosts } = useHosts()
  const name = displayName(useSession().host, hosts)
  const focused = useIsFocused()
  const input = useRef<ComponentRef<typeof TextInput>>(null)
  const state = status?.label ?? "Connecting"
  useBack(() => {
    onSearch(false)
    return true
  }, searching && focused)
  useEffect(() => {
    if (searching) input.current?.focus()
  }, [searching])
  return (
    <View
      style={[
        styles.bar,
        { paddingTop: Math.max(insets.top, 12), backgroundColor: theme.art ? "transparent" : theme.header },
      ]}
    >
      {searching ? (
        <View style={styles.row}>
          <View style={rtl.flip}>
            <IconButton icon={ArrowLeft} label="Close search" onPress={() => onSearch(false)} />
          </View>
          <View style={[styles.field, { backgroundColor: theme.surface, borderColor: theme.inputLine }]}>
            <Search size={18} color={theme.muted} />
            <TextInput
              ref={input}
              accessibilityLabel="Search chats"
              placeholder="Search chats"
              placeholderTextColor={theme.muted}
              selectionColor={theme.signal}
              cursorColor={theme.signal}
              value={text}
              onChangeText={onText}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
              style={[scaled("body", scale), styles.input, { color: theme.text }]}
              testID="Home.search"
            />
            {text ? (
              <IconButton small icon={X} label="Clear search" tone="muted" onPress={() => onText("")} />
            ) : null}
          </View>
        </View>
      ) : (
        <View style={styles.row}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${name}, ${state}`}
            accessibilityHint="Switch computer or see the connection"
            onPress={onHost}
            style={styles.brand}
            testID="Home.host"
          >
            <Mark size={28} />
            <View style={styles.names}>
              <Txt as="title" medium numberOfLines={1} accessibilityRole="header">
                VibeGrid
              </Txt>
            </View>
            {status?.good ? null : (
              <Txt as="meta" medium tone="muted" numberOfLines={1} style={styles.names}>
                {state}
              </Txt>
            )}
          </Pressable>
          <IconButton icon={Search} label="Search" onPress={() => onSearch(true)} />
          <IconButton icon={ListFilter} label="Filter chats" selected={filtered} onPress={onFilter} />
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { paddingBottom: 7, paddingHorizontal: size.bar },
  row: { flexDirection: "row", alignItems: "center", minHeight: size.header, gap: 3.5 },
  brand: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: size.touch,
    paddingStart: 12,
  },
  names: { flexShrink: 1 },
  field: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: size.touch,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    marginEnd: 12,
  },
  input: { flex: 1, paddingVertical: 0 },
})
