import {
  AlertCircle,
  Bot,
  FileText,
  Globe,
  type LucideIcon,
  Search,
  SquarePen,
  SquareTerminal,
  Wrench,
} from "lucide-react-native"
import { memo, useState } from "react"
import { Pressable, StyleSheet, View } from "react-native"
import type { Block } from "../../api/generated/contract"
import { Button, Detail, drop, Sheet, size, space, type Tone, Turn, Txt, useLook } from "../../ui"
import Animated from "react-native-reanimated"
import { useCopy } from "./useCopy"

type Tool = NonNullable<Block["tool"]>

export const TOOL: Record<Tool["status"], { label: string; tone: Tone }> = {
  pending: { label: "Waiting", tone: "muted" },
  running: { label: "Running", tone: "working" },
  done: { label: "Done", tone: "positive" },
  failed: { label: "Failed", tone: "danger" },
  cancelled: { label: "Cancelled", tone: "muted" },
}

const SHOWN = 3

export function ToolSheet({ block, onClose }: { block: Block | null; onClose: () => void }) {
  const copy = useCopy()
  const tool = block?.tool
  return (
    <Sheet
      open={!!tool}
      onClose={onClose}
      title={tool?.title ?? ""}
      footer={
        tool?.detail ? (
          <Button label="Copy output" onPress={() => void copy(tool.detail ?? "", "code")} />
        ) : undefined
      }
    >
      <View style={styles.sheet}>
        {tool ? <Detail label="Result" value={TOOL[tool.status].label} /> : null}
        {tool?.paths?.length ? <Detail label="Files" value={tool.paths.join("\n")} code /> : null}
        {tool?.detail ? <Detail label="Output" value={tool.detail} code /> : null}
        {!tool?.detail ? <Txt tone="muted">This step has no output.</Txt> : null}
        {tool?.truncated ? <Txt tone="muted">Cut short. The rest is on your computer.</Txt> : null}
      </View>
    </Sheet>
  )
}

const KIND: [RegExp, LucideIcon][] = [
  [/bash|command|shell|exec|terminal/, SquareTerminal],
  [/edit|write|patch|create|delete/, SquarePen],
  [/search|grep|glob|find/, Search],
  [/web|fetch|browser|http/, Globe],
  [/read|view|file|list/, FileText],
  [/agent|task|delegate/, Bot],
]

const iconOf = (tool: Tool) =>
  KIND.find(([shape]) => shape.test(tool.kind.toLowerCase()))?.[1] ??
  KIND.find(([shape]) => shape.test(tool.title.toLowerCase()))?.[1] ??
  Wrench

export const ToolRow = memo(function ToolRow({
  block,
  onOpen,
}: {
  block: Block
  onOpen: (block: Block) => void
}) {
  const { theme } = useLook()
  const tool = block.tool
  if (!tool) return null
  const { tone, label } = TOOL[tool.status]
  const failed = tool.status === "failed"
  const Icon = failed ? AlertCircle : iconOf(tool)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${tool.title}, ${label}`}
      accessibilityHint="Shows the details"
      hitSlop={4}
      onPress={() => onOpen(block)}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [
        styles.row,
        (pressed || hovered) && { backgroundColor: theme.subtle },
      ]}
    >
      <View style={styles.slot}>
        <Icon size={15} color={failed ? theme.danger : theme.muted} />
      </View>
      <Txt
        as="label"
        medium={failed}
        tone={failed ? "danger" : "muted"}
        numberOfLines={1}
        style={styles.flex}
      >
        {tool.title}
      </Txt>
      {tool.status === "done" || failed ? null : (
        <Txt as="meta" medium tone={tone}>
          {label}
        </Txt>
      )}
    </Pressable>
  )
})

export const ToolGroup = memo(function ToolGroup({
  blocks,
  onOpen,
}: {
  blocks: Block[]
  onOpen: (block: Block) => void
}) {
  const { reduced } = useLook()
  const [open, setOpen] = useState(false)
  if (blocks.length <= SHOWN)
    return (
      <View style={styles.group}>
        {blocks.map(block => (
          <ToolRow key={block.id} block={block} onOpen={onOpen} />
        ))}
      </View>
    )
  const last = blocks[blocks.length - 1]?.tool?.title
  return (
    <View style={styles.group}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${blocks.length} steps finished`}
        hitSlop={4}
        onPress={() => setOpen(!open)}
        style={styles.row}
      >
        <View style={styles.slot}>
          <Turn open={open} size={14} />
        </View>
        <Txt as="label" tone="muted" numberOfLines={1} style={styles.flex}>
          {open ? `${blocks.length} steps` : `${blocks.length} steps · ${last ?? ""}`}
        </Txt>
      </Pressable>
      {open ? (
        <Animated.View entering={drop(reduced)} style={styles.group}>
          {blocks.map(block => (
            <ToolRow key={block.id} block={block} onOpen={onOpen} />
          ))}
        </Animated.View>
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5.25,
    minHeight: 28,
    marginHorizontal: 10.5,
    paddingHorizontal: 7,
    borderRadius: 5.25,
  },
  slot: { width: 21, height: 21, alignItems: "flex-start", justifyContent: "center" },
  flex: { flex: 1 },
  group: { gap: 1 },
  sheet: { paddingHorizontal: size.page, gap: space.lg },
})
