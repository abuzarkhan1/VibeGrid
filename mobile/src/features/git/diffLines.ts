import type { Diff } from "../../api/generated/contract"

export type DiffRow =
  | { kind: "hunk"; key: string; header: string; hunk: number }
  | { kind: "context" | "add" | "del"; key: string; text: string; old?: number; new?: number; hunk: number }

export function diffRows(hunks: Diff["hunks"]): DiffRow[] {
  return hunks.flatMap((hunk, at): DiffRow[] => [
    { kind: "hunk", key: `h${at}`, header: hunk.header, hunk: at },
    ...hunk.lines.map((line, index): DiffRow => ({ ...line, key: `${at}:${index}`, hunk: at })),
  ])
}

export const MARK = { context: " ", add: "+", del: "−" } as const

export const copyRows = (rows: DiffRow[], picked: Set<string>) =>
  rows
    .filter((row): row is Exclude<DiffRow, { kind: "hunk" }> => row.kind !== "hunk" && picked.has(row.key))
    .map(row => row.text)
    .join("\n")

export type Edit = { kind: "context" | "add" | "del"; text: string }

export function compare(before: string, after: string, around = 3): Diff["hunks"] {
  const one = before.split(/\r\n|\n/)
  const two = after.split(/\r\n|\n/)
  let start = 0
  while (start < one.length && start < two.length && one[start] === two[start]) start += 1
  let end = 0
  while (
    end < one.length - start &&
    end < two.length - start &&
    one[one.length - 1 - end] === two[two.length - 1 - end]
  ) {
    end += 1
  }
  const left = one.slice(start, one.length - end)
  const right = two.slice(start, two.length - end)
  if (!left.length && !right.length) return []
  const edits: Edit[] = [
    ...one.slice(0, start).map((text): Edit => ({ kind: "context", text })),
    ...middle(left, right),
    ...one.slice(one.length - end).map((text): Edit => ({ kind: "context", text })),
  ]
  const keep = new Set<number>()
  edits.forEach((edit, at) => {
    if (edit.kind === "context") return
    for (let near = Math.max(0, at - around); near <= Math.min(edits.length - 1, at + around); near += 1)
      keep.add(near)
  })
  const hunks: Diff["hunks"] = []
  let old = 1
  let fresh = 1
  let current: Diff["hunks"][number] | null = null
  edits.forEach((edit, at) => {
    if (keep.has(at)) {
      if (!current) {
        current = { header: `@@ -${old} +${fresh} @@`, lines: [] }
        hunks.push(current)
      }
      current.lines.push({
        ...edit,
        ...(edit.kind !== "add" ? { old } : {}),
        ...(edit.kind !== "del" ? { new: fresh } : {}),
      })
    } else current = null
    if (edit.kind !== "add") old += 1
    if (edit.kind !== "del") fresh += 1
  })
  return hunks
}

const CELLS = 1_000_000

function middle(one: string[], two: string[]): Edit[] {
  const replaced = [
    ...one.map((text): Edit => ({ kind: "del", text })),
    ...two.map((text): Edit => ({ kind: "add", text })),
  ]
  if (!one.length || !two.length || one.length * two.length > CELLS) return replaced
  const wide = two.length + 1
  const table = new Uint32Array((one.length + 1) * wide)
  for (let a = one.length - 1; a >= 0; a -= 1) {
    for (let b = two.length - 1; b >= 0; b -= 1) {
      table[a * wide + b] =
        one[a] === two[b]
          ? (table[(a + 1) * wide + b + 1] as number) + 1
          : Math.max(table[(a + 1) * wide + b] as number, table[a * wide + b + 1] as number)
    }
  }
  const out: Edit[] = []
  let a = 0
  let b = 0
  while (a < one.length && b < two.length) {
    if (one[a] === two[b]) {
      out.push({ kind: "context", text: one[a] as string })
      a += 1
      b += 1
    } else if ((table[(a + 1) * wide + b] as number) >= (table[a * wide + b + 1] as number)) {
      out.push({ kind: "del", text: one[a] as string })
      a += 1
    } else {
      out.push({ kind: "add", text: two[b] as string })
      b += 1
    }
  }
  for (; a < one.length; a += 1) out.push({ kind: "del", text: one[a] as string })
  for (; b < two.length; b += 1) out.push({ kind: "add", text: two[b] as string })
  return out
}
