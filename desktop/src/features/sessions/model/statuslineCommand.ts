import type { BuiltinSkill } from "../../skills/model/skills";

export const STATUSLINE_COMMAND: BuiltinSkill = {
  kind: "builtin",
  name: "statusline",
  invocation: "statusline",
  description: "Customize or clear the footer statusline.",
  scope: "builtin",
  source: "vibegrid",
};

export type StatuslineCommand =
  | { matched: false }
  | { matched: true; action: "open" }
  | { matched: true; action: "clear" }
  | { matched: true; action: "reset" }
  | { matched: true; action: "set"; template: string };

/** Parse `/statusline`, `/statusline off`, `/statusline reset`, or `/statusline <template>`. */
export function parseStatuslineCommand(text: string): StatuslineCommand {
  const match = text.match(/^\s*\/statusline(?:\s+([\s\S]*))?\s*$/i);
  if (!match) return { matched: false };
  const arg = (match[1] ?? "").trim();
  if (!arg) return { matched: true, action: "open" };
  if (/^(off|none|clear|hide)$/i.test(arg)) return { matched: true, action: "clear" };
  if (/^(reset|default)$/i.test(arg)) return { matched: true, action: "reset" };
  return { matched: true, action: "set", template: arg };
}
