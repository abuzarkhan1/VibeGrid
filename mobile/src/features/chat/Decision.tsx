import { Check, CheckCircle2 } from "lucide-react-native"
import { useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"
import Animated from "react-native-reanimated"
import type { Pending, Question } from "../../api/generated/contract"
import { useGrant, useShield, useWritable } from "../../app/context"
import {
  appear,
  Banner,
  Button,
  Detail,
  Field,
  Inset,
  pop,
  radius,
  size,
  space,
  Txt,
  useLook,
} from "../../ui"
import { answerValue, useDecide, useDecision } from "./useDecide"

const RISK: Record<string, string> = {
  command: "Runs on your computer, as you.",
  edit: "Changes files in the project.",
  network: "Contacts another service.",
  delete: "Removes files.",
  mcp: "Uses a connected tool that can act outside the project.",
}

export function DecisionDetail({ entry }: { entry: Pending }) {
  useShield()
  return (
    <Inset.Provider value>
      <View style={styles.stack}>
        <Txt as="section" accessibilityRole="header">
          {entry.title}
        </Txt>
        {entry.detail ? (
          <Detail label={entry.category === "command" ? "Command" : "Details"} value={entry.detail} code />
        ) : null}
        {entry.paths.length ? <Detail label="Files" value={entry.paths.join("\n")} code /> : null}
        {entry.kind === "approval" && entry.decidable ? (
          <Txt as="label" tone="muted">{`${
            RISK[entry.category] ?? "Lets the agent take one step."
          } Only this once.`}</Txt>
        ) : null}
        {!entry.decidable ? (
          <Banner tone="attention" title="Answer this on your computer" detail={entry.reason ?? undefined} />
        ) : null}
      </View>
    </Inset.Provider>
  )
}

function Options({
  question,
  picked,
  onPick,
}: {
  question: Question
  picked: string[]
  onPick: (id: string) => void
}) {
  const { theme, reduced } = useLook()
  if (!question.options.length) return null
  return (
    <View
      accessibilityRole={question.multi ? undefined : "radiogroup"}
      style={[styles.options, { backgroundColor: theme.subtle }]}
    >
      {question.options.map(({ id, label, description }, at) => {
        const on = picked.includes(id)
        return (
          <Pressable
            key={id}
            accessibilityRole={question.multi ? "checkbox" : "radio"}
            accessibilityLabel={label}
            accessibilityHint={description}
            accessibilityState={{ checked: on }}
            onPress={() => onPick(id)}
            style={({ pressed }) => [
              styles.option,
              at > 0 && { borderTopWidth: 1, borderTopColor: theme.line },
              pressed && { backgroundColor: theme.pressed },
            ]}
          >
            <View style={styles.words}>
              <Txt>{label}</Txt>
              {description && description !== label ? (
                <Txt as="label" tone="muted">
                  {description}
                </Txt>
              ) : null}
            </View>
            <View style={styles.tick}>
              {on ? (
                <Animated.View entering={pop(reduced)}>
                  <Check size={18} strokeWidth={2.5} color={theme.link} />
                </Animated.View>
              ) : null}
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}

function Questions({ entry, busy, disabled }: { entry: Pending; busy: boolean; disabled: boolean }) {
  const decide = useDecide()
  const [picked, setPicked] = useState<Record<string, string[]>>({})
  const [typed, setTyped] = useState<Record<string, string>>({})
  const questions = entry.questions ?? []
  const values = questions.flatMap(question => [
    ...(picked[question.id] ?? []).map(option => answerValue(question.id, { option })),
    ...(typed[question.id]?.trim()
      ? [answerValue(question.id, { text: (typed[question.id] as string).trim() })]
      : []),
  ])
  const complete = questions.every(question => picked[question.id]?.length || typed[question.id]?.trim())
  return (
    <View style={styles.stack}>
      {questions.map(question => (
        <View key={question.id} style={styles.question}>
          {question.prompt !== entry.title ? <Txt>{question.prompt}</Txt> : null}
          {question.multi ? (
            <Txt as="label" tone="muted">
              Pick any
            </Txt>
          ) : null}
          <Options
            question={question}
            picked={picked[question.id] ?? []}
            onPick={id => {
              setPicked(current => {
                const list = current[question.id] ?? []
                if (!question.multi) return { ...current, [question.id]: [id] }
                const next = list.includes(id) ? list.filter(item => item !== id) : [...list, id]
                return { ...current, [question.id]: next }
              })
              if (!question.multi) setTyped(current => ({ ...current, [question.id]: "" }))
            }}
          />
          {question.allowCustom ? (
            <Field
              label="Your own answer"
              value={typed[question.id] ?? ""}
              maxLength={10000}
              onChangeText={text => {
                setTyped(current => ({ ...current, [question.id]: text }))
                if (!question.multi && text) setPicked(current => ({ ...current, [question.id]: [] }))
              }}
            />
          ) : null}
        </View>
      ))}
      <Button
        label={questions.length > 1 ? "Submit answers" : "Submit answer"}
        kind="primary"
        busy={busy}
        disabled={disabled || !complete}
        onPress={() => void decide(entry, values)}
        testID="Decision.answer"
      />
    </View>
  )
}

export function DecisionActions({ entry }: { entry: Pending }) {
  const { theme, reduced } = useLook()
  const decide = useDecide()
  const state = useDecision(entry.id)
  const writable = useWritable()
  const granted = useGrant(entry.projectId, "decide")
  const busy = state?.step === "sending" || state?.step === "checking"
  if (state?.step === "done") {
    return (
      <Animated.View entering={appear(reduced)} style={styles.done} accessibilityLiveRegion="polite">
        <CheckCircle2 size={size.inline} color={theme.positive} />
        <Txt as="label">{state.text}</Txt>
      </Animated.View>
    )
  }
  if (!entry.decidable) return null
  const reason = !granted ? "This phone can not answer here." : !writable ? "Reconnect to answer." : undefined
  return (
    <View style={styles.stack}>
      {state ? (
        <Txt as="label" tone={state.step === "failed" ? "danger" : "muted"} accessibilityLiveRegion="polite">
          {state.text}
        </Txt>
      ) : null}
      {entry.kind === "question" ? (
        <Questions entry={entry} busy={busy} disabled={!!reason} />
      ) : (
        <View style={styles.buttons}>
          <Button
            grow
            label="Allow once"
            kind="primary"
            busy={busy}
            disabled={!!reason}
            onPress={() => void decide(entry, "once")}
            testID="Decision.allow"
          />
          <Button
            grow
            label="Deny"
            kind="danger"
            disabled={!!reason || busy}
            onPress={() => void decide(entry, "deny")}
            testID="Decision.deny"
          />
        </View>
      )}
      {reason ? (
        <Txt as="caption" tone="muted">
          {reason}
        </Txt>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  stack: { gap: 8.75 },
  question: { gap: space.sm },
  options: { borderRadius: radius.message, overflow: "hidden" },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    minHeight: size.row,
    paddingHorizontal: size.gutter,
    paddingVertical: space.md,
  },
  words: { flex: 1, gap: 1.75 },
  tick: { width: 21, height: 21, alignItems: "center", justifyContent: "center" },
  buttons: { flexDirection: "row-reverse", gap: space.md },
  done: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: size.touch },
})
