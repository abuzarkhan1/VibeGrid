import { Mic, Square } from "lucide-react-native"
import { useEffect, useEffectEvent, useRef, useState } from "react"
import { StyleSheet, View } from "react-native"
import { usePorts } from "../../app/context"
import { Banner, Button, Field, Sheet, size, space, Txt, useLook } from "../../ui"

type Step = "checking" | "consent" | "listening" | "review" | "denied" | "failed"

export function VoiceSheet({
  open,
  onClose,
  onUse,
}: {
  open: boolean
  onClose: () => void
  onUse: (text: string) => void
}) {
  const { voice, permit } = usePorts()
  const { theme } = useLook()
  const [step, setStep] = useState<Step>("checking")
  const [text, setText] = useState("")
  const alive = useRef(false)

  const listen = async () => {
    const answer = await permit("microphone")
    if (!alive.current) return
    if (answer !== "granted") return setStep("denied")
    setText("")
    setStep("listening")
    await voice.start("").catch(() => alive.current && setStep("failed"))
  }

  const begin = useEffectEvent(() => void listen())
  useEffect(() => {
    if (!open) return
    alive.current = true
    setStep("checking")
    setText("")
    const drop = voice.subscribe(event => {
      if (event.kind === "partial" || event.kind === "final") setText(event.text)
      if (event.kind === "final") setStep("review")
      if (event.kind === "error") setStep(current => (current === "listening" ? "failed" : current))
    })
    void voice
      .onDevice()
      .catch(() => false)
      .then(local => {
        if (!alive.current) return
        if (local) begin()
        else setStep("consent")
      })
    return () => {
      alive.current = false
      drop()
      voice.cancel()
    }
  }, [open, voice])

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Speak your message"
      footer={
        step === "listening" ? (
          <Button label="Stop listening" icon={Square} kind="primary" onPress={() => voice.stop()} />
        ) : step === "review" ? (
          <Button
            label="Add to message"
            kind="primary"
            disabled={!text.trim()}
            onPress={() => {
              onUse(text.trim())
              onClose()
            }}
          />
        ) : step === "consent" ? (
          <Button label="Continue" kind="primary" onPress={() => void listen()} />
        ) : step === "failed" ? (
          <Button label="Try again" onPress={() => void listen()} />
        ) : undefined
      }
    >
      <View style={styles.body}>
        {step === "consent" ? (
          <Txt>
            This phone has no on-device speech recognition. If you continue, your phone’s speech service may
            send your voice to its provider to turn it into text.
          </Txt>
        ) : null}
        {step === "listening" ? (
          <View style={styles.live} accessibilityLiveRegion="polite">
            <Mic size={size.icon} color={theme.danger} />
            <Txt>{text || "Listening"}</Txt>
          </View>
        ) : null}
        {step === "review" ? (
          <Field label="Check the text" value={text} onChangeText={setText} multiline />
        ) : null}
        {step === "denied" ? (
          <Banner
            tone="attention"
            title="The microphone is off"
            detail="Allow it for VibeGrid in Android settings, or type your message."
          />
        ) : null}
        {step === "failed" ? (
          <Banner tone="attention" title="Nothing was heard" detail="Your message is unchanged." />
        ) : null}
        <Txt as="caption" tone="muted">
          You press Send yourself.
        </Txt>
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: size.page, gap: space.md },
  live: { flexDirection: "row", gap: space.md, alignItems: "center", minHeight: 72 },
})
