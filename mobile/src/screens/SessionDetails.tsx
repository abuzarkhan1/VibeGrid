import {
  Archive,
  Bookmark,
  FileDiff,
  FileDown,
  Flag,
  GitBranch,
  History,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
} from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { query } from "../api/client"
import { keys } from "../api/connection"
import { explain } from "../api/errors"
import type { Checkpoints, Operation } from "../api/generated/contract"
import { useBootstrap, useGrant, useRead, useSession, useSubmit, useWritable } from "../app/context"
import { when } from "../features/activity/when"
import { tokens } from "../features/chat/blocks"
import { ExportSheet } from "../features/chat/ExportSheet"
import { useModelName } from "../features/chat/ModelPicker"
import { useTranscript } from "../features/chat/useTranscript"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useArchive } from "../features/home/SessionMenu"
import { useNav, useParams } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import {
  Banner,
  Button,
  Detail,
  Field,
  Row,
  Screen,
  Section,
  Sheet,
  size,
  space,
  StatusPill,
  type RunStatus,
  Txt,
  useFeedback,
  useOverlays,
} from "../ui"

type Point = Checkpoints["checkpoints"][number]
const GOAL = { active: "In progress", paused: "Paused", achieved: "Reached", blocked: "Blocked" } as const

export function SessionDetails() {
  const { projectId, sessionId } = useParams<"SessionDetails">()
  const nav = useNav()
  const session = useSession()
  const bootstrap = useBootstrap()
  const submit = useSubmit()
  const archive = useArchive()
  const writable = useWritable()
  const feedback = useFeedback()
  const { toast } = useOverlays()
  const { page } = useTranscript(sessionId)
  const target = bootstrap?.sessions.find(item => item.id === sessionId) ?? page.data?.session
  const project = bootstrap?.projects.find(item => item.id === projectId)
  const model = useModelName(projectId, target?.model)
  const manage = useGrant(projectId, "manage")
  const restore = useGrant(projectId, "restore")
  const canExport = useGrant(projectId, "export")
  const host = session.host.hostId
  const scope = { project: projectId, session: sessionId }
  const goals = useRead("Goals", keys.project(host, projectId, "goals", sessionId), query("/goals", scope))
  const points = useRead(
    "Checkpoints",
    keys.project(host, projectId, "checkpoints", sessionId),
    query("/checkpoints", scope),
  )
  const trees = useRead(
    "Worktrees",
    keys.project(host, projectId, "worktrees"),
    query("/worktrees", { project: projectId }),
  )
  const [title, setTitle] = useState<string | null>(null)
  const [goal, setGoal] = useState<string | null>(null)
  const [erase, setErase] = useState<string | null>(null)
  const [point, setPoint] = useState<Point | null>(null)
  const [branch, setBranch] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [busy, setBusy] = useState(false)

  if (!target) {
    return (
      <Screen title="Details" testID="Screen.36" onBack={() => nav.goBack()}>
        <Loaded query={page}>{() => null}</Loaded>
      </Screen>
    )
  }
  const active = target.status === "running" || target.status === "waiting"
  const base = { projectId, sessionId }
  const run = async (op: Operation, done?: string, revision = target.turnRevision) => {
    setBusy(true)
    const result = await submit(op, revision)
    setBusy(false)
    if (result.state === "applied") {
      feedback.confirm()
      if (done) toast(done)
      return true
    }
    toast(
      result.state === "unknown"
        ? "It is not clear whether this finished. Check on your computer before you try again."
        : explain(result.code),
    )
    return false
  }
  const goalState = goals.data?.goal
  const context = page.data?.context
  const off = !writable || busy

  return (
    <View style={styles.fill}>
      <Screen
        title="Chat details"
        testID="Screen.36"
        onBack={() => nav.goBack()}
        banner={<ConnectionStrip />}
      >
        <View style={styles.top}>
          <Txt as="large" accessibilityRole="header">
            {target.title}
          </Txt>
          <StatusPill status={target.status as RunStatus} />
        </View>
        <Section>
          <View style={styles.facts}>
            <Detail
              label="Project"
              value={[project?.name, target.branch ?? project?.branch].filter(Boolean).join(" · ")}
            />
            <Detail
              label="Agent and model"
              value={[target.providerLabel, model].filter(Boolean).join(" · ")}
            />
            {context ? (
              <Detail
                label="Context"
                value={
                  context.limit
                    ? `${tokens(context.used)} of ${tokens(context.limit)} tokens`
                    : `${tokens(context.used)} tokens used`
                }
              />
            ) : null}
            <Detail label="Chat ID" value={target.id} code />
          </View>
        </Section>
        <Section title="Actions">
          {manage ? (
            <>
              <Row icon={Pencil} title="Rename" disabled={off} onPress={() => setTitle(target.title)} />
              <Row
                icon={target.pinned ? PinOff : Pin}
                title={target.pinned ? "Unpin" : "Pin"}
                disabled={off}
                onPress={() => void run({ kind: "pin", ...base, pinned: !target.pinned })}
              />
            </>
          ) : null}
          <Row
            icon={FileDiff}
            title="Changes in this project"
            chevron
            onPress={() => nav.navigate("Changes", base)}
          />
          <Row icon={Bookmark} title="Bookmarks" chevron onPress={() => nav.navigate("Bookmarks")} />
          {canExport ? <Row icon={FileDown} title="Export" onPress={() => setExporting(true)} /> : null}
        </Section>
        <Section title="Goal">
          <Loaded query={goals} rows={1}>
            {() => (
              <View style={styles.block}>
                {goalState ? (
                  <>
                    <Txt>{goalState.text}</Txt>
                    <Txt as="label" tone="muted">
                      {GOAL[goalState.state]}
                    </Txt>
                  </>
                ) : (
                  <Txt tone="muted">No goal is set.</Txt>
                )}
                {manage ? (
                  <View style={styles.buttons}>
                    <Button
                      label={goalState ? "Change" : "Set a goal"}
                      icon={Flag}
                      disabled={off}
                      onPress={() => setGoal(goalState?.text ?? "")}
                    />
                    {goalState && (goalState.state === "active" || goalState.state === "paused") ? (
                      <Button
                        label={goalState.state === "active" ? "Pause" : "Resume"}
                        disabled={off}
                        onPress={() =>
                          void run({
                            kind: "updateGoal",
                            ...base,
                            goalAction: goalState.state === "active" ? "pause" : "resume",
                          })
                        }
                      />
                    ) : null}
                    {goalState ? (
                      <Button
                        label="Clear"
                        kind="ghost"
                        disabled={off}
                        onPress={() => void run({ kind: "updateGoal", ...base, goalAction: "clear" })}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            )}
          </Loaded>
        </Section>
        <Section
          title="Checkpoints"
          trailing={
            restore ? (
              <Button
                label="Create"
                icon={Plus}
                kind="ghost"
                disabled={off || active}
                onPress={() => void run({ kind: "createCheckpoint", ...base }, "Checkpoint created")}
              />
            ) : undefined
          }
        >
          <Loaded query={points} rows={1}>
            {data => (
              <>
                {data.checkpoints.map(item => (
                  <Row
                    key={item.id}
                    icon={History}
                    title={when(item.at)}
                    detail={[
                      item.files ? `${item.files} changed ${item.files === 1 ? "file" : "files"}` : null,
                      item.excluded,
                      item.restorable ? null : "Can not be restored",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    disabled={!restore || !item.restorable || off || active}
                    onPress={() => setPoint(item)}
                  />
                ))}
                {!data.checkpoints.length ? (
                  <Txt tone="muted" style={styles.block}>
                    No checkpoints yet.
                  </Txt>
                ) : null}
              </>
            )}
          </Loaded>
        </Section>
        <Section
          title="Worktrees"
          trailing={
            manage ? (
              <Button label="Create" icon={Plus} kind="ghost" disabled={off} onPress={() => setBranch("")} />
            ) : undefined
          }
        >
          <Loaded query={trees} rows={1}>
            {data => (
              <>
                {data.worktrees.map(item => (
                  <Row
                    key={item.id}
                    icon={GitBranch}
                    title={item.name}
                    detail={[
                      item.branch,
                      item.main ? "Main folder" : null,
                      item.missing ? "Folder missing" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                ))}
              </>
            )}
          </Loaded>
        </Section>
        {manage ? (
          <Section title="Remove">
            <Row
              icon={Archive}
              title="Archive"
              detail={active ? "Stop the agent or wait for it first" : "You can restore it later"}
              disabled={off || active}
              onPress={() => {
                void archive(target).then(ok => {
                  if (ok) nav.popToTop()
                })
              }}
            />
            <Row
              icon={Trash2}
              iconTone="danger"
              title="Delete"
              detail={active ? "Stop the agent or wait for it first" : "Your computer asks to confirm"}
              disabled={off || active}
              onPress={() => setErase("")}
            />
          </Section>
        ) : null}
      </Screen>
      <Sheet
        open={title !== null}
        onClose={() => setTitle(null)}
        title="Rename"
        footer={
          <Button
            label="Save"
            kind="primary"
            busy={busy}
            disabled={!title?.trim() || title.trim() === target.title || !writable}
            onPress={() =>
              void run({ kind: "rename", ...base, title: (title ?? "").trim() }, "Renamed").then(
                ok => ok && setTitle(null),
              )
            }
          />
        }
      >
        <View style={styles.sheet}>
          <Field label="Name" value={title ?? ""} maxLength={200} onChangeText={setTitle} autoFocus />
        </View>
      </Sheet>
      <Sheet
        open={goal !== null}
        onClose={() => setGoal(null)}
        title="Goal"
        footer={
          <Button
            label="Save"
            kind="primary"
            busy={busy}
            disabled={!goal?.trim() || !writable}
            onPress={() =>
              void run({ kind: "updateGoal", ...base, goalAction: "set", goal: (goal ?? "").trim() }).then(
                ok => ok && setGoal(null),
              )
            }
          />
        }
      >
        <View style={styles.sheet}>
          <Field
            label="What should this chat reach?"
            help={active ? "The agent sees it on its next turn." : "The agent keeps working towards it."}
            multiline
            value={goal ?? ""}
            maxLength={4000}
            onChangeText={setGoal}
          />
        </View>
      </Sheet>
      <Sheet
        open={branch !== null}
        onClose={() => setBranch(null)}
        title="New worktree"
        footer={
          <Button
            label="Create"
            kind="primary"
            busy={busy}
            disabled={!branch?.trim() || !writable}
            onPress={() =>
              void run(
                { kind: "createWorktree", projectId, name: (branch ?? "").trim() },
                "Worktree created",
                project?.revision ?? "0",
              ).then(ok => ok && setBranch(null))
            }
          />
        }
      >
        <View style={styles.sheet}>
          <Field
            label="Name"
            value={branch ?? ""}
            maxLength={100}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setBranch}
          />
          <Txt tone="muted">Makes a new folder and branch on your computer.</Txt>
        </View>
      </Sheet>
      <Sheet
        open={!!point}
        onClose={() => setPoint(null)}
        title="Restore this checkpoint?"
        footer={
          <Button
            label="Ask your computer to restore"
            kind="danger"
            busy={busy}
            disabled={!writable || active}
            onPress={() =>
              point &&
              void run({ kind: "restoreCheckpoint", ...base, checkpointId: point.id }, "Restored").then(
                ok => ok && setPoint(null),
              )
            }
          />
        }
      >
        {point ? (
          <View style={styles.sheet}>
            <Banner
              tone="attention"
              title="Files in this project will change"
              detail="Confirm it on your computer within a minute. A backup is saved first."
            />
            <Detail label="Made" value={when(point.at)} />
            <Detail label="Changed files" value={String(point.files)} />
            {point.revision ? <Detail label="Revision" value={point.revision} code /> : null}
            {point.excluded ? <Detail label="Not included" value={point.excluded} /> : null}
            <Button
              label="See what has changed now"
              icon={FileDiff}
              onPress={() => {
                setPoint(null)
                nav.navigate("Changes", base)
              }}
            />
          </View>
        ) : null}
      </Sheet>
      <Sheet
        open={erase !== null}
        onClose={() => setErase(null)}
        title="Delete this chat?"
        footer={
          <Button
            label="Ask your computer to delete it"
            kind="danger"
            busy={busy}
            disabled={erase?.trim() !== target.title || !writable}
            onPress={async () => {
              if (await run({ kind: "deleteSession", ...base, confirmTitle: target.title }, "Deleted")) {
                setErase(null)
                nav.popToTop()
              }
            }}
          />
        }
      >
        <View style={styles.sheet}>
          <Txt>
            The messages can not be brought back. Files the agent changed stay as they are. Your computer asks
            for a confirmation too. Someone needs to be there within a minute.
          </Txt>
          <Detail label="Name" value={target.title} />
          <Field
            label="Type the name to continue"
            value={erase ?? ""}
            onChangeText={setErase}
            autoCorrect={false}
          />
        </View>
      </Sheet>
      <ExportSheet open={exporting} target={target} onClose={() => setExporting(false)} />
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { paddingHorizontal: size.page, paddingBottom: space.lg, gap: space.sm },
  facts: { padding: size.gutter, gap: space.lg },
  block: { padding: size.gutter, gap: space.sm },
  buttons: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  sheet: { paddingHorizontal: size.page, gap: space.md },
})
