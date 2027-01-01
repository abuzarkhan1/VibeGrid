import { ArrowRight } from "lucide-react-native"
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native"
import Animated from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useApp } from "../app/context"
import { useNav } from "../navigation/routes"
import { LinkArt, Mark, rise, Sky, Tap, Txt, useLook } from "../ui"

export function Welcome() {
  const nav = useNav()
  const app = useApp()
  const { theme, reduced } = useLook()
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  return (
    <View style={[styles.fill, { backgroundColor: theme.canvas }]} testID="Screen.01">
      <Sky height={height * 0.92} horizon={0.72} />
      <ScrollView contentContainerStyle={[styles.body, { paddingTop: insets.top + 32 }]}>
        <Animated.View entering={rise(reduced)}>
          <Mark size={84} />
        </Animated.View>
        <Animated.View entering={rise(reduced, 2)}>
          <LinkArt />
        </Animated.View>
        <Animated.View entering={rise(reduced, 4)} style={styles.words}>
          <Txt as="display" center accessibilityRole="header" style={styles.title}>
            Welcome to VibeGrid
          </Txt>
          <Txt tone="muted" center style={styles.lead}>
            Your coding agents, in your pocket.
          </Txt>
        </Animated.View>
      </ScrollView>
      <View style={[styles.foot, { paddingBottom: Math.max(insets.bottom, 18) + 6 }]}>
        <Tap
          accessibilityRole="button"
          accessibilityLabel="Set up"
          onPress={() => {
            app.prefs.set({ setupStep: "network" })
            nav.navigate("Network")
          }}
          testID="Welcome.start"
          style={[
            styles.start,
            { backgroundColor: theme.prominent },
            !!theme.art && { borderRadius: 999, boxShadow: theme.art.raise },
          ]}
        >
          <Txt strong style={[styles.label, { color: theme.onProminent }]}>
            Set up
          </Txt>
          <ArrowRight size={20} color={theme.onProminent} />
        </Tap>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Help"
          onPress={() => nav.navigate("HelpSupport")}
          style={({ pressed }) => [styles.help, pressed && styles.dim]}
        >
          <Txt tone="muted" style={styles.link}>
            How it works
          </Txt>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  body: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: 28, padding: 24 },
  words: { alignItems: "center", gap: 10 },
  title: { letterSpacing: -1.25 },
  lead: { maxWidth: 290, fontSize: 17, lineHeight: 24 },
  foot: { width: "100%", maxWidth: 440, alignSelf: "center", paddingHorizontal: 24, gap: 6 },
  start: {
    minHeight: 54,
    borderRadius: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  label: { fontSize: 17, lineHeight: 24 },
  help: { minHeight: 48, alignItems: "center", justifyContent: "center" },
  link: { fontSize: 15, lineHeight: 20, textDecorationLine: "underline" },
  dim: { opacity: 0.7 },
})
