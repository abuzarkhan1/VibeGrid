import type { Block, Session, SessionPage } from "../../api/generated/contract"

export type Loaded = { blocks: Block[]; before: string | null }

export function mergeLatest(current: Loaded, page: Pick<SessionPage, "blocks" | "nextCursor">): Loaded {
  const fresh: Loaded = { blocks: page.blocks, before: page.nextCursor ?? null }
  const first = page.blocks[0]
  if (!first || !current.blocks.length) return fresh
  const at = current.blocks.findIndex(block => block.id === first.id)
  if (at <= 0) return fresh
  return { blocks: [...current.blocks.slice(0, at), ...page.blocks], before: current.before }
}

export function mergeOlder(current: Loaded, page: Pick<SessionPage, "blocks" | "nextCursor">): Loaded {
  const known = new Set(current.blocks.map(block => block.id))
  return {
    blocks: [...page.blocks.filter(block => !known.has(block.id)), ...current.blocks],
    before: page.nextCursor ?? null,
  }
}

export function sameBlocks(one: Block[], two: Block[]): Block[] {
  const before = new Map(one.map(block => [block.id, block]))
  let changed = one.length !== two.length
  const next = two.map((block, at) => {
    const old = before.get(block.id)
    if (old && old.revision === block.revision && !!old.streaming === !!block.streaming) {
      if (one[at] !== old) changed = true
      return old
    }
    changed = true
    return block
  })
  return changed ? next : one
}

export type Item =
  | { kind: "block"; id: string; block: Block }
  | { kind: "tools"; id: string; blocks: Block[] }

export function items(blocks: Block[], before: Item[] = []): Item[] {
  const known = new Map(before.map(item => [item.id, item]))
  const out: Item[] = []
  for (const block of blocks) {
    const last = out[out.length - 1]
    const quiet = block.role === "tool" && block.tool?.status === "done"
    if (quiet && last?.kind === "tools") last.blocks.push(block)
    else if (quiet) out.push({ kind: "tools", id: `tools:${block.id}`, blocks: [block] })
    else out.push({ kind: "block", id: block.id, block })
  }
  return out.map(item => {
    const old = known.get(item.id)
    return old && alike(old, item) ? old : item
  })
}

function alike(one: Item, two: Item) {
  if (one.kind === "block") return two.kind === "block" && one.block === two.block
  return (
    two.kind === "tools" &&
    one.blocks.length === two.blocks.length &&
    one.blocks.every((block, at) => block === two.blocks[at])
  )
}

const types = new WeakMap<Block, string>()

export function itemType(item: Item) {
  if (item.kind === "tools") return "tools"
  const { block } = item
  const known = types.get(block)
  if (known) return known
  const type = `${block.role}${/```|~~~/.test(block.text) ? ":code" : ""}`
  types.set(block, type)
  return type
}

export const findItem = (list: Item[], blockId: string) =>
  list.findIndex(item =>
    item.kind === "tools" ? item.blocks.some(block => block.id === blockId) : item.id === blockId,
  )

export function progress(session: Session, now: number) {
  const seconds = session.startedAt ? Math.max(0, Math.floor((now - session.startedAt) / 1000)) : null
  const step = session.lastTool ? session.lastTool : "Working"
  return seconds === null ? step : `${step} · ${elapsed(seconds)}`
}

export function elapsed(seconds: number) {
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}

export function ago(at: number, now: number) {
  const seconds = Math.max(0, Math.floor((now - at) / 1000))
  if (seconds < 60) return "now"
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
  return `${Math.floor(seconds / 86400)}d`
}

export const tokens = (count: number) =>
  count < 1000 ? String(count) : count < 1e6 ? `${trim(count / 1000)}K` : `${trim(count / 1e6)}M`
const trim = (value: number) => String(Math.round(value * 10) / 10)

export function contextWarning(used: number, limit: number | undefined) {
  if (!limit || limit <= 0) return null
  const share = used / limit
  return share >= 0.95 ? "danger" : share >= 0.8 ? "attention" : null
}
