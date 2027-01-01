import { CircleCheck, TriangleAlert, X } from "lucide-react-native"
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  AccessibilityInfo,
  BackHandler,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native"
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler"
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { nearestDetent, spring, timing } from "../motion"
import { useLook } from "../theme"
import { elevation, radius, size, space } from "../tokens"
import { Button, IconButton } from "./Button"
import { rise, vanish } from "./Motion"
import { Txt } from "./Text"

export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
}) {
  const { theme, reduced } = useLook()
  const { height, width } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const [mounted, setMounted] = useState(open)
  const offset = useSharedValue(height)
  const start = useSharedValue(0)
  const tall = useSharedValue(height)
  const wide = width >= size.tablet
  const unmount = useCallback(() => setMounted(false), [])

  useEffect(() => {
    if (open) {
      setMounted(true)
      offset.value = height
      offset.value = reduced ? 0 : withSpring(0, spring.sheet)
    } else {
      offset.value = withTiming(tall.value, timing("quick", reduced, "exit"), done => {
        if (done) runOnJS(unmount)()
      })
    }
  }, [open, height, offset, reduced, tall, unmount])

  const drag = Gesture.Pan()
    .activeOffsetY([-12, 12])
    .onBegin(() => {
      start.value = offset.value
    })
    .onUpdate(event => {
      offset.value = Math.max(0, start.value + event.translationY)
    })
    .onEnd(event => {
      const target = nearestDetent(offset.value, event.velocityY, [0], tall.value)
      if (target === 0) offset.value = reduced ? 0 : withSpring(0, spring.sheet)
      else runOnJS(onClose)()
    })

  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: offset.value }] }))
  const dim = useAnimatedStyle(() => ({
    opacity: interpolate(offset.value, [0, tall.value], [1, 0], Extrapolation.CLAMP),
  }))
  if (!mounted && !open) return null
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="none"
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }, dim]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Close ${title}`}
            style={styles.fill}
            onPress={onClose}
          />
        </Animated.View>
        <KeyboardAvoidingView
          behavior="padding"
          style={[styles.anchor, wide && styles.centered]}
          pointerEvents="box-none"
        >
          <Animated.View
            accessibilityViewIsModal
            onLayout={event => {
              tall.value = event.nativeEvent.layout.height
            }}
            style={[
              styles.sheet,
              { backgroundColor: theme.header, maxHeight: height * 0.9 },
              wide && styles.wide,
              slide,
            ]}
          >
            <GestureDetector gesture={drag}>
              <View style={styles.sheetHead}>
                <View style={[styles.grabber, { backgroundColor: theme.edge }]} />
                <View style={styles.titleRow}>
                  <IconButton icon={X} label="Close" onPress={onClose} />
                  <Txt as="title" numberOfLines={2} accessibilityRole="header" style={styles.flex}>
                    {title}
                  </Txt>
                </View>
              </View>
            </GestureDetector>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.sheetBody}>
              {children}
            </ScrollView>
            <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, space.lg) }]}>
              {footer}
            </View>
          </Animated.View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  )
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  actions,
  danger,
}: {
  open: boolean
  onClose: () => void
  title: string
  children?: ReactNode
  actions: ReactNode
  danger?: boolean
}) {
  const { theme, reduced } = useLook()
  return (
    <Modal
      visible={open}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType="fade"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView behavior="padding" style={[styles.dialogWrap, { backgroundColor: theme.scrim }]}>
        <Animated.View
          entering={rise(reduced)}
          accessibilityViewIsModal
          accessibilityRole="alert"
          style={[styles.dialog, { backgroundColor: theme.surface }]}
        >
          {danger ? <TriangleAlert size={size.icon} color={theme.danger} /> : null}
          <Txt as="title" accessibilityRole="header">
            {title}
          </Txt>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.dialogBody}>
            {children}
          </ScrollView>
          <View style={styles.dialogActions}>{actions}</View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

export type Ask = {
  title: string
  body: string
  host?: string
  target?: string
  action: string
  danger?: boolean
  verify?: () => Promise<boolean>
}

export type Note = { text: string; action?: string; onAction?: () => void }

type Overlays = { confirm(ask: Ask): Promise<boolean>; toast(note: Note | string): void }

const Context = createContext<Overlays | null>(null)

export function useOverlays() {
  const overlays = useContext(Context)
  if (!overlays) throw new Error("The overlay layer is missing")
  return overlays
}

export function OverlayProvider({ children }: { children: ReactNode }) {
  const { theme, reduced } = useLook()
  const insets = useSafeAreaInsets()
  const [ask, setAsk] = useState<(Ask & { settle: (ok: boolean) => void }) | null>(null)
  const [busy, setBusy] = useState(false)
  const [notes, setNotes] = useState<(Note & { id: number })[]>([])
  const count = useRef(0)
  const note = notes[0]

  const confirm = useCallback(
    (next: Ask) =>
      new Promise<boolean>(settle => {
        setAsk(current => {
          current?.settle(false)
          return { ...next, settle }
        })
      }),
    [],
  )
  const toast = useCallback((next: Note | string) => {
    const value = typeof next === "string" ? { text: next } : next
    count.current += 1
    const id = count.current
    setNotes(list => [...list, { ...value, id }].slice(-3))
    AccessibilityInfo.announceForAccessibility(value.text)
  }, [])

  useEffect(() => {
    if (!note) return
    const timer = setTimeout(
      () => setNotes(list => list.filter(item => item.id !== note.id)),
      note.action ? 8000 : 4000,
    )
    return () => clearTimeout(timer)
  }, [note])

  const finish = useCallback(
    async (ok: boolean) => {
      if (!ask) return
      if (ok && ask.verify) {
        setBusy(true)
        const verified = await ask.verify()
        setBusy(false)
        if (!verified) return
      }
      setAsk(null)
      ask.settle(ok)
    },
    [ask],
  )

  const value = useMemo(() => ({ confirm, toast }), [confirm, toast])
  return (
    <Context.Provider value={value}>
      {children}
      {ask ? (
        <Dialog
          open
          onClose={() => void finish(false)}
          title={ask.title}
          danger={ask.danger}
          actions={
            <>
              <Button label="Cancel" kind="outline" onPress={() => void finish(false)} />
              <Button
                label={ask.action}
                kind={ask.danger ? "destroy" : "prominent"}
                busy={busy}
                onPress={() => void finish(true)}
                testID="Confirm.accept"
              />
            </>
          }
        >
          <Txt as="label" tone="muted">
            {ask.body}
          </Txt>
          {ask.target ? <Detail label="Target" value={ask.target} /> : null}
          {ask.host ? <Detail label="Computer" value={ask.host} /> : null}
        </Dialog>
      ) : null}
      {note ? (
        <Animated.View
          key={note.id}
          entering={rise(reduced)}
          exiting={vanish(reduced)}
          pointerEvents="box-none"
          style={[styles.toastWrap, { bottom: insets.bottom + size.tabs + space.md }]}
        >
          <View
            style={[styles.toast, { backgroundColor: theme.composer, borderColor: theme.composerLine }]}
            accessibilityLiveRegion="polite"
          >
            <CircleCheck size={20} color={theme.text} />
            <Txt as="label" strong style={styles.flex}>
              {note.text}
            </Txt>
            {note.action ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  note.onAction?.()
                  setNotes(list => list.filter(item => item.id !== note.id))
                }}
                style={styles.toastAction}
              >
                <Txt as="button" tone="action">
                  {note.action}
                </Txt>
              </Pressable>
            ) : null}
          </View>
        </Animated.View>
      ) : null}
    </Context.Provider>
  )
}

export function Detail({ label, value, code }: { label: string; value: string; code?: boolean }) {
  return (
    <View style={styles.detail}>
      <Txt as="meta" medium tone="muted">
        {label}
      </Txt>
      <Txt as={code ? "code" : "body"} selectable>
        {value}
      </Txt>
    </View>
  )
}

export function useBack(handler: () => boolean, active = true) {
  const latest = useRef(handler)
  latest.current = handler
  useEffect(() => {
    if (!active) return
    const watch = BackHandler.addEventListener("hardwareBackPress", () => latest.current())
    return () => watch.remove()
  }, [active])
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flex: { flex: 1 },
  anchor: { flex: 1, justifyContent: "flex-end" },
  centered: { alignItems: "center" },
  sheet: {
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: "hidden",
    elevation: elevation.dialog,
    width: "100%",
  },
  wide: { maxWidth: size.dialog },
  sheetHead: {
    paddingTop: size.bar,
    paddingBottom: space.sm,
    paddingStart: size.bar,
    paddingEnd: size.gutter,
  },
  grabber: { alignSelf: "center", width: 28, height: 3.5, borderRadius: radius.pill, opacity: 0.4 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: size.header },
  sheetBody: { paddingTop: space.sm, paddingBottom: space.sm },
  footer: { paddingHorizontal: size.page, paddingTop: space.sm, gap: space.sm },
  dialogWrap: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xl },
  dialog: {
    width: "100%",
    maxWidth: 400,
    maxHeight: "90%",
    borderRadius: radius.sheet,
    padding: 24,
    gap: 16,
    elevation: elevation.dialog,
  },
  dialogBody: { gap: space.md },
  dialogActions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: space.sm },
  toastWrap: { position: "absolute", left: space.lg, right: space.lg, alignItems: "center" },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    maxWidth: size.dialog,
    width: "100%",
    borderRadius: 26,
    borderWidth: 1,
    minHeight: 52,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    elevation: elevation.floating,
  },
  toastAction: { minHeight: 32, minWidth: size.touch, alignItems: "center", justifyContent: "center" },
  detail: { gap: space.xs },
})
