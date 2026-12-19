import type { BuiltinSkill } from "../../skills/model/skills";

export const COMPACT_COMMAND: BuiltinSkill = {
  kind: "builtin",
  name: "compact",
  invocation: "compact",
  description: "Summarize older conversation context to free space.",
  scope: "builtin",
  source: "vibegrid",
};

export function isCompactCommand(text: string): boolean {
  return /^\s*\/compact\s*$/i.test(text);
}
