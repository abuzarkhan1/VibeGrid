import type { History } from "../../api/generated/contract"

const WORDS: Record<string, string> = {
  pair: "This phone was paired",
  grants: "Permissions changed",
  revoke: "This phone was removed",
  reconnect: "Connected",
  prove: "Identity check",
  shellLease: "Terminal shared",
  send: "Message sent",
  steer: "Running agent guided",
  stop: "Agent stopped",
  create: "Chat started",
  decide: "Request answered",
  answer: "Question answered",
  export: "Chat exported",
  save: "File saved",
  archive: "Chat archived",
  restoreSession: "Chat restored",
  deleteSession: "Chat deleted",
  rename: "Chat renamed",
  pin: "Pin changed",
  commit: "Commit made",
  delegate: "Task given",
  restoreCheckpoint: "Checkpoint restored",
  createCheckpoint: "Checkpoint created",
  openShell: "Terminal opened",
  closeShell: "Terminal closed",
  terminalInput: "Terminal input",
}
const spaced = (value: string) =>
  value.replace(/([a-z])([A-Z])/g, (_, one: string, two: string) => `${one} ${two.toLowerCase()}`)
const title = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)

export const operationLabel = (operation: string) =>
  WORDS[operation] ?? title(spaced(operation).replace(/_/g, " "))

export const refused = (result: string) =>
  !["applied", "approved", "changed", "granted", "ok", "accepted"].includes(result)

export type HistoryFilter = "all" | "access" | "refused"
const ACCESS = new Set(["pair", "grants", "revoke", "reconnect", "prove", "shellLease"])

export const filterHistory = (events: History["events"], filter: HistoryFilter) =>
  events
    .filter(item =>
      filter === "all" ? true : filter === "access" ? ACCESS.has(item.operation) : refused(item.result),
    )
    .sort((one, two) => two.at - one.at)
