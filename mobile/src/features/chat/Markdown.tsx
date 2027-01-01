import { memo, useMemo, useRef } from "react"
import { ScrollView, StyleSheet, View } from "react-native"
import { radius, space, Txt, useLook, useOverlays } from "../../ui"
import { usePorts } from "../../app/context"
import { family } from "../../ui/typography"
import { CodeBlock } from "./CodeBlock"
import { Diagram } from "./Diagram"
import { type Inline, type Node, plain, StreamParser } from "./markdownTree"

function useLinks() {
  const { confirm } = useOverlays()
  const { device } = usePorts()
  return async (href: string) => {
    const ok = await confirm({
      title: "Open this link?",
      body: "It opens in your browser, outside VibeGrid.",
      target: href,
      action: "Open",
    })
    if (ok) await device.open(href).catch(() => undefined)
  }
}

function Words({ nodes, strong }: { nodes: Inline[]; strong?: boolean }) {
  const { theme } = useLook()
  const open = useLinks()
  return nodes.map((node, at) => {
    switch (node.kind) {
      case "text":
        return node.text
      case "break":
        return "\n"
      case "code":
        return (
          <Txt key={at} as="code" style={{ backgroundColor: theme.raised, color: theme.muted }}>
            {`\u200A${node.text}\u200A`}
          </Txt>
        )
      case "strong":
        return (
          <Txt key={at} strong style={styles.inherit}>
            <Words nodes={node.children} strong />
          </Txt>
        )
      case "em":
        return (
          <Txt key={at} strong={strong} style={styles.em}>
            <Words nodes={node.children} strong={strong} />
          </Txt>
        )
      case "strike":
        return (
          <Txt key={at} strong={strong} style={styles.strike}>
            <Words nodes={node.children} strong={strong} />
          </Txt>
        )
      case "link":
        return (
          <Txt
            key={at}
            tone="action"
            strong={strong}
            accessibilityRole="link"
            accessibilityLabel={`${plain(node.children)}, link`}
            onPress={() => void open(node.href)}
          >
            <Words nodes={node.children} strong={strong} />
          </Txt>
        )
    }
  })
}

const Block = memo(function Block({ node, live }: { node: Node; live?: boolean }) {
  const { theme } = useLook()
  switch (node.kind) {
    case "paragraph":
      return (
        <Txt selectable>
          <Words nodes={node.children} />
        </Txt>
      )
    case "heading":
      return (
        <Txt as={node.level === 1 ? "title" : "section"} strong accessibilityRole="header" selectable>
          <Words nodes={node.children} />
        </Txt>
      )
    case "code":
      return node.language === "mermaid" && !node.open ? (
        <Diagram source={node.text} />
      ) : (
        <CodeBlock text={node.text} language={node.language} live={live && node.open} />
      )
    case "list":
      return (
        <View style={styles.tight}>
          {node.items.map((item, at) => (
            <View key={at} style={styles.item}>
              <Txt tone="muted" style={styles.bullet}>
                {node.ordered ? `${node.start + at}.` : "•"}
              </Txt>
              <View style={styles.itemBody}>
                {item.map((child, index) => (
                  <Block key={index} node={child} live={live} />
                ))}
              </View>
            </View>
          ))}
        </View>
      )
    case "quote":
      return (
        <View style={[styles.quote, { borderColor: theme.line }]}>
          {node.children.map((child, at) => (
            <Block key={at} node={child} live={live} />
          ))}
        </View>
      )
    case "table":
      return (
        <ScrollView horizontal>
          <View style={[styles.table, { borderColor: theme.line }]}>
            {[node.head, ...node.rows].map((row, at) => (
              <View
                key={at}
                style={[
                  styles.tableRow,
                  at > 0 && { borderTopWidth: 1, borderColor: theme.line },
                  at === 0 && { backgroundColor: theme.raised },
                ]}
              >
                {node.head.map((_, column) => (
                  <Txt key={column} as="label" selectable style={styles.cell} strong={at === 0}>
                    <Words nodes={row[column] ?? []} strong={at === 0} />
                  </Txt>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      )
    case "rule":
      return <View style={{ height: 1, backgroundColor: theme.line }} />
  }
})

export const Markdown = memo(function Markdown({ text, live }: { text: string; live?: boolean }) {
  const stream = useRef<StreamParser | null>(null)
  stream.current ??= new StreamParser()
  const pieces = useMemo(() => (stream.current as StreamParser).next(text), [text])
  return (
    <View style={styles.stack}>
      {pieces.map((piece, at) => (
        <Block key={`${at}:${piece.node.kind}`} node={piece.node} live={live && at === pieces.length - 1} />
      ))}
    </View>
  )
})

const styles = StyleSheet.create({
  stack: { gap: space.md },
  tight: { gap: space.xs },
  inherit: { fontFamily: family.strong },
  em: { fontStyle: "italic" },
  strike: { textDecorationLine: "line-through" },
  item: { flexDirection: "row", gap: space.sm },
  bullet: { minWidth: 18, textAlign: "center" },
  itemBody: { flex: 1, gap: space.xs },
  quote: { borderStartWidth: 3, paddingStart: space.md, gap: space.sm },
  table: { borderWidth: 1, borderRadius: radius.control, overflow: "hidden" },
  tableRow: { flexDirection: "row" },
  cell: { width: 132, paddingHorizontal: space.md, paddingVertical: space.sm },
})
