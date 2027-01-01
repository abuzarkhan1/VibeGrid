import { Copy } from "lucide-react-native"
import { StyleSheet, View } from "react-native"
import { describe } from "../api/errors"
import { Utf8Decoder } from "../api/encoding"
import { useBootstrap } from "../app/context"
import { CodeBlock } from "../features/chat/CodeBlock"
import { Markdown } from "../features/chat/Markdown"
import { useResource } from "../features/chat/Thumbnail"
import { useCopy } from "../features/chat/useCopy"
import { useTranscript } from "../features/chat/useTranscript"
import { bytes, languageOf } from "../features/files/text"
import { when } from "../features/activity/when"
import { useNav, useParams } from "../navigation/routes"
import { Banner, Detail, Empty, IconButton, Screen, size, Skeleton, space } from "../ui"

const TEXT = /^(text\/|application\/(json|xml|x-yaml|toml))/
const SHOWN = 200_000
const read = (data: Uint8Array) => new Utf8Decoder().push(data)

export function ArtifactViewer() {
  const { projectId, sessionId, blockId, resourceId } = useParams<"ArtifactViewer">()
  const nav = useNav()
  const copy = useCopy()
  const bootstrap = useBootstrap()
  const { blocks, page } = useTranscript(sessionId)
  const block = blocks.find(item => item.id === blockId)
  const attachment = block?.attachments?.find(item => item.id === resourceId)
  const text = !!attachment && TEXT.test(attachment.mimeType)
  const file = useResource(projectId, resourceId ?? "", text)
  const chat = bootstrap?.sessions.find(item => item.id === sessionId)
  const name = attachment?.name ?? "Output"
  const content = resourceId ? (file.data && text ? read(file.data.bytes) : "") : block?.text ?? ""
  const markdown = !resourceId || languageOf(name) === "markdown"
  return (
    <Screen
      title={name}
      subtitle={chat?.title}
      testID="Screen.35"
      onBack={() => nav.goBack()}
      padded
      trailing={
        content ? (
          <IconButton
            icon={Copy}
            label="Copy all"
            onPress={() => void copy(content, markdown ? "text" : "code")}
          />
        ) : undefined
      }
    >
      {!block ? (
        page.isPending ? (
          <Skeleton rows={4} />
        ) : (
          <Empty
            title="This output is not available"
            detail="It may be further back in the chat, or it was removed."
          />
        )
      ) : (
        <>
          {resourceId && file.isError ? (
            <Banner
              tone="danger"
              title={describe(file.error)}
              action="Load again"
              onAction={() => void file.refetch()}
            />
          ) : null}
          {resourceId && text && file.isPending ? <Skeleton rows={4} /> : null}
          {resourceId && !text ? (
            <Empty
              title="This kind of file is not opened here"
              detail="Open it on your computer. This app does not run active content."
            />
          ) : null}
          {content ? (
            markdown ? (
              <Markdown text={content.slice(0, SHOWN)} />
            ) : (
              <CodeBlock text={content.slice(0, SHOWN)} language={languageOf(name)} />
            )
          ) : null}
          {content.length > SHOWN ? <Banner title="Only the first part is shown" /> : null}
          <View style={styles.facts}>
            <Detail
              label="From"
              value={block.role === "user" ? "Your message" : chat?.providerLabel ?? "The agent"}
            />
            {block.at ? <Detail label="Made" value={when(block.at)} /> : null}
            {attachment ? (
              <Detail label="Type and size" value={`${attachment.mimeType} · ${bytes(attachment.size)}`} />
            ) : null}
          </View>
        </>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({ facts: { gap: space.md, paddingTop: size.gutter } })
