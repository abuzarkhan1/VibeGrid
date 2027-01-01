import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  Folder,
  type LucideIcon,
  Pin,
  ShieldAlert,
} from "lucide-react-native"
import { memo } from "react"
import { Pressable, StyleSheet, View } from "react-native"
import type { Pending, Session } from "../../api/generated/contract"
import { Pulse, radius, type Tone, Txt, useLook } from "../../ui"
import { Stamp } from "./Stamp"

type Mark = { label: string; icon: LucideIcon; tone: Tone }

export function markOf(session: Session, request?: Pending, unread?: boolean): Mark | null {
  if (request?.kind === "question") return { label: "Input", icon: CircleHelp, tone: "asking" }
  if (request) return { label: "Approval", icon: ShieldAlert, tone: "attention" }
  if (session.status === "running") return { label: "Working", icon: CircleDashed, tone: "working" }
  if (session.status === "waiting") return { label: "Needs you", icon: CircleHelp, tone: "asking" }
  if (session.status === "failed") return { label: "Failed", icon: CircleAlert, tone: "danger" }
  if (unread) return { label: "Done", icon: CircleCheck, tone: "positive" }
  return null
}

export const SessionRow = memo(function SessionRow({
  session,
  request,
  project,
  onPress,
  onLongPress,
  selected,
  unread,
  slim,
  testID,
}: {
  session: Session
  request?: Pending
  project?: string
  onPress: () => void
  onLongPress?: () => void
  selected?: boolean
  unread?: boolean
  slim?: boolean
  testID?: string
}) {
  const { theme } = useLook()
  const mark = markOf(session, request, unread)
  const Icon = mark?.icon
  const since = session.status === "running" && !request ? session.startedAt : undefined
  const where = [project, session.branch].filter(Boolean)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        session.title,
        project,
        mark?.label,
        unread ? "unread" : null,
        session.pinned ? "pinned" : null,
      ]
        .filter(Boolean)
        .join(", ")}
      accessibilityState={{ selected }}
      accessibilityActions={onLongPress ? [{ name: "options", label: "Options" }] : undefined}
      onAccessibilityAction={() => onLongPress?.()}
      onPress={onPress}
      onLongPress={onLongPress}
      testID={testID}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        slim && styles.slim,
        (pressed || hovered || selected) && { backgroundColor: theme.raised },
      ]}
    >
      <View style={styles.top}>
        <View style={[styles.icon, slim && styles.faded]}>
          <Folder size={18} color={theme.muted} />
        </View>
        <Txt numberOfLines={slim ? 1 : 2} medium={unread} tone={slim ? "muted" : "text"} style={styles.flex}>
          {session.title}
        </Txt>
        <View style={styles.end}>
          {session.pinned ? <Pin size={13} color={theme.muted} /> : null}
          {mark && Icon ? (
            <>
              {mark.tone === "working" ? <Pulse size={14} /> : <Icon size={15.6} color={theme[mark.tone]} />}
              {since ? (
                <Stamp at={since} tone={mark.tone} label={mark.label} />
              ) : (
                <Txt as="meta" strong tone={mark.tone}>
                  {mark.label}
                </Txt>
              )}
            </>
          ) : (
            <Stamp at={session.updatedAt} tone="muted" />
          )}
        </View>
      </View>
      {slim ? null : (
        <View style={styles.under}>
          <Txt as="meta" tone={request ? "text" : "muted"} numberOfLines={1} style={styles.flex}>
            {request ? request.title : where.join(" · ") || session.providerLabel}
          </Txt>
          {request || where.length ? (
            <Txt as="meta" tone="muted" numberOfLines={1}>
              {session.providerLabel}
            </Txt>
          ) : null}
        </View>
      )}
    </Pressable>
  )
})

const styles = StyleSheet.create({
  row: {
    marginHorizontal: 7,
    marginVertical: 2,
    paddingHorizontal: 10.5,
    paddingVertical: 10,
    borderRadius: radius.card,
    gap: 3.5,
  },
  slim: { minHeight: 44, paddingVertical: 8, justifyContent: "center" },
  top: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  icon: { width: 20, height: 23, alignItems: "flex-start", justifyContent: "center" },
  faded: { opacity: 0.4 },
  flex: { flex: 1 },
  end: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 23 },
  under: { flexDirection: "row", alignItems: "center", gap: 7, paddingStart: 28, minHeight: 17 },
})
