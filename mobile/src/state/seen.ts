import type { Vault } from "../app/ports"
import { Stored } from "./stored"

export type Seen = { at: Record<string, number>; since: number }

export class SeenBook extends Stored<Seen> {
  constructor(vault: Vault, hostId: string, now: number) {
    super(
      vault,
      `seen/${hostId}`,
      { at: {}, since: now },
      value => {
        const source = value as Partial<Seen> | null
        const entries = Object.entries(source?.at ?? {}).filter(([, at]) => typeof at === "number")
        return { at: Object.fromEntries(entries.slice(-500)), since: Number(source?.since) || now }
      },
      500,
    )
  }

  mark(sessionId: string, at: number) {
    const { [sessionId]: _, ...rest } = this.get().at
    this.set({ at: { ...rest, [sessionId]: at } })
  }
}

export const unread = (seen: Seen, session: { id: string; updatedAt: number; status: string }) =>
  session.status !== "running" && session.updatedAt > (seen.at[session.id] ?? seen.since)
