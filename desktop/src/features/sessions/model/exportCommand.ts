import type { BuiltinSkill } from "../../skills/model/skills";

export const EXPORT_COMMAND: BuiltinSkill = {
  kind: "builtin",
  name: "export",
  invocation: "export",
  description: "Export this conversation as Markdown.",
  scope: "builtin",
  source: "vibegrid",
};

/** Match standalone `/export` so ordinary prose mentioning `/export` is left intact. */
export function isExportCommand(text: string): boolean {
  return /^\s*\/export\s*$/i.test(text);
}
