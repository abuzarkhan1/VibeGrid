import type { Usage } from "../../api/generated/contract"

type Entry = Usage["providers"][number]
export type Sum = { value: number | null; partial: boolean }
export type ProviderTotal = {
  id: string
  label: string
  input: Sum
  output: Sum
  cached: Sum
  cost: Sum
  estimated: boolean
}

function sum(entries: Entry[], read: (entry: Entry) => number | null | undefined): Sum {
  const known = entries.map(read).filter((value): value is number => typeof value === "number")
  return {
    value: known.length ? known.reduce((total, value) => total + value, 0) : null,
    partial: known.length > 0 && known.length < entries.length,
  }
}

const total = (id: string, label: string, entries: Entry[]): ProviderTotal => ({
  id,
  label,
  input: sum(entries, item => item.inputTokens),
  output: sum(entries, item => item.outputTokens),
  cached: sum(entries, item => item.cachedTokens),
  cost: sum(entries, item => item.costUsd),
  estimated: entries.some(item => item.source === "estimate"),
})

export function usageTotals(usage: Usage, projectId?: string) {
  const entries = usage.providers.filter(item => !projectId || item.projectId === projectId)
  const groups = new Map<string, Entry[]>()
  for (const entry of entries) groups.set(entry.id, [...(groups.get(entry.id) ?? []), entry])
  return {
    all: total("all", "All agents", entries),
    providers: [...groups].map(([id, list]) => total(id, list[0]?.label ?? id, list)),
  }
}

export const money = ({ value, partial }: Sum) =>
  value === null ? "Unavailable" : `US$${value.toFixed(2)}${partial ? " or more" : ""}`
