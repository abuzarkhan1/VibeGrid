import { usePreventRemove } from "@react-navigation/native"
import { useEffect, useMemo, useRef, useState } from "react"
import { Pressable, ScrollView, StyleSheet, TextInput } from "react-native"
import { useQueryClient } from "@tanstack/react-query"
import { query } from "../api/client"
import { keys } from "../api/connection"
import { byteLength } from "../api/encoding"
import { explain } from "../api/errors"
import type { FileText } from "../api/generated/contract"
import { usePorts, useRead, useSession, useSubmit, useWritable } from "../app/context"
import { useCopy } from "../features/chat/useCopy"
import { forEditing, withEol } from "../features/files/text"
import { split } from "../features/git/ChangeList"
import { DiffLine } from "../features/git/DiffLine"
import { compare, diffRows } from "../features/git/diffLines"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useNav, useParams } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import {
  Banner,
  Button,
  Screen,
  Sheet,
  Skeleton,
  size,
  space,
  Txt,
  useFeedback,
  useLook,
  useOverlays,
} from "../ui"
import { scaled } from "../ui/typography"

const MOST = 256 * 1024
const KEYS = ["\t", "{", "}", "(", ")", "[", "]", "<", ">", "=", '"', "'", "`", "/", ";", ":", "$", "_", "-"]

export function Editor() {
  const { projectId, fileId } = useParams<"Editor">()
  const nav = useNav()
  const session = useSession()
  const queries = useQueryClient()
  const submit = useSubmit()
  const writable = useWritable()
  const feedback = useFeedback()
  const copy = useCopy()
  const { uuid } = usePorts()
  const { theme, scale } = useLook()
  const { confirm, toast } = useOverlays()
  const key = keys.project(session.host.hostId, projectId, "file", fileId)
  const file = useRead("FileText", key, query("/file", { project: projectId, file: fileId }), {
    staleTime: 0,
  })
  const [base, setBase] = useState<FileText | null>(null)
  const [text, setText] = useState("")
  const [review, setReview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const selection = useRef({ start: 0, end: 0 })
  const attempt = useRef<{ id: string; text: string } | null>(null)
  const original = forEditing(base?.text ?? "")
  const dirty = !!base && text !== original

  useEffect(() => {
    if (!file.data || !file.isFetchedAfterMount) return
    if (!base) {
      setBase(file.data)
      setText(forEditing(file.data.text))
    } else if (file.data.revision !== base.revision && !busy) setConflict(true)
  }, [file.data, file.isFetchedAfterMount, base, busy])

  usePreventRemove(dirty && !busy, ({ data }) => {
    void confirm({
      title: "Discard your changes?",
      body: "Your edits to this file have not been saved.",
      target: base?.path,
      action: "Discard",
      danger: true,
    }).then(ok => {
      if (!ok) return
      setText(original)
      setTimeout(() => nav.dispatch(data.action), 0)
    })
  })

  const rows = useMemo(
    () => (review && base ? diffRows(compare(original, text)) : []),
    [review, base, original, text],
  )
  const value = base ? withEol(text, base.eol) : ""
  const tooLarge = byteLength(value) > MOST

  const insert = (piece: string) => {
    const { start, end } = selection.current
    setText(current => current.slice(0, start) + piece + current.slice(end))
    selection.current = { start: start + piece.length, end: start + piece.length }
  }

  const reload = async () => {
    const next = await file.refetch()
    if (!next.data) return
    setBase(next.data)
    setText(forEditing(next.data.text))
    setConflict(false)
    setReview(false)
  }

  const save = async () => {
    if (!base) return
    setBusy(true)
    if (attempt.current?.text !== value) attempt.current = { id: uuid(), text: value }
    const result = await submit(
      { kind: "save", projectId, fileId, text: value },
      base.revision,
      attempt.current.id,
    )
    if (result.state === "applied") {
      attempt.current = null
      feedback.confirm()
      toast("Changes saved")
      setText(original)
      setReview(false)
      await queries.invalidateQueries({ queryKey: key })
      setTimeout(() => nav.goBack(), 0)
      return
    }
    setBusy(false)
    if (result.state === "unknown") {
      setReview(false)
      toast("It is not clear whether this was saved. Open the file again before you retry.")
    } else {
      attempt.current = null
      setReview(false)
      if (result.code === "stale_revision") setConflict(true)
      else toast(explain(result.code))
    }
  }

  return (
    <Screen
      title={`${dirty ? "• " : ""}${split(base?.path ?? "").name || "Edit"}`}
      subtitle={dirty ? "Not saved" : base ? "No changes" : undefined}
      testID="Screen.19"
      onBack={() => nav.goBack()}
      scroll={false}
      banner={<ConnectionStrip />}
      trailing={
        <Button
          label="Review"
          kind="ghost"
          disabled={!dirty || tooLarge || conflict}
          onPress={() => setReview(true)}
          testID="Editor.review"
        />
      }
    >
      <Loaded query={file} rows={6}>
        {data =>
          !data.editable || data.truncated ? (
            <Banner title="This file can not be edited here" detail="It is too large or not plain text." />
          ) : !base ? (
            <Skeleton rows={6} />
          ) : (
            <>
              {conflict ? (
                <Banner
                  tone="attention"
                  title="This file changed on your computer"
                  detail="Copy your version first if you need it, then load the latest one."
                  action="Load latest"
                  onAction={() => void reload()}
                >
                  <Button label="Copy my version" onPress={() => void copy(text, "code")} />
                </Banner>
              ) : null}
              {tooLarge ? <Banner tone="danger" title="This is larger than the phone can save" /> : null}
              <TextInput
                accessibilityLabel={`Contents of ${data.path}`}
                testID="Editor.text"
                multiline
                value={text}
                onChangeText={setText}
                onSelectionChange={event => {
                  selection.current = event.nativeEvent.selection
                }}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                spellCheck={false}
                editable={!busy}
                selectionColor={theme.signal}
                cursorColor={theme.signal}
                style={[
                  scaled("code", scale),
                  styles.input,
                  { color: theme.code, backgroundColor: theme.surface },
                ]}
              />
              <ScrollView
                horizontal
                keyboardShouldPersistTaps="always"
                style={[styles.keys, { borderColor: theme.line }]}
              >
                {KEYS.map(item => (
                  <Pressable
                    key={item}
                    accessibilityRole="button"
                    accessibilityLabel={item === "\t" ? "Insert two spaces" : `Insert ${item}`}
                    onPress={() => insert(item === "\t" ? "  " : item)}
                    style={({ pressed }) => [styles.key, pressed && { backgroundColor: theme.pressed }]}
                  >
                    <Txt as={item === "\t" ? "label" : "code"}>{item === "\t" ? "Tab" : item}</Txt>
                  </Pressable>
                ))}
              </ScrollView>
            </>
          )
        }
      </Loaded>
      <Sheet
        open={review}
        onClose={() => setReview(false)}
        title="Review your changes"
        footer={
          <Button
            label="Save to your computer"
            kind="primary"
            busy={busy}
            disabled={!writable}
            onPress={() => void save()}
            testID="Editor.save"
          />
        }
      >
        <Txt as="label" tone="muted" style={styles.path}>
          {`${base?.path ?? ""} on ${session.host.name}`}
        </Txt>
        {rows.slice(0, 400).map(row => (
          <DiffLine key={row.key} row={row} wrap />
        ))}
        {rows.length > 400 ? <Banner title={`${rows.length - 400} more lines are not shown here`} /> : null}
      </Sheet>
    </Screen>
  )
}

const styles = StyleSheet.create({
  input: { flex: 1, padding: space.md, textAlignVertical: "top" },
  keys: { flexGrow: 0, borderTopWidth: StyleSheet.hairlineWidth },
  key: { minWidth: size.touch, height: size.touch, alignItems: "center", justifyContent: "center" },
  path: { paddingHorizontal: size.page, paddingBottom: space.sm },
})
