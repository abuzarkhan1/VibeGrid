import type { Vault } from "../app/ports"
import { Stored } from "./stored"

export type ModelMemory = { provider: string; model: string; effort?: string }
export type Scoped = { models: Record<string, ModelMemory> }

export class ScopedBook extends Stored<Scoped> {
  constructor(vault: Vault, hostId: string) {
    super(vault, `scoped/${hostId}`, { models: {} }, value => {
      const models = Object.entries((value as Scoped | null)?.models ?? {}).filter(
        ([, item]) => typeof item?.provider === "string" && typeof item?.model === "string",
      )
      return { models: Object.fromEntries(models.slice(0, 200)) }
    })
  }

  choose(projectId: string, choice: ModelMemory) {
    this.set({ models: { ...this.get().models, [projectId]: choice } })
  }

  retain(projects: Set<string>) {
    const entries = Object.entries(this.get().models)
    const kept = entries.filter(([id]) => projects.has(id))
    if (kept.length !== entries.length) this.set({ models: Object.fromEntries(kept) })
  }
}
