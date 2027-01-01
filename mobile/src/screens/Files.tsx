import { File as FileIcon, FileSymlink, Folder } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { query } from "../api/client"
import { keys } from "../api/connection"
import type { File } from "../api/generated/contract"
import { useBootstrap, useRead, useSession } from "../app/context"
import { bytes } from "../features/files/text"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useRefresh } from "../features/home/useRefresh"
import { useNav, useParams } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import { Banner, Empty, Field, Row, Screen, Section, size, space, useOverlays } from "../ui"

const RANK = { folder: 0, file: 1, link: 1 } as const
const ICON = { folder: Folder, file: FileIcon, link: FileSymlink } as const

export const sortFiles = (entries: File[], text: string) =>
  entries
    .filter(item => item.name.toLowerCase().includes(text.trim().toLowerCase()))
    .sort((one, two) => RANK[one.kind] - RANK[two.kind] || one.name.localeCompare(two.name))

export function Files() {
  const { projectId, folderId } = useParams<"Files">()
  const nav = useNav()
  const session = useSession()
  const project = useBootstrap()?.projects.find(item => item.id === projectId)
  const { refreshing, onRefresh } = useRefresh()
  const { toast } = useOverlays()
  const [text, setText] = useState("")
  const files = useRead(
    "FileList",
    keys.project(session.host.hostId, projectId, "files", folderId ?? ""),
    query("/files", { project: projectId, folder: folderId }),
  )
  const path = files.data?.path ?? ""
  return (
    <Screen
      title={path.split("/").pop() || "Files"}
      subtitle={[project?.name, ...path.split("/").filter(Boolean)].filter(Boolean).join(" › ")}
      testID="Screen.17"
      onBack={() => nav.goBack()}
      banner={<ConnectionStrip />}
      onRefresh={onRefresh}
      refreshing={refreshing}
    >
      <View style={styles.search}>
        <Field
          label="Filter this folder"
          value={text}
          onChangeText={setText}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>
      <Loaded query={files}>
        {data => {
          const shown = sortFiles(data.entries, text)
          return (
            <>
              <Section>
                {shown.map(item => (
                  <Row
                    key={item.id}
                    icon={ICON[item.kind]}
                    iconTone={item.kind === "folder" ? "text" : "muted"}
                    title={item.name}
                    detail={item.kind === "link" ? "Shortcut" : undefined}
                    meta={item.kind === "file" && item.size !== undefined ? bytes(item.size) : undefined}
                    chevron={item.kind === "folder"}
                    onPress={() =>
                      item.kind === "folder"
                        ? nav.push("Files", { projectId, folderId: item.id })
                        : item.kind === "file"
                        ? nav.navigate("Reader", { projectId, fileId: item.id })
                        : toast("Shortcuts can only be opened on your computer.")
                    }
                  />
                ))}
              </Section>
              {!shown.length ? (
                <Empty
                  title={data.entries.length ? "Nothing matches" : "This folder is empty"}
                  action={data.entries.length ? "Clear" : undefined}
                  onAction={() => setText("")}
                />
              ) : null}
              {data.truncated ? <Banner title="This folder has more files than the phone lists" /> : null}
            </>
          )
        }}
      </Loaded>
    </Screen>
  )
}

const styles = StyleSheet.create({ search: { paddingHorizontal: size.page, paddingBottom: space.lg } })
