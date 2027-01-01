import { FileText, RotateCw, Trash2 } from "lucide-react-native"
import { Image, StyleSheet, View } from "react-native"
import { useQuery } from "@tanstack/react-query"
import { useStore } from "zustand"
import { explain } from "../api/errors"
import { fromBase64, toBase64 } from "../api/encoding"
import { useBootstrap, usePorts, useSession } from "../app/context"
import { bytes } from "../features/files/text"
import { uploadCopy } from "../features/chat/Trays"
import { useNav, useParams } from "../navigation/routes"
import { Banner, Button, Detail, Empty, radius, Screen, size, space, Txt, useLook } from "../ui"

const PART = 256 * 1024
const MOST = 12 * 1024 * 1024

export function AttachmentPreview() {
  const { uploadId } = useParams<"AttachmentPreview">()
  const nav = useNav()
  const session = useSession()
  const { picker } = usePorts()
  const { theme } = useLook()
  const bootstrap = useBootstrap()
  const upload = useStore(session.uploads.store, view => view.uploads.find(item => item.id === uploadId))
  const file = upload?.file
  const picture = !!file?.mimeType.startsWith("image/")
  const image = useQuery({
    queryKey: ["picked", uploadId],
    enabled: picture && !!file && file.size <= MOST,
    gcTime: 0,
    staleTime: Infinity,
    queryFn: async ({ signal }) => {
      const whole = new Uint8Array(file?.size ?? 0)
      for (let at = 0; at < whole.length && !signal.aborted; at += PART) {
        whole.set(fromBase64(await picker.read(uploadId, at, PART)), at)
      }
      return `data:${file?.mimeType};base64,${toBase64(whole)}`
    },
  })
  if (!upload || !file) {
    return (
      <Screen title="Attachment" testID="Screen.33" onBack={() => nav.goBack()}>
        <Empty title="This attachment was removed" />
      </Screen>
    )
  }
  const project = bootstrap?.projects.find(item => item.id === upload.projectId)
  const share = Math.min(1, upload.sent / Math.max(1, file.size))
  return (
    <Screen
      title={file.name}
      testID="Screen.33"
      onBack={() => nav.goBack()}
      padded
      footer={
        <>
          {upload.state === "failed" ? (
            <Button
              label="Try again"
              icon={RotateCw}
              kind="primary"
              onPress={() => session.uploads.retry(uploadId)}
            />
          ) : null}
          <Button
            label={upload.state === "uploading" ? "Cancel and remove" : "Remove from message"}
            icon={Trash2}
            onPress={() => {
              session.uploads.remove(uploadId)
              nav.goBack()
            }}
          />
        </>
      }
    >
      {picture && (image.data || file.thumbnail) ? (
        <Image
          source={{ uri: image.data ?? `data:image/jpeg;base64,${file.thumbnail}` }}
          accessibilityLabel={file.name}
          resizeMode="contain"
          style={[styles.image, { backgroundColor: theme.surface }]}
        />
      ) : (
        <View style={[styles.image, styles.center, { backgroundColor: theme.surface }]}>
          <FileText size={48} color={theme.muted} />
        </View>
      )}
      {upload.state === "failed" ? (
        <Banner tone="danger" title="This did not upload" detail={explain(upload.code)} />
      ) : (
        <View accessible accessibilityLabel={`Upload, ${uploadCopy(upload)}`} style={styles.progress}>
          <Txt as="label">{upload.state === "ready" ? "Ready to send" : uploadCopy(upload)}</Txt>
          <View style={[styles.track, { backgroundColor: theme.raised }]}>
            <View style={[styles.bar, { width: `${share * 100}%`, backgroundColor: theme.signal }]} />
          </View>
        </View>
      )}
      <Detail label="Goes to" value={`${project?.name ?? "Project"} on ${session.host.name}`} />
      <Detail label="Type" value={file.mimeType} />
      <Detail
        label="Size"
        value={[bytes(file.size), file.width ? `${file.width} × ${file.height}` : null]
          .filter(Boolean)
          .join(" · ")}
      />
      <Txt as="label" tone="muted">
        {picture ? "Location and camera details were removed." : "The agent sees it once you send."}
      </Txt>
    </Screen>
  )
}

const styles = StyleSheet.create({
  image: { width: "100%", height: 280, borderRadius: radius.message },
  center: { alignItems: "center", justifyContent: "center" },
  progress: { gap: space.sm },
  track: { height: size.touch / 8, borderRadius: radius.pill, overflow: "hidden" },
  bar: { height: "100%" },
})
