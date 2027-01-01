import { ArrowLeft, type LucideIcon } from "lucide-react-native"
import type { ReactNode } from "react"
import { KeyboardAvoidingView, RefreshControl, ScrollView, StyleSheet, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useLook } from "../theme"
import { size, space } from "../tokens"
import { IconButton } from "./Button"
import { Inset, rtl } from "./Row"
import { Sky } from "./Sky"
import { Txt } from "./Text"

export function Header({
  title,
  subtitle,
  onBack,
  trailing,
  leading,
  plain,
  clear,
}: {
  title: string
  subtitle?: ReactNode
  onBack?: () => void
  trailing?: ReactNode
  leading?: ReactNode
  plain?: boolean
  clear?: boolean
}) {
  const { theme, scale } = useLook()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={[
        styles.header,
        {
          paddingTop: Math.max(insets.top, 12),
          paddingStart: onBack ? size.bar : size.page,
          backgroundColor: clear ? "transparent" : theme.header,
          borderBottomColor: plain || clear ? "transparent" : theme.line,
        },
      ]}
    >
      {onBack ? (
        <View style={rtl.flip}>
          <IconButton icon={ArrowLeft} label="Back" onPress={onBack} testID="Header.back" />
        </View>
      ) : null}
      {leading}
      <View style={[styles.titles, !!leading && !onBack && styles.titleHidden]}>
        <Txt as="title" numberOfLines={scale >= 1.3 ? 2 : 1} accessibilityRole="header">
          {title}
        </Txt>
        {typeof subtitle === "string" ? (
          <Txt as="meta" tone="muted" numberOfLines={1}>
            {subtitle}
          </Txt>
        ) : (
          subtitle
        )}
      </View>
      {trailing}
    </View>
  )
}

export function Screen({
  title,
  subtitle,
  onBack,
  trailing,
  leading,
  children,
  footer,
  bottom,
  scroll = true,
  onRefresh,
  refreshing,
  banner,
  padded,
  testID,
  sky,
}: {
  title: string
  subtitle?: ReactNode
  onBack?: () => void
  trailing?: ReactNode
  leading?: ReactNode
  children?: ReactNode
  footer?: ReactNode
  bottom?: ReactNode
  scroll?: boolean
  onRefresh?: () => void
  refreshing?: boolean
  banner?: ReactNode
  padded?: boolean
  testID?: string
  sky?: ReactNode
}) {
  const { theme } = useLook()
  const insets = useSafeAreaInsets()
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={[styles.screen, { backgroundColor: theme.canvas }]}
      testID={testID}
    >
      {sky ?? <Sky height={onBack ? 190 : 250} />}
      <Header
        title={title}
        subtitle={subtitle}
        onBack={onBack}
        trailing={trailing}
        leading={leading}
        clear={!!theme.art}
      />
      {banner}
      {scroll ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.content,
            padded && styles.padded,
            { paddingBottom: (footer || bottom ? 0 : Math.max(insets.bottom, 18)) + 18 },
          ]}
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={!!refreshing}
                onRefresh={onRefresh}
                colors={[theme.signal]}
                progressBackgroundColor={theme.raised}
              />
            ) : undefined
          }
        >
          <Inset.Provider value={!!padded}>{children}</Inset.Provider>
        </ScrollView>
      ) : (
        <View style={styles.fill}>{children}</View>
      )}
      {footer ? (
        <View
          style={[
            styles.footer,
            {
              backgroundColor: theme.art && sky ? "transparent" : theme.canvas,
              paddingBottom: Math.max(insets.bottom, space.md),
            },
          ]}
        >
          {footer}
        </View>
      ) : null}
      {bottom}
    </KeyboardAvoidingView>
  )
}

export function Actions({
  items,
}: {
  items: { icon: LucideIcon; label: string; onPress: () => void; testID?: string }[]
}) {
  return (
    <View style={styles.actions}>
      {items.map(item => (
        <IconButton key={item.label} {...item} />
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  fill: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 7,
    paddingEnd: size.bar,
    borderBottomWidth: 1,
  },
  titles: { flex: 1, minHeight: size.header - 8, justifyContent: "center" },
  titleHidden: { position: "absolute", opacity: 0, width: 1, height: 1, overflow: "hidden" },
  content: {
    flexGrow: 1,
    width: "100%",
    maxWidth: size.readable,
    alignSelf: "center",
    paddingTop: space.lg,
  },
  padded: { paddingHorizontal: size.page, gap: space.lg },
  footer: {
    paddingHorizontal: size.page,
    paddingTop: space.md,
    gap: space.sm,
  },
  actions: { flexDirection: "row" },
})
