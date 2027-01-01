import { enabled } from "../app/ports"
import { flags } from "../app/flags"
import type { Bootstrap, Capability, Operation, OperationKind } from "../api/generated/contract"

export const REQUIRED: Record<OperationKind, Capability> = {
  create: "chat",
  send: "chat",
  stop: "chat",
  steer: "chat",
  queueEdit: "chat",
  queueMove: "chat",
  queueCancel: "chat",
  queueResume: "chat",
  fork: "chat",
  regenerate: "chat",
  compact: "chat",
  decide: "decide",
  answer: "decide",
  save: "edit",
  stage: "gitWrite",
  unstage: "gitWrite",
  commit: "gitWrite",
  push: "gitWrite",
  openShell: "shell",
  closeShell: "shell",
  rename: "manage",
  pin: "manage",
  archive: "manage",
  restoreSession: "manage",
  deleteSession: "manage",
  updateGoal: "manage",
  createWorktree: "manage",
  createCheckpoint: "restore",
  restoreCheckpoint: "restore",
  delegate: "delegate",
}

export const CAPABILITY_COPY: Record<Capability, { name: string; detail: string }> = {
  view: { name: "View", detail: "Read chats, files and changes in this project." },
  chat: { name: "Chat", detail: "Send messages and start or stop agents." },
  decide: { name: "Answer requests", detail: "Allow a request once, deny it or answer a question." },
  edit: { name: "Edit files", detail: "Save text files in this project." },
  gitWrite: { name: "Change Git", detail: "Stage, commit and push." },
  shell: { name: "Terminal", detail: "Run any command as you on the computer." },
  preview: { name: "Preview", detail: "See pictures of approved local pages." },
  attach: { name: "Attach", detail: "Send photos and files to an agent." },
  manage: { name: "Manage chats", detail: "Rename, pin, archive and delete chats." },
  restore: { name: "Restore", detail: "Create and restore checkpoints." },
  delegate: { name: "Delegate", detail: "Give tasks to teammates." },
  export: { name: "Export", detail: "Save a copy of a chat outside the app." },
  usage: { name: "Usage", detail: "See usage, limits and cost." },
}

export const capabilities = (bootstrap: Bootstrap | undefined, projectId: string): Capability[] =>
  bootstrap?.grants.find(grant => grant.projectId === projectId)?.capabilities ?? []

export const holds = (bootstrap: Bootstrap | undefined, projectId: string, capability: Capability) =>
  enabled(flags.capabilities[capability], capabilities(bootstrap, projectId).includes(capability))

export const holdsAnywhere = (bootstrap: Bootstrap | undefined, capability: Capability) =>
  enabled(
    flags.capabilities[capability],
    bootstrap?.grants.some(grant => grant.capabilities.includes(capability)),
  )

export const allows = (bootstrap: Bootstrap | undefined, op: Operation) =>
  holds(bootstrap, op.projectId, REQUIRED[op.kind])
