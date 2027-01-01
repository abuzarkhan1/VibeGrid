import {
  ArrowDown,
  ArrowUp,
  FileText,
  Image as ImageIcon,
  Pencil,
  Play,
  RotateCw,
  Sparkles,
  X,
} from "lucide-react-native"
import { useState } from "react"
import { Image, Pressable, ScrollView, StyleSheet, View } from "react-native"
import Animated from "react-native-reanimated"
import type { Session, SessionPage } from "../../api/generated/contract"
import { explain } from "../../api/errors"
import type { Upload } from "../../api/uploads"
import { useSession, useSubmit, useWritable } from "../../app/context"
import type { Draft } from "../../state/composer"
import {
  appear,
  Button,
  Field,
  IconButton,
  pop,
  radius,
  rise,
  Sheet,
  shuffle,
  size,
  space,
  Txt,
  useLook,
  useOverlays,
  vanish,
} from "../../ui"

function Chip({ label, icon: Icon, onRemove }: { label: string; icon: typeof X; onRemove: () => void }) {
  const { theme, reduced } = useLook()
  return (
    <Animated.View
      entering={pop(reduced)}
      exiting={vanish(reduced)}
      layout={shuffle(reduced)}
      style={[styles.chip, { backgroundColor: theme.raised, borderColor: theme.line }]}
    >
      <Icon size={16} color={theme.muted} />
      <Txt as="caption" numberOfLines={1} style={styles.chipText}>
        {label}
      </Txt>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${label}`}
        hitSlop={12}
        onPress={onRemove}
      >
        <X size={16} color={theme.muted} />
      </Pressable>
    </Animated.View>
  )
}

export function ContextTray({
  draftKey,
  draft,
  uploads,
  onOpen,
}: {
  draftKey: string
  draft: Draft
  uploads: Upload[]
  onOpen: (upload: Upload) => void
}) {
  const session = useSession()
  const { theme, reduced } = useLook()
  if (!draft.reply && !draft.context.length && !draft.skills.length && !uploads.length) return null
  return (
    <View style={styles.tray}>
      {draft.reply ? (
        <View style={[styles.reply, { borderColor: theme.signal }]}>
          <Txt as="caption" tone="muted" numberOfLines={2} style={styles.flex}>
            {`Replying to: ${draft.reply.preview}`}
          </Txt>
          <IconButton
            icon={X}
            label="Remove reply"
            onPress={() => session.drafts.change(draftKey, { reply: undefined })}
          />
        </View>
      ) : null}
      <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
        {uploads.map(item => (
          <Animated.View
            key={item.id}
            entering={pop(reduced)}
            exiting={vanish(reduced)}
            layout={shuffle(reduced)}
            style={[
              styles.upload,
              {
                backgroundColor: theme.raised,
                borderColor: item.state === "failed" ? theme.danger : theme.line,
              },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${item.file.name}, ${uploadCopy(item)}`}
              onPress={() => onOpen(item)}
              style={styles.open}
            >
              {item.file.thumbnail ? (
                <Image
                  source={{ uri: `data:image/jpeg;base64,${item.file.thumbnail}` }}
                  style={styles.thumb}
                />
              ) : item.file.mimeType.startsWith("image/") ? (
                <ImageIcon size={size.inline} color={theme.muted} />
              ) : (
                <FileText size={size.inline} color={theme.muted} />
              )}
              <View style={styles.chipText}>
                <Txt as="caption" numberOfLines={1}>
                  {item.file.name}
                </Txt>
                <Txt as="caption" tone={item.state === "failed" ? "danger" : "muted"}>
                  {uploadCopy(item)}
                </Txt>
              </View>
            </Pressable>
            {item.state === "failed" ? (
              <IconButton
                icon={RotateCw}
                label={`Retry ${item.file.name}`}
                onPress={() => session.uploads.retry(item.id)}
              />
            ) : null}
            <IconButton
              icon={X}
              label={`Remove ${item.file.name}`}
              onPress={() => session.uploads.remove(item.id)}
            />
          </Animated.View>
        ))}
        {draft.context.map(item => (
          <Chip
            key={item.id}
            icon={FileText}
            label={item.label}
            onRemove={() =>
              session.drafts.change(draftKey, {
                context: draft.context.filter(other => other.id !== item.id),
              })
            }
          />
        ))}
        {draft.skills.map(item => (
          <Chip
            key={item.id}
            icon={Sparkles}
            label={item.label}
            onRemove={() =>
              session.drafts.change(draftKey, { skills: draft.skills.filter(other => other.id !== item.id) })
            }
          />
        ))}
      </ScrollView>
    </View>
  )
}

export const uploadCopy = (item: Upload) => {
  switch (item.state) {
    case "waiting":
      return "Waiting"
    case "uploading":
      return `${Math.floor((item.sent / Math.max(1, item.file.size)) * 100)}%`
    case "ready":
      return "Ready"
    case "cancelled":
      return "Cancelled"
    case "failed":
      return "Failed"
  }
}

export function QueueTray({ session: target, page }: { session: Session; page: SessionPage }) {
  const submit = useSubmit()
  const writable = useWritable()
  const { theme, reduced } = useLook()
  const { toast } = useOverlays()
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  if (!page.queue.length) return null
  const base = { projectId: target.projectId, sessionId: target.id }
  const act = async (op: Parameters<typeof submit>[0]) => {
    setBusy(true)
    const result = await submit(op, target.turnRevision)
    setBusy(false)
    if (result.state !== "applied") toast(explain(result.code))
    return result.state === "applied"
  }
  const off = !writable || busy
  return (
    <Animated.View entering={rise(reduced)} exiting={vanish(reduced)} style={styles.wrap}>
      <View style={[styles.queue, { borderColor: theme.composerLine, backgroundColor: theme.composer }]}>
        <View style={styles.queueHead}>
          <Txt as="label" tone="muted" style={styles.flex}>
            {page.queuePaused ? `Queue paused · ${page.queue.length}` : `Next up · ${page.queue.length}`}
          </Txt>
          {page.queuePaused ? (
            <Button
              label="Resume"
              icon={Play}
              kind="ghost"
              disabled={off}
              onPress={() => void act({ kind: "queueResume", ...base })}
            />
          ) : null}
        </View>
        {page.queue.map((item, at) => (
          <Animated.View
            key={item.id}
            entering={appear(reduced)}
            exiting={vanish(reduced)}
            layout={shuffle(reduced)}
            style={styles.queued}
          >
            <Txt as="label" numberOfLines={2} style={styles.flex}>
              {item.text}
            </Txt>
            {at > 0 ? (
              <IconButton
                icon={ArrowUp}
                label="Move earlier"
                tone="muted"
                disabled={off}
                onPress={() => void act({ kind: "queueMove", ...base, messageId: item.id, toIndex: at - 1 })}
              />
            ) : null}
            {at < page.queue.length - 1 ? (
              <IconButton
                icon={ArrowDown}
                label="Move later"
                tone="muted"
                disabled={off}
                onPress={() => void act({ kind: "queueMove", ...base, messageId: item.id, toIndex: at + 1 })}
              />
            ) : null}
            <IconButton
              icon={Pencil}
              label="Edit"
              tone="muted"
              disabled={off}
              onPress={() => setEditing({ ...item })}
            />
            <IconButton
              icon={X}
              label="Remove from queue"
              tone="muted"
              disabled={off}
              onPress={() => void act({ kind: "queueCancel", ...base, messageId: item.id })}
            />
          </Animated.View>
        ))}
        <Sheet
          open={!!editing}
          onClose={() => setEditing(null)}
          title="Edit queued message"
          footer={
            <Button
              label="Save"
              kind="primary"
              busy={busy}
              disabled={!editing?.text.trim() || !writable}
              onPress={async () => {
                if (!editing) return
                const ok = await act({
                  kind: "queueEdit",
                  ...base,
                  messageId: editing.id,
                  text: editing.text.trim(),
                })
                if (ok) setEditing(null)
              }}
            />
          }
        >
          <View style={styles.edit}>
            <Field
              label="Message"
              multiline
              value={editing?.text ?? ""}
              onChangeText={text => setEditing(current => current && { ...current, text })}
            />
          </View>
        </Sheet>
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  tray: { gap: space.sm, paddingTop: space.md },
  flex: { flex: 1 },
  reply: {
    flexDirection: "row",
    alignItems: "center",
    borderStartWidth: 3,
    paddingStart: space.md,
    marginHorizontal: space.md,
  },
  chips: { gap: space.sm, paddingHorizontal: space.md },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    minHeight: 36,
  },
  chipText: { maxWidth: 180, flexShrink: 1 },
  open: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: size.touch, flexShrink: 1 },
  upload: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    borderWidth: 1,
    borderRadius: radius.control,
    paddingStart: space.sm,
  },
  thumb: { width: 36, height: 36, borderRadius: radius.code },
  wrap: { paddingHorizontal: size.dock },
  queue: {
    width: "100%",
    maxWidth: size.readable - size.dock * 2,
    alignSelf: "center",
    marginTop: space.sm,
    paddingHorizontal: size.gutter,
    paddingVertical: space.xs,
    borderWidth: 1,
    borderRadius: radius.card,
  },
  queueHead: { flexDirection: "row", alignItems: "center", minHeight: 32 },
  queued: { flexDirection: "row", alignItems: "center" },
  edit: { paddingHorizontal: size.page },
})
