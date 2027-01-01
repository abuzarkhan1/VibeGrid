import { useStore } from "zustand"
import { useApp } from "./context"

export function useUpdates() {
  const { updates } = useApp()
  const { offer, checkedAt, automatic, hidden } = useStore(updates.memory.store)
  return { updates, offer, checkedAt, automatic, hidden, ...useStore(updates.store) }
}
