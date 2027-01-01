import {
  FileDiff,
  FileMinus,
  FilePlus,
  FileQuestion,
  type LucideIcon,
  CircleCheck,
} from "lucide-react-native"
import { View } from "react-native"
import { query } from "../../api/client"
import { keys } from "../../api/connection"
import type { ChangesList } from "../../api/generated/contract"
import { useRead, useSession } from "../../app/context"
import { useNav } from "../../navigation/routes"
import { Loaded } from "../../app/Loaded"
import { Banner, Empty, Row, Section, size, space, type Tone, Txt } from "../../ui"
import { StyleSheet } from "react-native"

type ChangedFile = ChangesList["files"][number]

export const CHANGE: Record<ChangedFile["status"], { label: string; icon: LucideIcon; tone: Tone }> = {
  added: { label: "Added", icon: FilePlus, tone: "positive" },
  deleted: { label: "Deleted", icon: FileMinus, tone: "danger" },
  untracked: { label: "New, not tracked", icon: FileQuestion, tone: "attention" },
  modified: { label: "Changed", icon: FileDiff, tone: "action" },
}

export const totals = (files: ChangedFile[]) =>
  files.reduce(
    (sum, file) => ({ additions: sum.additions + file.additions, deletions: sum.deletions + file.deletions }),
    { additions: 0, deletions: 0 },
  )

export const counts = ({ additions, deletions }: { additions: number; deletions: number }) =>
  `+${additions} −${deletions}`

export function split(path: string) {
  const at = path.lastIndexOf("/")
  return { name: path.slice(at + 1), folder: at > 0 ? path.slice(0, at) : "" }
}

export function useChanges(projectId: string) {
  const session = useSession()
  return useRead(
    "ChangesList",
    keys.project(session.host.hostId, projectId, "changes"),
    query("/changes", { project: projectId }),
  )
}

export function FileChange({
  file,
  onPress,
  trailing,
  selected,
}: {
  selected?: boolean
  file: ChangedFile
  onPress: () => void
  trailing?: React.ReactNode
}) {
  const { name, folder } = split(file.path)
  const kind = CHANGE[file.status]
  return (
    <Row
      icon={kind.icon}
      iconTone={kind.tone}
      title={name}
      detail={[folder, kind.label].filter(Boolean).join(" · ")}
      detailLines={1}
      meta={counts(file)}
      label={`${file.path}, ${kind.label}, ${file.additions} added, ${file.deletions} removed`}
      onPress={onPress}
      selected={selected}
      control={trailing}
    />
  )
}

export function ChangeList({
  projectId,
  selected,
  onOpen,
}: {
  projectId: string
  selected?: string
  onOpen?: (params: { projectId: string; fileId: string; staged: boolean }) => void
}) {
  const nav = useNav()
  const changes = useChanges(projectId)
  return (
    <Loaded query={changes}>
      {data => (
        <View>
          <View style={styles.head}>
            <Txt as="section">Not committed</Txt>
            <Txt as="label" tone="muted">
              {[
                data.branch ?? "No branch",
                `${data.files.length} ${data.files.length === 1 ? "file" : "files"}`,
                counts(totals(data.files)),
              ]
                .filter(Boolean)
                .join(" · ")}
            </Txt>
          </View>
          <Section>
            {data.files.map(file => (
              <FileChange
                key={file.fileId}
                file={file}
                onPress={() =>
                  (onOpen ?? (params => nav.navigate("Diff", params)))({
                    projectId,
                    fileId: file.fileId,
                    staged: file.staged && !file.unstaged,
                  })
                }
                selected={selected === file.fileId}
              />
            ))}
          </Section>
          {!data.files.length ? <Empty icon={CircleCheck} title="No changes" /> : null}
          {data.truncated ? (
            <Banner
              title="There are more files than the phone lists"
              detail="Open the project on your computer to see them all."
            />
          ) : null}
        </View>
      )}
    </Loaded>
  )
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: size.page, paddingBottom: space.lg, gap: space.xs },
})
