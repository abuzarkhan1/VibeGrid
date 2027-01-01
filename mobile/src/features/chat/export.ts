import type { Block } from "../../api/generated/contract"
import { redact } from "../../security/redact"

export type Format = "markdown" | "json"

const NAMES: Partial<Record<Block["role"], string>> = { user: "You", assistant: "Agent", plan: "Plan" }

export const fileName = (title: string, format: Format) => {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60)
  return `${base || "chat"}.${format === "json" ? "json" : "md"}`
}

export function exportText(title: string, markdown: string, format: Format, blocks: Block[]) {
  if (format === "markdown") return redact(markdown)
  const messages = blocks
    .filter(block => NAMES[block.role])
    .map(block => ({
      role: block.role,
      text: redact(block.text),
      ...(block.at ? { at: new Date(block.at).toISOString() } : {}),
      ...(block.attachments?.length ? { attachmentsLeftOut: block.attachments.length } : {}),
    }))
  return JSON.stringify({ version: 1, title: redact(title), messages }, null, 2)
}

export const hiddenCount = (text: string) => (text.match(/\[hidden(?: key| token)?\]/g) ?? []).length
