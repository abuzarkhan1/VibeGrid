import { FlashList, type FlashListRef } from "@shopify/flash-list"
import { ArrowDown, ArrowUp, Pencil, Search, WrapText, X } from "lucide-react-native"
import { memo, useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import { ScrollView, StyleSheet, useWindowDimensions, View } from "react-native"
import { query } from "../api/client"
import { keys } from "../api/connection"
import { useGrant, usePrefs, useRead, useSession, useWritable } from "../app/context"
import { highlight, languageName } from "../features/chat/highlight"
import { Spans } from "../features/chat/CodeBlock"
import { bytes, languageOf, matches } from "../features/files/text"
import { split } from "../features/git/ChangeList"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useNav, useParams } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import { Banner, Detail, Empty, Field, IconButton, Screen, size, space, Txt, useLook } from "../ui"

const CodeLine = memo(function CodeLine({
  text,
  number,
  language,
  wrap,
  marked,
}: {
  text: string
  number: number
  language: string
  wrap: boolean
  marked: boolean
}) {
  const { theme } = useLook()
  return (
    <View style={[styles.line, marked && { backgroundColor: theme.selection }]}>
      <Txt as="caption" tone="muted" style={styles.number}>
        {number}
      </Txt>
      <Txt as="code" selectable numberOfLines={wrap ? undefined : 1} style={wrap && styles.flex}>
        {text ? <Spans spans={highlight(text, language)} /> : " "}
      </Txt>
    </View>
  )
})

export function Reader() {
  const { projectId, fileId, line } = useParams<"Reader">()
  const nav = useNav()
  const session = useSession()
  const { width } = useWindowDimensions()
  const { scale } = useLook()
  const writable = useWritable()
  const canEdit = useGrant(projectId, "edit")
  const wrapFirst = usePrefs(prefs => prefs.wrapCode)
  const [wrap, setWrap] = useState(wrapFirst)
  const [finding, setFinding] = useState(false)
  const [text, setText] = useState("")
  const [at, setAt] = useState(0)
  const list = useRef<FlashListRef<string>>(null)
  const file = useRead(
    "FileText",
    keys.project(session.host.hostId, projectId, "file", fileId),
    query("/file", { project: projectId, file: fileId }),
  )
  const lines = useMemo(() => (file.data?.text ?? "").split(/\r\n|\n/), [file.data?.text])
  const found = useMemo(() => matches(lines, text), [lines, text])
  const longest = useMemo(() => lines.reduce((most, item) => Math.max(most, item.length), 0), [lines])
  const language = languageOf(file.data?.path ?? "")
  const { name, folder } = split(file.data?.path ?? "")
  const marked = found[at] ?? (line ? line - 1 : -1)

  const show = (index: number) =>
    void list.current?.scrollToIndex({ index, animated: false, viewPosition: 0.3 })
  const loaded = !!file.data
  const reveal = useEffectEvent((target: number) => show(Math.min(target - 1, lines.length - 1)))
  useEffect(() => {
    if (!loaded || !line) return
    const timer = setTimeout(() => reveal(line), 50)
    return () => clearTimeout(timer)
  }, [loaded, line])
  useEffect(() => {
    if (found[0] !== undefined) {
      setAt(0)
      show(found[0])
    }
  }, [found])
  const step = (by: number) => {
    if (!found.length) return
    const next = (at + by + found.length) % found.length
    setAt(next)
    show(found[next] as number)
  }

  return (
    <Screen
      title={name || "File"}
      subtitle={[folder, languageName(language)].filter(Boolean).join(" · ")}
      testID="Screen.18"
      onBack={() => nav.goBack()}
      scroll={false}
      trailing={
        file.data && !file.data.binary ? (
          <>
            <IconButton
              icon={Search}
              label="Find in file"
              selected={finding}
              onPress={() => setFinding(!finding)}
            />
            <IconButton icon={WrapText} label="Wrap lines" selected={wrap} onPress={() => setWrap(!wrap)} />
            {canEdit && file.data.editable ? (
              <IconButton
                icon={Pencil}
                label="Edit"
                disabled={!writable}
                onPress={() => nav.navigate("Editor", { projectId, fileId })}
                testID="Reader.edit"
              />
            ) : null}
          </>
        ) : undefined
      }
      banner={
        <>
          <ConnectionStrip />
          {finding ? (
            <View style={styles.find}>
              <View style={styles.flex}>
                <Field
                  label="Find"
                  value={text}
                  onChangeText={setText}
                  autoFocus
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <Txt as="caption" tone="muted" accessibilityLiveRegion="polite">
                {text ? (found.length ? `${at + 1} of ${found.length}` : "None") : ""}
              </Txt>
              <IconButton
                icon={ArrowUp}
                label="Previous match"
                disabled={!found.length}
                onPress={() => step(-1)}
              />
              <IconButton
                icon={ArrowDown}
                label="Next match"
                disabled={!found.length}
                onPress={() => step(1)}
              />
              <IconButton
                icon={X}
                label="Close find"
                onPress={() => {
                  setFinding(false)
                  setText("")
                }}
              />
            </View>
          ) : null}
        </>
      }
    >
      <Loaded query={file} rows={6}>
        {data => {
          if (data.binary) {
            return (
              <View>
                <Empty title="This is not a text file" detail="Open it on your computer to see it." />
                <View style={styles.meta}>
                  <Detail label="Path" value={data.path} />
                  <Detail label="Size" value={bytes(data.size)} />
                </View>
              </View>
            )
          }
          const body = (
            <FlashList
              ref={list}
              data={lines}
              extraData={marked}
              keyExtractor={(_, index) => String(index)}
              renderItem={({ item, index }) => (
                <CodeLine
                  text={item}
                  number={index + 1}
                  language={language}
                  wrap={wrap}
                  marked={index === marked}
                />
              )}
            />
          )
          return (
            <>
              {data.truncated ? (
                <Banner
                  tone="attention"
                  title={`Only the first part is shown. The file is ${bytes(data.size)}.`}
                  detail="It can not be edited here."
                />
              ) : null}
              {wrap ? (
                <View style={styles.flex}>{body}</View>
              ) : (
                <ScrollView horizontal>
                  <View style={{ width: Math.max(width, 64 + longest * 8.45 * scale) }}>{body}</View>
                </ScrollView>
              )}
            </>
          )
        }}
      </Loaded>
    </Screen>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  line: { flexDirection: "row", paddingEnd: space.md, minHeight: 21, direction: "ltr" },
  number: { width: 48, textAlign: "right", paddingEnd: space.md, paddingTop: 3 },
  find: {
    flexDirection: "row",
    alignItems: "flex-end",
    paddingHorizontal: size.gutter,
    paddingVertical: space.sm,
  },
  meta: { paddingHorizontal: size.page, gap: space.md },
})
