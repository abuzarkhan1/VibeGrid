import type { Clock, Vault } from "../app/ports"
import { Stored } from "./stored"

export type ContextChip = { id: string; label: string }
export type Attempt = { id: string; body: string; revision: string; epoch: string }
export type Draft = {
  text: string
  at: number
  attempt?: Attempt
  reply?: { blockId: string; preview: string }
  context: ContextChip[]
  skills: ContextChip[]
}

export type Drafts = { drafts: Record<string, Draft> }

export const EMPTY: Draft = { text: "", at: 0, context: [], skills: [] }
const EXPIRES = 24 * 60 * 60 * 1000

const chips = (value: unknown): ContextChip[] =>
  Array.isArray(value)
    ? value
        .filter(
          (item): item is ContextChip => typeof item?.id === "string" && typeof item?.label === "string",
        )
        .slice(0, 20)
    : []

export const draftKey = (projectId: string, sessionId?: string) => sessionId ?? `new:${projectId}`

export class DraftBook extends Stored<Drafts> {
  constructor(vault: Vault, hostId: string, private readonly clock: Clock) {
    super(
      vault,
      `drafts/${hostId}`,
      { drafts: {} },
      value => {
        const source = ((value as Drafts | null)?.drafts ?? {}) as Record<string, Partial<Draft>>
        const now = clock.now()
        const entries = Object.entries(source)
          .filter(([, draft]) => typeof draft.text === "string" && now - Number(draft.at) < EXPIRES)
          .map(([key, draft]): [string, Draft] => [
            key,
            {
              ...draft,
              text: draft.text as string,
              at: Number(draft.at),
              context: chips(draft.context),
              skills: chips(draft.skills),
            },
          ])
        return { drafts: Object.fromEntries(entries) }
      },
      400,
    )
  }

  draft = (key: string): Draft => this.get().drafts[key] ?? EMPTY

  change(key: string, change: Partial<Draft>) {
    const next = { ...this.draft(key), ...change, at: this.clock.now() }
    const drafts = { ...this.get().drafts }
    if (next.text || next.reply || next.context.length || next.skills.length || next.attempt)
      drafts[key] = next
    else delete drafts[key]
    this.set({ drafts })
  }

  discard(key: string) {
    const drafts = { ...this.get().drafts }
    delete drafts[key]
    this.set({ drafts })
  }

  prune(sessions: Set<string>, projects: Set<string>) {
    const entries = Object.entries(this.get().drafts)
    const kept = entries.filter(([key]) =>
      key.startsWith("new:") ? projects.has(key.slice(4)) : sessions.has(key),
    )
    if (kept.length !== entries.length) this.set({ drafts: Object.fromEntries(kept) })
  }
}
