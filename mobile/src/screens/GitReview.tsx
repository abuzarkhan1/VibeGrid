import { GitCommitHorizontal, Minus, Plus, Upload, CircleCheck } from "lucide-react-native"
import { useState } from "react"
import { StyleSheet, View } from "react-native"
import { explain } from "../api/errors"
import type { ChangesList, Operation } from "../api/generated/contract"
import { useApp, useGrant, useSession, useSubmit, useWritable } from "../app/context"
import { counts, FileChange, totals, useChanges } from "../features/git/ChangeList"
import { ConnectionStrip } from "../features/home/ConnectionStrip"
import { useNav, useParams } from "../navigation/routes"
import { Loaded } from "../app/Loaded"
import {
  Banner,
  Button,
  Detail,
  Empty,
  Field,
  IconButton,
  Screen,
  Section,
  Sheet,
  size,
  space,
  Txt,
  useFeedback,
  useOverlays,
} from "../ui"

type Result = { tone: "positive" | "danger" | "attention"; title: string; detail?: string } | null

export function GitReview() {
  const { projectId } = useParams<"GitReview">()
  const nav = useNav()
  const app = useApp()
  const session = useSession()
  const submit = useSubmit()
  const writable = useWritable()
  const granted = useGrant(projectId, "gitWrite")
  const feedback = useFeedback()
  const { confirm } = useOverlays()
  const changes = useChanges(projectId)
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [result, setResult] = useState<Result>(null)
  const [review, setReview] = useState<ChangesList | null>(null)
  const off = !writable || !granted || !!busy

  const run = async (name: string, op: Operation, revision: string) => {
    setBusy(name)
    setResult(null)
    const outcome = await submit(op, revision)
    if (outcome.state === "applied") await changes.refetch()
    else {
      if (outcome.code === "stale_revision") void changes.refetch()
      setResult({
        tone: outcome.state === "unknown" ? "attention" : "danger",
        title:
          outcome.state === "unknown"
            ? "It is not clear whether this finished. Refresh the list before you try again."
            : explain(outcome.code),
      })
    }
    setBusy(null)
    return outcome.state === "applied"
  }

  const move = (data: ChangesList, fileIds: string[], kind: "stage" | "unstage") =>
    void run(`${kind}:${fileIds.join()}`, { kind, projectId, fileIds }, data.revision)

  const commit = async () => {
    if (!review?.indexId) return
    const staged = review.files.filter(file => file.staged)
    const ok = await run(
      "commit",
      { kind: "commit", projectId, message: message.trim(), indexId: review.indexId },
      review.revision,
    )
    setReview(null)
    if (!ok) return
    feedback.confirm()
    setMessage("")
    setResult({
      tone: "positive",
      title: `Committed ${staged.length} ${staged.length === 1 ? "file" : "files"}`,
      detail: "Nothing has been pushed yet.",
    })
  }

  const push = async (data: ChangesList) => {
    if (!data.upstreamId || !data.head) return
    const ok = await confirm({
      title: "Push to the remote?",
      body: `${data.ahead ?? 0} ${data.ahead === 1 ? "commit" : "commits"} from ${
        data.branch ?? "this branch"
      } will be sent. This phone never forces a push.`,
      target: data.upstream,
      host: session.host.name,
      action: "Push",
      ...(app.lock.store.getState().secure
        ? { verify: () => app.lock.confirm("Push to the remote", data.upstream ?? "") }
        : {}),
    })
    if (!ok) return
    const done = await run(
      "push",
      { kind: "push", projectId, upstreamId: data.upstreamId, head: data.head },
      data.revision,
    )
    if (done) {
      feedback.confirm()
      setResult({ tone: "positive", title: `Pushed to ${data.upstream ?? "the remote"}` })
    }
  }

  return (
    <View style={styles.fill}>
      <Screen
        title="Commit changes"
        subtitle={changes.data?.branch}
        testID="Screen.21"
        onBack={() => nav.goBack()}
        banner={<ConnectionStrip />}
        onRefresh={() => void changes.refetch()}
        refreshing={changes.isRefetching}
      >
        {!granted ? (
          <Banner tone="attention" title="View only" detail="Allow Git changes on your computer." />
        ) : null}
        {result ? <Banner {...result} /> : null}
        <Loaded query={changes}>
          {data => {
            const staged = data.files.filter(file => file.staged)
            const unstaged = data.files.filter(file => file.unstaged)
            const group = (title: string, files: typeof staged, kind: "stage" | "unstage") =>
              files.length ? (
                <Section
                  title={`${title} · ${files.length}`}
                  trailing={
                    <Button
                      label={kind === "stage" ? "Stage all" : "Unstage all"}
                      kind="ghost"
                      disabled={off || data.truncated}
                      onPress={() =>
                        move(
                          data,
                          files.map(file => file.fileId),
                          kind,
                        )
                      }
                    />
                  }
                >
                  {files.map(file => (
                    <FileChange
                      key={file.fileId}
                      file={file}
                      onPress={() =>
                        nav.navigate("Diff", { projectId, fileId: file.fileId, staged: kind === "unstage" })
                      }
                      trailing={
                        <IconButton
                          icon={kind === "stage" ? Plus : Minus}
                          label={`${kind === "stage" ? "Stage" : "Unstage"} ${file.path}`}
                          tone="action"
                          busy={busy === `${kind}:${file.fileId}`}
                          disabled={off}
                          onPress={() => move(data, [file.fileId], kind)}
                        />
                      }
                    />
                  ))}
                </Section>
              ) : null
            return (
              <>
                {group("Staged", staged, "unstage")}
                {group("Not staged", unstaged, "stage")}
                {!data.files.length ? <Empty icon={CircleCheck} title="Nothing to commit" /> : null}
                {staged.length ? (
                  <View style={styles.form}>
                    <Field
                      label="Commit message"
                      value={message}
                      onChangeText={setMessage}
                      multiline
                      maxLength={10000}
                      testID="Git.message"
                    />
                    <Button
                      label="Review and commit"
                      icon={GitCommitHorizontal}
                      kind="primary"
                      disabled={off || !message.trim() || !data.indexId}
                      onPress={() => setReview(data)}
                      testID="Git.review"
                    />
                  </View>
                ) : null}
                <Section title="Remote">
                  <View style={styles.form}>
                    <Txt tone="muted">
                      {data.upstream
                        ? `${data.upstream} · ${data.ahead ?? 0} to push, ${data.behind ?? 0} to pull`
                        : "This branch has no remote branch yet. Set one up on your computer."}
                    </Txt>
                    {data.upstream && data.behind ? (
                      <Txt tone="muted">Pull the newer commits on your computer before you push.</Txt>
                    ) : null}
                    {data.upstream ? (
                      <Button
                        label="Push"
                        icon={Upload}
                        busy={busy === "push"}
                        disabled={off || !data.ahead || !!data.behind || !data.head}
                        onPress={() => void push(data)}
                        testID="Git.push"
                      />
                    ) : null}
                  </View>
                </Section>
              </>
            )
          }}
        </Loaded>
      </Screen>
      <Sheet
        open={!!review}
        onClose={() => setReview(null)}
        title="Commit these files?"
        footer={
          <Button
            label="Commit"
            kind="primary"
            busy={busy === "commit"}
            disabled={off}
            onPress={() => void commit()}
            testID="Git.commit"
          />
        }
      >
        {review ? (
          <View style={styles.form}>
            <Detail label="Message" value={message.trim()} />
            <Detail label="Branch" value={review.branch ?? "No branch"} />
            <Detail
              label={`Files, ${counts(totals(review.files.filter(file => file.staged)))}`}
              value={review.files
                .filter(file => file.staged)
                .map(file => file.path)
                .join("\n")}
              code
            />
            <Detail label="Computer" value={session.host.name} />
            <Txt as="caption" tone="muted">
              If anything staged changes before the commit starts, it is refused.
            </Txt>
          </View>
        ) : null}
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  form: { paddingHorizontal: size.page, paddingVertical: space.sm, gap: space.md },
})
