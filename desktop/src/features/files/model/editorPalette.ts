import { ALT, MOD } from "../../../platform/tauri/platform";

export type PaletteMode =
  | "files"
  | "commands"
  | "gotoLine"
  | "symbols"
  | "workspaceSymbols"
  | "problems";

const MODE_PREFIX: Partial<Record<PaletteMode, string>> = {
  commands: ">",
  gotoLine: ":",
  symbols: "@",
  workspaceSymbols: "#",
  problems: "!",
};

export function paletteModeFor(query: string): PaletteMode {
  const head = query.trimStart()[0];
  if (head === MODE_PREFIX.commands) return "commands";
  if (head === MODE_PREFIX.gotoLine) return "gotoLine";
  if (head === MODE_PREFIX.symbols) return "symbols";
  if (head === MODE_PREFIX.workspaceSymbols) return "workspaceSymbols";
  if (head === MODE_PREFIX.problems) return "problems";
  return "files";
}

export function paletteQuery(query: string, mode: PaletteMode): string {
  if (mode === "files") return query;
  return query.trimStart().slice(1).trim();
}

const GOTO_LINE = /^(\d+)(?:[:,]\s*(\d+))?$/;

export function parseGotoLine(
  input: string,
): { line: number; column: number } | null {
  const match = GOTO_LINE.exec(input.trim());
  if (!match) return null;
  const line = Number(match[1]);
  const column = match[2] === undefined ? 1 : Number(match[2]);
  if (!Number.isSafeInteger(line) || line < 1) return null;
  if (!Number.isSafeInteger(column) || column < 1) return null;
  return { line, column };
}

export type PaletteSymbol = {
  name: string;
  kind: string;
  depth: number;
  line: number;
  from: number;
  to: number;
};

export type PaletteWorkspaceSymbol = {
  name: string;
  kind: string;
  path: string;
  line: number;
  column: number;
};

export type PaletteProblem = {
  from: number;
  to: number;
  line: number;
  severity: "error" | "warning" | "info";
  message: string;
  source?: string;
};

export type EditorPaletteContext = {
  path: string;
  lineCount(): number;
  save(): void;
  revealLine(line: number, column?: number): void;
  revealOffset(from: number, to: number): void;
  symbols(): Promise<PaletteSymbol[]>;
  workspaceSymbols(query: string): Promise<PaletteWorkspaceSymbol[]>;
  problems(): PaletteProblem[];
  subscribeProblems(listener: () => void): () => void;
  find(): void;
  replace(): void;
  foldAll(): void;
  unfoldAll(): void;
};

export type EditorPaletteCommand = {
  id: string;
  label: string;
  hint?: string;
};

export const editorPaletteCommands: readonly EditorPaletteCommand[] = [
  { id: "editor.save", label: "Save File", hint: `${MOD}S` },
  { id: "editor.gotoLine", label: "Go to Line…", hint: ":" },
  { id: "editor.symbols", label: "Go to Symbol in File…", hint: "@" },
  {
    id: "editor.workspaceSymbols",
    label: "Go to Symbol in Workspace…",
    hint: "#",
  },
  { id: "editor.problems", label: "Show Problems", hint: "!" },
  { id: "editor.find", label: "Find in File", hint: `${MOD}F` },
  { id: "editor.replace", label: "Replace in File", hint: `${MOD}${ALT}F` },
  { id: "editor.foldAll", label: "Fold All" },
  { id: "editor.unfoldAll", label: "Unfold All" },
];

let editors: EditorPaletteContext[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

export function registerActiveEditor(context: EditorPaletteContext): () => void {
  editors = [...editors, context];
  emit();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    editors = editors.filter((entry) => entry !== context);
    emit();
  };
}

export function activeEditor(): EditorPaletteContext | null {
  return editors.length > 0 ? editors[editors.length - 1]! : null;
}

export function focusActiveEditor(context: EditorPaletteContext): void {
  const index = editors.indexOf(context);
  if (index < 0 || index === editors.length - 1) return;
  editors = [
    ...editors.slice(0, index),
    ...editors.slice(index + 1),
    context,
  ];
  emit();
}

export function subscribeActiveEditor(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
