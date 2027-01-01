import type { Vault } from "../app/ports"
import { Stored } from "./stored"

export type Bookmark = { blockId: string; sessionId: string; projectId: string; at: number }
export type Saved = { bookmarks: Bookmark[] }

export class Bookmarks extends Stored<Saved> {
  constructor(vault: Vault, hostId: string) {
    super(vault, `bookmarks/${hostId}`, { bookmarks: [] }, value => {
      const list = (value as Saved | null)?.bookmarks
      return {
        bookmarks: Array.isArray(list)
          ? list
              .filter(item =>
                [item?.blockId, item?.sessionId, item?.projectId].every(part => typeof part === "string"),
              )
              .map(({ blockId, sessionId, projectId, at }) => ({
                blockId,
                sessionId,
                projectId,
                at: Number(at) || 0,
              }))
              .slice(0, 500)
          : [],
      }
    })
  }

  has = (sessionId: string, blockId: string) =>
    this.get().bookmarks.some(item => item.sessionId === sessionId && item.blockId === blockId)

  toggle(bookmark: Bookmark) {
    const without = this.get().bookmarks.filter(
      item => item.sessionId !== bookmark.sessionId || item.blockId !== bookmark.blockId,
    )
    const added = without.length === this.get().bookmarks.length
    this.set({ bookmarks: added ? [bookmark, ...without].slice(0, 500) : without })
    return added
  }

  retain(projects: Set<string>) {
    const kept = this.get().bookmarks.filter(item => projects.has(item.projectId))
    if (kept.length !== this.get().bookmarks.length) this.set({ bookmarks: kept })
  }
}
