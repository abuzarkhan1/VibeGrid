import { Brain, Copy, MoreHorizontal } from "lucide-react-native"
import { memo, useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"
import type { Block } from "../../api/generated/contract"
import { IconButton, radius, size, space, Turn, Txt, useLook } from "../../ui"
import { Markdown } from "./Markdown"
import { Thumbnail } from "./Thumbnail"
import { ToolRow } from "./ToolRow"
import { elapsed, tokens } from "./blocks"
import { useCopy } from "./useCopy"

export type MessageHandlers = {
  onMenu(block: Block): void
  onTool(block: Block): void
  onAttachment(block: Block, resourceId: string, picture: boolean): void
}

function Usage({ turn }: { turn: NonNullable<Block["turn"]> }) {
  const [open, setOpen] = useState(false)
  const rows: [string, string][] = []
  if (turn.model) rows.push(["Model", turn.model])
  if (turn.inputTokens !== undefined) rows.push(["Input", tokens(turn.inputTokens)])
  if (turn.cachedTokens !== undefined) rows.push(["From cache", tokens(turn.cachedTokens)])
  if (turn.outputTokens !== undefined) rows.push(["Output", tokens(turn.outputTokens)])
  if (turn.costUsd !== undefined) rows.push(["Cost", `$${turn.costUsd.toFixed(2)}`])
  if (!rows.length && turn.durationMs === undefined) return null
  const total = (turn.inputTokens ?? 0) + (turn.outputTokens ?? 0)
  const brief = [
    turn.durationMs !== undefined ? elapsed(Math.round(turn.durationMs / 1000)) : null,
    total ? `${tokens(total)} tokens` : null,
  ]
    .filter(Boolean)
    .join(" · ")
  return (
    <View style={styles.shrink}>
      <Pressable
        accessibilityRole="button"
        hitSlop={10}
        accessibilityLabel={`Turn usage, ${brief}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={styles.usage}
      >
        <Txt as="caption" medium tone="muted" style={styles.digits}>
          {brief || "Usage"}
        </Txt>
        <Turn open={open} size={12} />
      </Pressable>
      {open
        ? rows.map(([name, value]) => (
            <Txt key={name} as="caption" tone="muted">
              {`${name}: ${value}`}
            </Txt>
          ))
        : null}
    </View>
  )
}

function Clock({ at }: { at: number }) {
  return (
    <Txt as="caption" medium tone="muted" style={styles.digits}>
      {new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
    </Txt>
  )
}

function Thought({ block, marked }: { block: Block; marked: boolean }) {
  const { theme } = useLook()
  const [open, setOpen] = useState(false)
  const line = block.text.trim().split("\n")[0] ?? ""
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Reasoning, ${line}`}
      accessibilityState={{ expanded: open }}
      onPress={() => setOpen(!open)}
      style={[styles.thought, marked && { backgroundColor: theme.selection }]}
    >
      <View style={styles.slot}>
        <Brain size={15} color={theme.muted} />
      </View>
      <Txt as="label" tone="muted" numberOfLines={open ? undefined : 1} style={styles.flex}>
        {open ? block.text.trim() : line}
      </Txt>
    </Pressable>
  )
}

export const Message = memo(function Message({
  block,
  projectId,
  provider,
  handlers,
  highlighted,
}: {
  block: Block
  projectId: string
  provider: string
  handlers: MessageHandlers
  highlighted?: boolean
}) {
  const { theme } = useLook()
  const copy = useCopy()
  const mark = highlighted && { backgroundColor: theme.selection }
  if (block.role === "tool") return <ToolRow block={block} onOpen={handlers.onTool} />
  if (block.role === "reasoning") return <Thought block={block} marked={!!highlighted} />
  if (block.role === "notice" || block.role === "approval") {
    return (
      <View style={[styles.quiet, mark]}>
        <Txt as="label" tone={block.error ? "danger" : "muted"} selectable>
          {block.text}
        </Txt>
      </View>
    )
  }
  const mine = block.role === "user"
  const attachments = block.attachments ?? []
  return (
    <View style={[styles.message, mine && styles.mine, mark]} testID={`Message.${block.id}`}>
      <Pressable
        accessible={false}
        onLongPress={() => handlers.onMenu(block)}
        style={mine ? [styles.bubble, { backgroundColor: theme.bubble }] : styles.wide}
      >
        {block.role === "plan" || block.role === "tasks" ? (
          <Txt as="micro" tone="muted">
            {block.role === "plan" ? "PLAN" : "TASKS"}
          </Txt>
        ) : null}
        {mine ? (
          <Txt selectable accessibilityLabel={`You said: ${block.text}`}>
            {block.text}
          </Txt>
        ) : (
          <View accessibilityLabel={`${provider} said`}>
            <Markdown text={block.text} live={block.streaming} />
          </View>
        )}
        {attachments.length ? (
          <View style={styles.attachments}>
            {attachments.map(item => (
              <Thumbnail
                key={item.id}
                projectId={projectId}
                attachment={item}
                onOpen={() => handlers.onAttachment(block, item.id, item.mimeType.startsWith("image/"))}
              />
            ))}
          </View>
        ) : null}
        {block.truncated ? (
          <Txt as="caption" tone="muted">
            Cut short. The rest is on your computer.
          </Txt>
        ) : null}
        {block.error ? (
          <Txt as="caption" tone="danger">
            This turn ended with an error.
          </Txt>
        ) : null}
      </Pressable>
      {block.streaming ? null : (
        <View style={[styles.tools, mine && styles.toolsMine]}>
          {mine && block.at ? <Clock at={block.at} /> : null}
          <IconButton
            small
            icon={Copy}
            label="Copy message"
            tone="muted"
            onPress={() => void copy(block.text)}
          />
          <IconButton
            small
            icon={MoreHorizontal}
            label="Message actions"
            tone="muted"
            onPress={() => handlers.onMenu(block)}
          />
          {block.turn ? <Usage turn={block.turn} /> : !mine && block.at ? <Clock at={block.at} /> : null}
        </View>
      )}
    </View>
  )
})

const styles = StyleSheet.create({
  message: { paddingHorizontal: size.page, paddingBottom: space.sm },
  mine: { alignItems: "flex-end" },
  wide: { gap: space.md, width: "100%" },
  bubble: {
    maxWidth: "85%",
    paddingHorizontal: 14,
    paddingVertical: 8.75,
    borderRadius: radius.message,
    gap: space.sm,
  },
  quiet: { paddingHorizontal: size.page },
  thought: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 5.25,
    minHeight: 28,
    paddingVertical: 4.5,
    paddingHorizontal: size.page,
  },
  slot: { width: 21, height: 19, alignItems: "flex-start", justifyContent: "center" },
  attachments: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  tools: { flexDirection: "row", alignItems: "center", gap: 3.5, marginTop: 3.5, marginStart: -6 },
  toolsMine: { justifyContent: "flex-end", marginStart: 0, marginEnd: -4 },
  usage: { flexDirection: "row", alignItems: "center", gap: space.xs, minHeight: 28 },
  digits: { fontVariant: ["tabular-nums"] },
  shrink: { flexShrink: 1 },
  flex: { flex: 1 },
})
