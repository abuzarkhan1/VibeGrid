import { memo, useMemo } from "react"
import { ScrollView, StyleSheet, View } from "react-native"
import Svg, { Defs, G, Line, Marker, Path, Polygon, Rect, Text as SvgText } from "react-native-svg"
import { radius, space, Txt, useLook } from "../../ui"
import { family } from "../../ui/typography"
import { CodeBlock } from "./CodeBlock"
import { layoutDiagram } from "./flowchart"

const clip = (text: string, width: number) => {
  const room = Math.floor((width - 16) / 7.4)
  return text.length > room ? `${text.slice(0, Math.max(1, room - 1))}…` : text
}

export const Diagram = memo(function Diagram({ source }: { source: string }) {
  const { theme } = useLook()
  const drawing = useMemo(() => layoutDiagram(source), [source])
  if (!drawing) {
    return (
      <View style={styles.gap}>
        <Txt as="caption" tone="muted">
          This diagram can not be drawn here. Its source is below.
        </Txt>
        <CodeBlock text={source} language="mermaid" />
      </View>
    )
  }
  const label = `Diagram. ${drawing.edges
    .map(edge => {
      const name = (id: string) => drawing.nodes.find(node => node.id === id)?.label ?? id
      return `${name(edge.from)} to ${name(edge.to)}`
    })
    .join(", ")}`
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={[styles.frame, { backgroundColor: theme.surface, borderColor: theme.line }]}
    >
      <ScrollView horizontal>
        <Svg width={drawing.width} height={drawing.height}>
          <Defs>
            <Marker id="tip" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <Path d="M0 0L8 4L0 8Z" fill={theme.edge} />
            </Marker>
          </Defs>
          {drawing.edges.map((edge, at) => {
            const [[x1, y1], [x2, y2]] = edge.points as [[number, number], [number, number]]
            return (
              <G key={`${edge.from}-${edge.to}-${at}`}>
                <Line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={theme.edge}
                  strokeWidth={1.5}
                  strokeDasharray={edge.dashed ? "4 4" : undefined}
                  markerEnd="url(#tip)"
                />
                {edge.label ? (
                  <SvgText
                    x={(x1 + x2) / 2 + 6}
                    y={(y1 + y2) / 2}
                    fill={theme.muted}
                    fontSize={12}
                    fontFamily={family.medium}
                  >
                    {edge.label}
                  </SvgText>
                ) : null}
              </G>
            )
          })}
          {drawing.nodes.map(({ id, x, y, width, height, shape, label: text }) => (
            <G key={id}>
              {shape === "diamond" ? (
                <Polygon
                  points={`${x + width / 2},${y} ${x + width},${y + height / 2} ${x + width / 2},${
                    y + height
                  } ${x},${y + height / 2}`}
                  fill={theme.raised}
                  stroke={theme.edge}
                />
              ) : (
                <Rect
                  x={x}
                  y={y}
                  width={width}
                  height={height}
                  rx={shape === "round" ? height / 2 : 8}
                  fill={theme.raised}
                  stroke={theme.edge}
                />
              )}
              <SvgText
                x={x + width / 2}
                y={y + height / 2 + 5}
                fill={theme.text}
                fontSize={14}
                fontFamily={family.medium}
                textAnchor="middle"
              >
                {clip(text, shape === "diamond" ? width - 24 : width)}
              </SvgText>
            </G>
          ))}
        </Svg>
      </ScrollView>
    </View>
  )
})

const styles = StyleSheet.create({
  gap: { gap: space.sm },
  frame: { borderRadius: radius.control, borderWidth: 1, padding: space.sm },
})
