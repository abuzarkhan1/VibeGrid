import { File, Sparkles } from "lucide-react-native"
import { useEffect, useState } from "react"
import { StyleSheet, View } from "react-native"
import { useQuery } from "@tanstack/react-query"
import { keys } from "../../api/connection"
import { check } from "../../api/client"
import { describe } from "../../api/errors"
import type { SearchResult } from "../../api/generated/contract"
import { useRead, useSession } from "../../app/context"
import type { ContextChip } from "../../state/composer"
import { Banner, Field, Row, Section, Sheet, size, Skeleton, space, Txt } from "../../ui"

export function useDebounced<Value>(value: Value, ms = 300) {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

export function useSearch(
  projectIds: string[],
  scope: "sessions" | "files" | "content",
  text: string,
  page = 0,
  enabled = true,
) {
  const session = useSession()
  const wanted = useDebounced(text.trim())
  return useQuery<SearchResult>({
    queryKey: ["host", session.host.hostId, "search", scope, projectIds.join(","), wanted, page],
    enabled: enabled && wanted.length >= 2 && projectIds.length > 0,
    gcTime: 0,
    staleTime: 0,
    queryFn: async ({ signal }) =>
      check(
        "SearchResult",
        await session.client.post("/search", { projectIds, scope, query: wanted, page }, signal),
      ),
  })
}

export function MentionSheet({
  open,
  projectId,
  onClose,
  onPick,
}: {
  open: boolean
  projectId: string
  onClose: () => void
  onPick: (chip: ContextChip) => void
}) {
  const [text, setText] = useState("")
  const search = useSearch([projectId], "files", text, 0, open)
  useEffect(() => {
    if (!open) setText("")
  }, [open])
  return (
    <Sheet open={open} onClose={onClose} title="Mention a file">
      <View style={styles.search}>
        <Field
          label="File name"
          value={text}
          onChangeText={setText}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>
      {search.isError ? <Banner tone="danger" title={describe(search.error)} /> : null}
      {search.isFetching && !search.data ? <Skeleton rows={2} /> : null}
      <Section>
        {search.data?.hits.map(hit => (
          <Row
            key={hit.id}
            icon={File}
            title={hit.title.split("/").pop() ?? hit.title}
            detail={hit.title}
            onPress={() => {
              onPick({ id: hit.id, label: hit.title })
              onClose()
            }}
          />
        ))}
      </Section>
      {search.data && !search.data.hits.length ? (
        <Txt tone="muted" style={styles.none}>
          No file matches.
        </Txt>
      ) : null}
    </Sheet>
  )
}

export function SkillSheet({
  open,
  projectId,
  chosen,
  onClose,
  onPick,
}: {
  open: boolean
  projectId: string
  chosen: ContextChip[]
  onClose: () => void
  onPick: (chip: ContextChip) => void
}) {
  const session = useSession()
  const skills = useRead(
    "Skills",
    keys.project(session.host.hostId, projectId, "skills"),
    `/skills?project=${encodeURIComponent(projectId)}`,
    { enabled: open },
  )
  return (
    <Sheet open={open} onClose={onClose} title="Add a skill">
      {skills.isError ? <Banner tone="danger" title={describe(skills.error)} /> : null}
      {skills.isLoading ? <Skeleton rows={2} /> : null}
      <Section>
        {skills.data?.skills.map(skill => (
          <Row
            key={skill.id}
            icon={Sparkles}
            title={skill.name}
            detail={[skill.purpose, skill.access].filter(Boolean).join("\n")}
            detailLines={4}
            selected={chosen.some(item => item.id === skill.id)}
            onPress={() => {
              onPick({ id: skill.id, label: skill.name })
              onClose()
            }}
          />
        ))}
      </Section>
      {skills.data && !skills.data.skills.length ? (
        <Txt tone="muted" style={styles.none}>
          No skills are set up on your computer.
        </Txt>
      ) : null}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: size.page, paddingBottom: space.sm },
  none: { padding: size.gutter },
})
