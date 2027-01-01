import { CloudOff } from "lucide-react-native"
import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"
import Animated from "react-native-reanimated"
import { terminal } from "../../api/connection"
import { useMaybeSession, usePorts, useStatus } from "../../app/context"
import { time } from "../../api/connectivity"
import { useNav } from "../../navigation/routes"
import {
  Button,
  Chevron,
  Detail,
  drop,
  radius,
  Sheet,
  size,
  space,
  Tap,
  Txt,
  useLook,
  vanish,
} from "../../ui"

const GRACE = 1200

export function ConnectionStrip() {
  const status = useStatus()
  const { theme, reduced } = useLook()
  const session = useMaybeSession()
  const { clock } = usePorts()
  const nav = useNav()
  const [open, setOpen] = useState(false)
  const [, tick] = useState(0)
  const [late, setLate] = useState(false)
  const good = !status || status.good
  const settled = status ? terminal(status.view.state) : false

  useEffect(() => {
    if (good) {
      setLate(false)
      setOpen(false)
      return
    }
    const timer = setTimeout(() => setLate(true), GRACE)
    const clockTimer = setInterval(() => tick(value => value + 1), 1000)
    return () => {
      clearTimeout(timer)
      clearInterval(clockTimer)
    }
  }, [good])

  if (!status || good || (!late && !settled)) return null
  return (
    <>
      <Animated.View entering={drop(reduced)} exiting={vanish(reduced)}>
        <Tap
          accessibilityRole="button"
          accessibilityLabel={`${status.label}. ${status.detail}`}
          accessibilityHint="Shows ways to reconnect"
          accessibilityLiveRegion="polite"
          onPress={() => setOpen(true)}
          style={[styles.strip, { backgroundColor: settled ? theme.removed : theme.card }]}
          testID="ConnectionStrip"
        >
          <CloudOff size={size.inline} color={settled ? theme.danger : theme.muted} />
          <View style={styles.text}>
            <Txt as="label" strong>
              {status.label}
            </Txt>
            <Txt as="meta" tone={settled ? "text" : "muted"}>
              {status.detail}
            </Txt>
          </View>
          <Chevron />
        </Tap>
      </Animated.View>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={status.label}
        footer={
          <>
            <Button label="Try now" kind="primary" onPress={() => session?.connection.retry()} />
            <Button
              label="Find the problem"
              onPress={() => {
                setOpen(false)
                nav.navigate("Troubleshoot")
              }}
            />
          </>
        }
      >
        <View style={styles.sheet}>
          <Txt>{status.detail}</Txt>
          <Txt tone="muted">Drafts are safe. Nothing is sent until you are back online.</Txt>
          {status.view.lastSync ? <Detail label="Last synced" value={time(status.view.lastSync)} /> : null}
          {status.view.nextRetryAt ? (
            <Detail
              label="Next try"
              value={`In ${Math.max(0, Math.ceil((status.view.nextRetryAt - clock.now()) / 1000))} seconds`}
            />
          ) : null}
        </View>
      </Sheet>
    </>
  )
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: size.touch,
    marginHorizontal: size.page,
    marginVertical: space.sm,
    borderRadius: radius.card,
    paddingHorizontal: size.gutter,
    paddingVertical: space.md,
  },
  text: { flex: 1 },
  sheet: { paddingHorizontal: size.page, gap: space.md },
})
