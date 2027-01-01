import { useEffect, useState } from "react"
import { StyleSheet } from "react-native"
import { usePorts } from "../../app/context"
import { type Tone, Txt, useShown } from "../../ui"
import { ago, elapsed } from "../chat/blocks"

const MINUTE = 60000

export function Stamp({ at, tone, label }: { at: number; tone: Tone; label?: string }) {
  const { clock } = usePorts()
  const shown = useShown()
  const [now, setNow] = useState(clock.now)
  const quick = !!label && now - at < MINUTE
  useEffect(() => {
    if (!shown) return
    setNow(clock.now())
    const timer = setInterval(() => setNow(clock.now()), quick ? 1000 : MINUTE / 2)
    return () => clearInterval(timer)
  }, [at, clock, quick, shown])
  return (
    <Txt as="meta" strong={!!label} tone={tone} style={styles.digits}>
      {label ? `${label} ${elapsed(Math.max(0, Math.floor((now - at) / 1000)))}` : ago(at, now)}
    </Txt>
  )
}

const styles = StyleSheet.create({ digits: { fontVariant: ["tabular-nums"] } })
