import type { Capability } from "../api/generated/contract"

export type Flags = {
  capabilities: Record<Capability, boolean>
  voiceMessages: boolean
  liveWatch: boolean
  themeEditor: boolean
  dynamicColor: boolean
}

export const flags: Flags = {
  capabilities: {
    view: true,
    chat: true,
    decide: true,
    edit: true,
    gitWrite: true,
    shell: true,
    preview: true,
    attach: true,
    manage: true,
    restore: true,
    delegate: true,
    export: true,
    usage: true,
  },
  voiceMessages: false,
  liveWatch: false,
  themeEditor: true,
  dynamicColor: true,
}

export const OFF_REASONS = {
  voiceMessages: "No agent on the desktop accepts audio yet. Use voice to text instead.",
  liveWatch: "Android does not offer a background service type that fits this use.",
} as const
