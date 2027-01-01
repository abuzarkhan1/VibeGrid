export type Shape = "box" | "round" | "diamond"
export type DiagramNode = {
  id: string
  label: string
  shape: Shape
  x: number
  y: number
  width: number
  height: number
}
export type DiagramEdge = {
  from: string
  to: string
  label: string
  dashed: boolean
  points: [number, number][]
}
export type Diagram = { nodes: DiagramNode[]; edges: DiagramEdge[]; width: number; height: number }

const MAX_NODES = 60
const MAX_EDGES = 120
const MAX_TEXT = 8000
const REF = /^\s*([A-Za-z0-9_]+)(?:\[\[?"?([^\]"]*)"?\]?\]|\(\[?"?([^)"\]]*)"?\]?\)|\{"?([^}"]*)"?\})?/
const ARROW = /^\s*(-->|---|-\.->|==>)(?:\|([^|]*)\|)?/
const NAMED = /^\s*--\s+([^->|]+?)\s+-->/

type Raw = { id: string; label: string; shape: Shape }

export function parseDiagram(
  source: string,
): { down: boolean; nodes: Raw[]; edges: Omit<DiagramEdge, "points">[] } | null {
  if (source.length > MAX_TEXT) return null
  const lines = source
    .split(/[\n;]/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith("%%"))
  const head = /^(?:graph|flowchart)\s+(TD|TB|LR)$/.exec(lines.shift() ?? "")
  if (!head) return null
  const nodes = new Map<string, Raw>()
  const edges: Omit<DiagramEdge, "points">[] = []
  const read = (text: string): [string, string] | null => {
    const match = REF.exec(text)
    if (!match) return null
    const [whole, id = "", box, round, diamond] = match
    const label = box ?? round ?? diamond
    const known = nodes.get(id)
    if (!known || label !== undefined) {
      nodes.set(id, {
        id,
        label: (label ?? known?.label ?? id).slice(0, 60),
        shape: diamond !== undefined ? "diamond" : round !== undefined ? "round" : known?.shape ?? "box",
      })
    }
    return [id, text.slice(whole.length)]
  }
  for (const line of lines) {
    let step = read(line)
    if (!step) return null
    let [from, rest] = step
    while (rest.trim()) {
      const named = NAMED.exec(rest)
      const arrow = named ?? ARROW.exec(rest)
      if (!arrow) return null
      step = read(rest.slice(arrow[0].length))
      if (!step) return null
      const label = (named ? named[1] : arrow[2]) ?? ""
      edges.push({ from, to: step[0], label: label.trim().slice(0, 40), dashed: arrow[1] === "-.->" })
      ;[from, rest] = step
    }
    if (nodes.size > MAX_NODES || edges.length > MAX_EDGES) return null
  }
  return nodes.size ? { down: head[1] !== "LR", nodes: [...nodes.values()], edges } : null
}

export function layoutDiagram(source: string): Diagram | null {
  const parsed = parseDiagram(source)
  if (!parsed) return null
  const { down, nodes, edges } = parsed
  const order = new Map(nodes.map((node, at) => [node.id, at]))
  const forward = edges.filter(edge => (order.get(edge.from) ?? 0) < (order.get(edge.to) ?? 0))
  const rank = new Map(nodes.map(node => [node.id, 0]))
  for (let pass = 0; pass < nodes.length; pass += 1) {
    let moved = false
    for (const { from, to } of forward) {
      const next = (rank.get(from) ?? 0) + 1
      if (next > (rank.get(to) ?? 0)) {
        rank.set(to, next)
        moved = true
      }
    }
    if (!moved) break
  }
  const layers: Raw[][] = []
  for (const node of nodes) (layers[rank.get(node.id) ?? 0] ??= []).push(node)
  const filled = layers.filter(Boolean)
  const height = 44
  const widthOf = (node: Raw) =>
    Math.min(220, Math.max(64, node.label.length * 8 + (node.shape === "diamond" ? 48 : 28)))
  const placed = new Map<string, DiagramNode>()
  let main = 12
  let across = 0
  for (const layer of filled) {
    let cross = 12
    const thick = down ? height : Math.max(...layer.map(widthOf))
    for (const node of layer) {
      const width = widthOf(node)
      placed.set(node.id, { ...node, width, height, x: down ? cross : main, y: down ? main : cross })
      cross += (down ? width : height) + 28
    }
    across = Math.max(across, cross - 16)
    main += thick + 56
  }
  const total = main - 44
  for (const layer of filled) {
    const items = layer.map(node => placed.get(node.id) as DiagramNode)
    const last = items[items.length - 1] as DiagramNode
    const shift = (across - ((down ? last.x + last.width : last.y + last.height) + 12)) / 2
    for (const item of items) {
      if (down) item.x += shift
      else item.y += shift
    }
  }
  return {
    nodes: [...placed.values()],
    edges: edges.map(edge => {
      const from = placed.get(edge.from) as DiagramNode
      const to = placed.get(edge.to) as DiagramNode
      return {
        ...edge,
        points: down
          ? [
              [from.x + from.width / 2, from.y + from.height],
              [to.x + to.width / 2, to.y],
            ]
          : [
              [from.x + from.width, from.y + from.height / 2],
              [to.x, to.y + to.height / 2],
            ],
      }
    }),
    width: down ? across : total,
    height: down ? total : across,
  }
}
