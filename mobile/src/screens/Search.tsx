import { FileText, MessageSquare, TextSearch, Search as Lens } from "lucide-react-native"
import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"
import type { SearchResult } from "../api/generated/contract"
import { useBootstrap } from "../app/context"
import { useDebounced, useSearch } from "../features/chat/MentionSheet"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { Segments } from "../features/home/Tabs"
import { useNav, useParams } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import { Button, Empty, Field, Row, Screen, size, space } from "../ui"

type Scope = "sessions" | "files" | "content"
type Hit = SearchResult["hits"][number]
const ICON = { session: MessageSquare, file: FileText, content: TextSearch } as const

export function Search() {
  const params = useParams<"Search">()
  const nav = useNav()
  const bootstrap = useBootstrap()
  const [text, setText] = useState("")
  const [scope, setScope] = useState<Scope>("sessions")
  const [projectId, setProjectId] = useState(params?.projectId)
  const [page, setPage] = useState(0)
  const [earlier, setEarlier] = useState<Hit[]>([])
  const projects = bootstrap?.projects ?? []
  const ids = projectId ? [projectId] : projects.map(item => item.id)
  const settled = useDebounced(text.trim())
  const ready = settled.length >= 2
  const search = useSearch(ids, scope, text, page)
  const names = new Map(projects.map(item => [item.id, item.name]))
  const scopeKey = `${scope}:${projectId ?? ""}:${settled}`
  useEffect(() => {
    setPage(0)
    setEarlier([])
  }, [scopeKey])

  const open = (hit: Hit) => {
    if (hit.kind === "session") nav.navigate("Thread", { projectId: hit.projectId, sessionId: hit.id })
    else
      nav.navigate("Reader", {
        projectId: hit.projectId,
        fileId: hit.id,
        ...(hit.line ? { line: hit.line } : {}),
      })
  }

  return (
    <Screen
      title="Search"
      testID="Screen.16"
      onBack={() => nav.goBack()}
      banner={
        <>
          <ConnectionStrip />
          <View style={styles.field}>
            <Field
              label={
                projectId ? `Search in ${names.get(projectId) ?? "project"}` : "Search all shared projects"
              }
              value={text}
              onChangeText={setText}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              returnKeyType="search"
              testID="Search.text"
            />
          </View>
          <Segments
            label="Search in"
            value={scope}
            onChange={setScope}
            options={[
              { value: "sessions", label: "Chats" },
              { value: "files", label: "Files" },
              { value: "content", label: "Text" },
            ]}
          />
        </>
      }
    >
      {!ready ? (
        <Empty icon={Lens} title="Type two letters or more" />
      ) : (
        <Loaded query={search}>
          {data => {
            const hits = [...earlier, ...data.hits]
            return (
              <>
                {hits.map((hit, at) => (
                  <Row
                    key={`${hit.kind}:${hit.id}:${hit.line ?? ""}:${at}`}
                    icon={ICON[hit.kind]}
                    title={hit.kind === "session" ? hit.title : hit.title.split("/").pop() ?? hit.title}
                    detail={[
                      names.get(hit.projectId),
                      hit.kind === "session" ? null : hit.title,
                      hit.line ? `Line ${hit.line}` : null,
                      hit.snippet,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    onPress={() => open(hit)}
                  />
                ))}
                {!hits.length ? (
                  <Empty
                    title="Nothing matches"
                    action={projectId ? "Search all projects" : undefined}
                    onAction={() => setProjectId(undefined)}
                  />
                ) : null}
                {data.nextPage !== undefined ? (
                  <Button
                    label="Show more"
                    kind="ghost"
                    busy={search.isFetching}
                    onPress={() => {
                      setEarlier(hits)
                      setPage(data.nextPage as number)
                    }}
                  />
                ) : null}
              </>
            )
          }}
        </Loaded>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({ field: { paddingHorizontal: size.page, paddingVertical: space.md } })
