import { Download, Share2 } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { query } from "../../api/client"
import { describe } from "../../api/errors"
import type { Session } from "../../api/generated/contract"
import { usePorts, useSession } from "../../app/context"
import { Banner, Button, Choice, Section, Sheet, size, space, Txt, useOverlays } from "../../ui"
import { exportText, fileName, type Format, hiddenCount } from "./export"
import { useTranscript } from "./useTranscript"

type Range = "all" | "recent"

export function ExportSheet({
  open,
  target,
  onClose,
}: {
  open: boolean
  target: Session
  onClose: () => void
}) {
  const session = useSession()
  const { picker } = usePorts()
  const { toast } = useOverlays()
  const { blocks } = useTranscript(target.id)
  const [format, setFormat] = useState<Format>("markdown")
  const [range, setRange] = useState<Range>("all")
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const prepare = async () => {
    setBusy(true)
    setError(null)
    try {
      const from = range === "recent" ? blocks[0]?.id : undefined
      const path = query(`/sessions/${encodeURIComponent(target.id)}/export`, { from })
      const answer = await session.client.get("Transcript", path, new AbortController().signal, 30000)
      setText(exportText(answer.title, answer.text, format, blocks))
    } catch (failure) {
      setError(describe(failure))
    } finally {
      setBusy(false)
    }
  }
  const close = () => {
    setText(null)
    setError(null)
    onClose()
  }
  const send = async (kind: "save" | "share") => {
    if (!text) return
    const type = format === "json" ? "application/json" : "text/markdown"
    try {
      const done = await picker[kind](fileName(target.title, format), type, text)
      if (done) {
        toast(kind === "save" ? "Saved" : "Shared")
        close()
      }
    } catch {
      setError("That did not work. Nothing left the app.")
    }
  }
  const hidden = text ? hiddenCount(text) : 0
  return (
    <Sheet
      open={open}
      onClose={close}
      title={text ? "Check before you save" : "Export this chat"}
      footer={
        text ? (
          <>
            <Button label="Save to a file" icon={Download} kind="primary" onPress={() => void send("save")} />
            <Button label="Share" icon={Share2} onPress={() => void send("share")} />
            <Button label="Change options" kind="ghost" onPress={() => setText(null)} />
          </>
        ) : (
          <Button label="Preview" kind="primary" busy={busy} onPress={() => void prepare()} />
        )
      }
    >
      {error ? <Banner tone="danger" title={error} /> : null}
      {text ? (
        <View style={styles.body}>
          <Txt tone="muted">
            {`Attachments are left out. ${
              hidden
                ? `${hidden} ${
                    hidden === 1 ? "value that looks" : "values that look"
                  } like a key or password ${hidden === 1 ? "was" : "were"} hidden.`
                : "Nothing that looks like a key was found."
            } Read it yourself too, because this check can miss things.`}
          </Txt>
          <Txt as="code" selectable>
            {text.length > 6000 ? `${text.slice(0, 6000)}\n…` : text}
          </Txt>
        </View>
      ) : (
        <>
          <Section title="Format">
            <Choice
              label="Format"
              value={format}
              onChange={next => {
                setFormat(next)
                if (next === "json") setRange("recent")
              }}
              options={[
                { value: "markdown", label: "Markdown", detail: "Easy to read" },
                {
                  value: "json",
                  label: "JSON",
                  detail: "For other tools. Covers the messages loaded on this phone",
                },
              ]}
            />
          </Section>
          <Section title="How much">
            <Choice
              label="How much"
              value={range}
              onChange={setRange}
              options={[
                { value: "all", label: "The whole chat", disabled: format === "json" },
                { value: "recent", label: `The latest ${blocks.length} entries` },
              ]}
            />
          </Section>
        </>
      )}
    </Sheet>
  )
}

const styles = StyleSheet.create({ body: { paddingHorizontal: size.page, gap: space.md } })
