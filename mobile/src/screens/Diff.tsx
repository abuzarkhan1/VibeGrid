import type { FlashListRef } from "@shopify/flash-list"
import { ArrowDown, ArrowUp, Copy, WrapText, X } from "lucide-react-native"
import { useEffect, useMemo, useRef, useState } from "react"
import { StyleSheet, View } from "react-native"
import { query } from "../api/client"
import { keys } from "../api/connection"
import { usePrefs, useRead, useSession } from "../app/context"
import { useCopy } from "../features/chat/useCopy"
import { ChangeList, split } from "../features/git/ChangeList"
import { DiffView } from "../features/git/DiffView"
import { copyRows, type DiffRow, diffRows } from "../features/git/diffLines"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { MasterDetail } from "../navigation/MasterDetail"
import { useNav, useParams } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import { Banner, Button, Empty, IconButton, Screen, space, Txt } from "../ui"

const LABEL: Record<string, string> = {
  added: "Added",
  deleted: "Deleted",
  untracked: "New",
  modified: "Changed",
}

type Target = { projectId: string; fileId: string; staged?: boolean }

function DiffPane({ projectId, fileId, staged }: Target) {
  const nav = useNav()
  const session = useSession()
  const copy = useCopy()
  const wrapFirst = usePrefs(prefs => prefs.wrapCode)
  const [wrap, setWrap] = useState(wrapFirst)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [hunk, setHunk] = useState(0)
  const list = useRef<FlashListRef<DiffRow>>(null)
  const diff = useRead(
    "Diff",
    keys.project(session.host.hostId, projectId, "diff", fileId, !!staged),
    query("/diff", { project: projectId, file: fileId, staged: staged ? 1 : undefined }),
    { staleTime: 0 },
  )
  const rows = useMemo(() => diffRows(diff.data?.hunks ?? []), [diff.data])
  const total = diff.data?.hunks.length ?? 0
  const revision = diff.data?.revision
  useEffect(() => setPicked(new Set()), [revision])
  const jump = (to: number) => {
    const index = rows.findIndex(row => row.kind === "hunk" && row.hunk === to)
    if (index < 0) return
    setHunk(to)
    void list.current?.scrollToIndex({ index, animated: false })
  }
  const { name, folder } = split(diff.data?.path ?? "")
  return (
    <Screen
      title={name || "Change"}
      subtitle={[LABEL[diff.data?.status ?? ""], staged ? "Staged" : null, folder]
        .filter(Boolean)
        .join(" · ")}
      testID="Screen.12"
      onBack={() => nav.goBack()}
      scroll={false}
      banner={<ConnectionStrip />}
      trailing={
        <>
          <IconButton
            icon={ArrowUp}
            label="Previous change"
            disabled={hunk <= 0}
            onPress={() => jump(hunk - 1)}
          />
          <IconButton
            icon={ArrowDown}
            label="Next change"
            disabled={hunk >= total - 1}
            onPress={() => jump(hunk + 1)}
          />
          <IconButton icon={WrapText} label="Wrap lines" selected={wrap} onPress={() => setWrap(!wrap)} />
        </>
      }
      footer={
        picked.size ? (
          <View style={styles.bar}>
            <Txt as="label" style={styles.flex}>
              {`${picked.size} ${picked.size === 1 ? "line" : "lines"} selected`}
            </Txt>
            <Button
              label="Copy"
              icon={Copy}
              kind="primary"
              onPress={() => void copy(copyRows(rows, picked), "code")}
            />
            <IconButton icon={X} label="Clear selection" onPress={() => setPicked(new Set())} />
          </View>
        ) : undefined
      }
    >
      <Loaded query={diff}>
        {data => (
          <>
            {data.truncated ? (
              <Banner
                tone="attention"
                title="This is not the whole change"
                detail="It is too large for the phone. Open it on your computer to see all of it."
              />
            ) : null}
            {data.binary ? (
              <Empty title="This is not a text file" detail="The change can not be shown line by line." />
            ) : !rows.length ? (
              <Empty
                title="Nothing to compare"
                detail="The file may have changed since you opened the list."
              />
            ) : (
              <DiffView
                rows={rows}
                wrap={wrap}
                picked={picked}
                listRef={list}
                onHunk={setHunk}
                onPick={key =>
                  setPicked(current => {
                    const next = new Set(current)
                    if (!next.delete(key)) next.add(key)
                    return next
                  })
                }
              />
            )}
          </>
        )}
      </Loaded>
    </Screen>
  )
}

export function Diff() {
  const params = useParams<"Diff">()
  const nav = useNav()
  return (
    <MasterDetail
      master={
        <Screen title="Changed files">
          <ChangeList
            projectId={params.projectId}
            selected={params.fileId}
            onOpen={next => nav.setParams(next as never)}
          />
        </Screen>
      }
    >
      <DiffPane key={`${params.fileId}:${!!params.staged}`} {...params} />
    </MasterDetail>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: space.sm },
  flex: { flex: 1 },
})
