export const SHELL_TOOL_KINDS = [
  "execute",
  "command_execution",
  "shell",
  "bash",
  "command",
] as const;

export function isShellToolKind(kind: string | null | undefined): boolean {
  if (!kind) return false;
  return (SHELL_TOOL_KINDS as readonly string[]).includes(kind.toLowerCase());
}
