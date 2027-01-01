import { useQuery } from "@tanstack/react-query"
import { FileText, ImageOff } from "lucide-react-native"
import { type ComponentRef, useRef } from "react"
import { Image, Pressable, StyleSheet, type View } from "react-native"
import { keys } from "../../api/connection"
import { query } from "../../api/client"
import { toBase64 } from "../../api/encoding"
import { ApiError } from "../../api/errors"
import type { Block } from "../../api/generated/contract"
import { useApp, usePorts, useSession } from "../../app/context"
import { radius, size, space, Txt, useLook } from "../../ui"
import { expandFrom } from "../../ui/expand"

const IMAGE = /^image\/(png|jpeg|webp|gif)$/
const RANGE = 1024 * 1024
const MOST = 10 * 1024 * 1024

export function useResource(projectId: string, resourceId: string, enabled = true) {
  const session = useSession()
  return useQuery({
    queryKey: keys.project(session.host.hostId, projectId, "resource", resourceId),
    enabled,
    staleTime: Infinity,
    gcTime: 60000,
    queryFn: async ({ signal }) => {
      const parts: Uint8Array[] = []
      let size = 0
      let total = 0
      let type = ""
      do {
        const path = query(`/resources/${encodeURIComponent(resourceId)}`, {
          project: projectId,
          offset: size,
        })
        const part = await session.client.bytes(path, signal)
        total = part.total || part.bytes.length
        type = part.type
        if (total > MOST) throw new ApiError("too_large", "too_large")
        parts.push(part.bytes)
        size += part.bytes.length
        if (!part.bytes.length || part.bytes.length < RANGE) break
      } while (size < total)
      const whole = new Uint8Array(size)
      let at = 0
      for (const part of parts) {
        whole.set(part, at)
        at += part.length
      }
      return {
        type,
        size,
        uri: IMAGE.test(type) ? `data:${type};base64,${toBase64(whole)}` : null,
        bytes: whole,
      }
    },
  })
}

type Attachment = NonNullable<Block["attachments"]>[number]

export function Thumbnail({
  projectId,
  attachment,
  onOpen,
}: {
  projectId: string
  attachment: Attachment
  onOpen: () => void
}) {
  const { theme } = useLook()
  const { saving } = useApp()
  const { clock } = usePorts()
  const frame = useRef<ComponentRef<typeof View>>(null)
  const picture = IMAGE.test(attachment.mimeType)
  const { data, isError, refetch } = useResource(projectId, attachment.id, picture && !saving())
  const open = () => {
    if (data?.uri)
      frame.current?.measureInWindow((x, y, width, height) =>
        expandFrom({ x, y, width, height }, clock.now()),
      )
    onOpen()
  }
  return (
    <Pressable
      ref={frame}
      accessibilityRole={picture ? "imagebutton" : "button"}
      accessibilityLabel={`${attachment.name}${isError ? ", could not load, tap to retry" : ""}`}
      onPress={() => (isError ? void refetch() : open())}
      style={[styles.frame, { borderColor: theme.line, backgroundColor: theme.surface }]}
    >
      {data?.uri ? (
        <Image source={{ uri: data.uri }} style={styles.image} resizeMode="cover" resizeMethod="resize" />
      ) : isError ? (
        <ImageOff size={size.icon} color={theme.muted} />
      ) : (
        <FileText size={size.icon} color={theme.muted} />
      )}
      <Txt as="caption" tone="muted" numberOfLines={1} style={styles.name}>
        {isError ? "Tap to retry" : attachment.name}
      </Txt>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  frame: {
    width: 160,
    minHeight: 112,
    borderWidth: 1,
    borderRadius: radius.message,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  image: { width: 158, height: 88 },
  name: { paddingHorizontal: space.sm, paddingBottom: space.sm },
})
