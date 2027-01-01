import { QueryClientProvider } from "@tanstack/react-query"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { AppState, StyleSheet } from "react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated"
import { SafeAreaProvider } from "react-native-safe-area-context"
import { Root } from "../navigation/Root"
import { OverlayProvider, ThemeProvider, useLook } from "../ui"
import { timing } from "../ui/motion"
import { Boundary } from "./Boundary"
import { ModelProvider, usePorts, usePrefs } from "./context"
import { AppModel } from "./model"
import type { Ports } from "./ports"

function ThemeFade() {
  const { theme, reduced } = useLook()
  const last = useRef(theme.canvas)
  const [from, setFrom] = useState(theme.canvas)
  const shade = useSharedValue(0)
  useEffect(() => {
    if (last.current === theme.canvas) return
    setFrom(last.current)
    last.current = theme.canvas
    shade.value = reduced ? 0 : 1
    shade.value = withTiming(0, timing("theme", reduced))
  }, [reduced, shade, theme.canvas])
  const style = useAnimatedStyle(() => ({ opacity: shade.value }))
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: from }, style]} />
  )
}

function Look({ children }: { children: ReactNode }) {
  const { device } = usePorts()
  const prefs = usePrefs(value => value)
  return (
    <ThemeProvider prefs={prefs} device={device}>
      {children}
      <ThemeFade />
    </ThemeProvider>
  )
}

export function App({ ports, demo }: { ports: Ports; demo?: ReactNode }) {
  const [model] = useState(() => new AppModel(ports))
  useEffect(() => {
    void model.boot()
    const watch = AppState.addEventListener("change", next => {
      if (next === "active") void model.foreground()
      else if (next === "background" || next === "inactive") model.background()
    })
    return () => {
      watch.remove()
      model.dispose()
    }
  }, [model])
  return (
    <GestureHandlerRootView style={styles.fill}>
      <SafeAreaProvider>
        <QueryClientProvider client={model.queries}>
          <ModelProvider model={model}>
            <Look>
              <OverlayProvider>
                <Boundary log={model.log}>
                  <Root />
                </Boundary>
                {demo}
              </OverlayProvider>
            </Look>
          </ModelProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
})
