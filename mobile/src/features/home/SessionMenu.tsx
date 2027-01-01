import { Archive, Info, Pin, PinOff } from "lucide-react-native"
import { explain } from "../../api/errors"
import type { Session } from "../../api/generated/contract"
import { useGrant, useSubmit, useWritable } from "../../app/context"
import { useNav } from "../../navigation/routes"
import { Row, Section, Sheet, useOverlays } from "../../ui"

export function useArchive() {
  const submit = useSubmit()
  const { toast } = useOverlays()
  return async (session: Session) => {
    const base = { projectId: session.projectId, sessionId: session.id }
    const result = await submit({ kind: "archive", ...base }, session.turnRevision)
    if (result.state !== "applied") {
      toast(explain(result.code))
      return false
    }
    toast({
      text: "Archived",
      action: "Undo",
      onAction: () => {
        void submit({ kind: "restoreSession", ...base }, session.turnRevision).then(undone => {
          if (undone.state !== "applied") toast(explain(undone.code))
        })
      },
    })
    return true
  }
}

export function SessionMenu({ session, onClose }: { session: Session | null; onClose: () => void }) {
  const nav = useNav()
  const submit = useSubmit()
  const archive = useArchive()
  const writable = useWritable()
  const manage = useGrant(session?.projectId, "manage")
  const { toast } = useOverlays()
  const active = session?.status === "running" || session?.status === "waiting"
  return (
    <Sheet open={!!session} onClose={onClose} title={session?.title ?? ""}>
      {session ? (
        <Section>
          {manage ? (
            <>
              <Row
                icon={session.pinned ? PinOff : Pin}
                title={session.pinned ? "Unpin on your computer" : "Pin on your computer"}
                disabled={!writable}
                onPress={() => {
                  onClose()
                  void submit(
                    {
                      kind: "pin",
                      projectId: session.projectId,
                      sessionId: session.id,
                      pinned: !session.pinned,
                    },
                    session.turnRevision,
                  ).then(result => result.state !== "applied" && toast(explain(result.code)))
                }}
              />
              <Row
                icon={Archive}
                title="Archive"
                detail={active ? "Stop the agent or wait for it first" : undefined}
                disabled={!writable || active}
                onPress={() => {
                  onClose()
                  void archive(session)
                }}
              />
            </>
          ) : null}
          <Row
            icon={Info}
            title="Details"
            onPress={() => {
              onClose()
              nav.navigate("SessionDetails", { projectId: session.projectId, sessionId: session.id })
            }}
          />
        </Section>
      ) : null}
    </Sheet>
  )
}
