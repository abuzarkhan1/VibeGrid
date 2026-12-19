import { basename } from "../../../platform/tauri/fs";
import type { FilePaneTab } from "../../workspace/model/layout";

export type TerminalMetaPatch = {
  title?: string;
  cwd?: string;
  foreground?: string | null;
};

export type RunningTerminal = {
  id: string;
  process: string;
  cwd: string;
  label: string;
};

export function defaultTerminalTitle(cwd: string): string {
  const name = basename(cwd);
  if (!name || name === "/") return "Terminal";
  return name;
}

export function terminalTabLabel(file: FilePaneTab): string {
  return file.path?.trim() || defaultTerminalTitle(file.cwd);
}

export function applyTerminalMeta(
  file: FilePaneTab,
  patch: TerminalMetaPatch,
): FilePaneTab {
  if (!file.terminal) return file;
  const path = patch.title ?? file.path;
  const cwd = patch.cwd ?? file.cwd;
  const foreground =
    patch.foreground === undefined
      ? file.foreground
      : (patch.foreground?.trim() || undefined);
  if (
    path === file.path &&
    cwd === file.cwd &&
    foreground === file.foreground
  ) {
    return file;
  }
  return {
    ...file,
    path,
    cwd,
    foreground,
  };
}

export function listRunningTerminals(
  files: Iterable<FilePaneTab>,
): RunningTerminal[] {
  const running: RunningTerminal[] = [];
  for (const file of files) {
    const process = file.foreground?.trim();
    if (!file.terminal || !process) continue;
    running.push({
      id: file.id,
      process,
      cwd: file.cwd,
      label: defaultTerminalTitle(file.cwd),
    });
  }
  return running;
}

export function runningTerminalChipLabel(terminals: RunningTerminal[]): string {
  if (terminals.length === 0) return "";
  const counts = new Map<string, number>();
  const order: string[] = [];
  for (const terminal of terminals) {
    if (!counts.has(terminal.process)) order.push(terminal.process);
    counts.set(terminal.process, (counts.get(terminal.process) ?? 0) + 1);
  }
  return order
    .map((name) => {
      const n = counts.get(name) ?? 1;
      return n > 1 ? `${name} ×${n}` : name;
    })
    .join(" · ");
}

const OSC_CWD =
  /\x1b\]7;file:\/\/[^/]*(\/[^\x07\x1b]*)(?:\x07|\x1b\\)/g;

function decodeOscPath(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function scanOscCwd(
  chunk: string,
  buffer: string,
): { cwd?: string; rest: string } {
  const merged = buffer + chunk;
  let cwd: string | undefined;
  let last = 0;
  for (const match of merged.matchAll(OSC_CWD)) {
    const index = match.index ?? 0;
    const path = decodeOscPath(match[1] ?? "");
    if (path) cwd = path;
    last = index + match[0].length;
  }
  const tail = merged.slice(last);
  const rest = tail.length > 256 ? tail.slice(-256) : tail;
  return { cwd, rest };
}

export function newTerminalCwd({
  activeFile,
  session,
  fallback,
}: {
  activeFile?: Pick<FilePaneTab, "cwd">;
  session?: { cwd: string; worktreeCwd?: string; worktreeRemoved?: boolean };
  fallback: string;
}): string {
  if (session?.worktreeCwd && !session.worktreeRemoved)
    return session.worktreeCwd;
  return activeFile?.cwd ?? session?.cwd ?? fallback;
}
