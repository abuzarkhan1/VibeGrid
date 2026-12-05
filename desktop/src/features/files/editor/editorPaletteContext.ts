// FILE: editorPaletteContext.ts
// Purpose: The live editor behind the command palette: save, reveal, symbols,
//          problems, search and folding on the current CodeMirror view.
// Layer: Editor UI

import { foldAll, unfoldAll } from "@codemirror/language";
import { forEachDiagnostic, setDiagnosticsEffect } from "@codemirror/lint";
import { openSearchPanel } from "@codemirror/search";
import { StateEffect, type EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type {
  EditorPaletteContext,
  PaletteProblem,
  PaletteSymbol,
  PaletteWorkspaceSymbol,
} from "../model/editorPalette";
import { openReplacePanel } from "./editorSearch";
import { isTypeScriptPath } from "./editorTypeScript";
import { sharedTsLanguageClient } from "./typescript/tsServiceClient";

export const PALETTE_PROBLEM_CAP = 100;

export function problemsForState(
  state: EditorState,
  cap = PALETTE_PROBLEM_CAP,
): PaletteProblem[] {
  const problems: PaletteProblem[] = [];
  forEachDiagnostic(state, (diagnostic, from, to) => {
    const start = clamp(from, 0, state.doc.length);
    problems.push({
      from: start,
      to: clamp(to, start, state.doc.length),
      line: state.doc.lineAt(start).number,
      // CodeMirror's fourth level is "hint"; the palette only colours three.
      severity: diagnostic.severity === "hint" ? "info" : diagnostic.severity,
      message: diagnostic.message,
      source: diagnostic.source,
    });
  });
  return problems.sort((a, b) => a.from - b.from).slice(0, cap);
}

type ProblemsStore = {
  snapshot(): PaletteProblem[];
  subscribe(listener: () => void): () => void;
};

const problemsStores = new WeakMap<EditorView, ProblemsStore>();

/**
 * One live problems snapshot per view. The palette opens before the linter or
 * the TypeScript worker has published anything, so a one-shot read would show
 * an empty list that never fills.
 */
function problemsStore(view: EditorView): ProblemsStore {
  const existing = problemsStores.get(view);
  if (existing) return existing;

  let current = problemsForState(view.state);
  const listeners = new Set<() => void>();
  const store: ProblemsStore = {
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  problemsStores.set(view, store);
  // One listener for the view's lifetime; registering another palette context
  // on the same view must not stack a second one.
  view.dispatch({
    effects: StateEffect.appendConfig.of(
      EditorView.updateListener.of((update) => {
        const diagnosticsArrived = update.transactions.some((transaction) =>
          transaction.effects.some((effect) => effect.is(setDiagnosticsEffect)),
        );
        if (!diagnosticsArrived && !update.docChanged) return;
        const next = problemsForState(update.state);
        if (sameProblems(next, current)) return;
        current = next;
        for (const listener of listeners) listener();
      }),
    ),
  });
  return store;
}

function sameProblems(a: PaletteProblem[], b: PaletteProblem[]): boolean {
  return (
    a.length === b.length &&
    a.every((row, index) => {
      const other = b[index]!;
      return (
        row.from === other.from &&
        row.to === other.to &&
        row.line === other.line &&
        row.severity === other.severity &&
        row.message === other.message &&
        row.source === other.source
      );
    })
  );
}

export function createEditorPaletteContext(
  view: EditorView,
  path: string,
  save: () => void,
): EditorPaletteContext {
  const store = problemsStore(view);
  const revealOffset = (from: number, to: number) => {
    const length = view.state.doc.length;
    const start = clamp(from, 0, length);
    view.dispatch({
      selection: { anchor: start, head: clamp(to, start, length) },
      scrollIntoView: true,
    });
    view.focus();
  };

  return {
    path,
    lineCount: () => view.state.doc.lines,
    save,
    revealLine(line, column = 1) {
      const target = clamp(
        Number.isFinite(line) ? Math.floor(line) : 1,
        1,
        view.state.doc.lines,
      );
      const info = view.state.doc.line(target);
      const offset =
        info.from +
        clamp(Number.isFinite(column) ? Math.floor(column) : 1, 1, info.length + 1) -
        1;
      revealOffset(offset, offset);
    },
    revealOffset,
    symbols(): Promise<PaletteSymbol[]> {
      if (!isTypeScriptPath(path)) return Promise.resolve([]);
      const text = view.state.doc.toString();
      return sharedTsLanguageClient()
        .symbols(path, text)
        .then((symbols) =>
          symbols.map((symbol) => ({
            name: symbol.name,
            kind: symbol.kind,
            depth: symbol.depth,
            line: view.state.doc.lineAt(
              Math.min(symbol.from, view.state.doc.length),
            ).number,
            from: symbol.from,
            to: symbol.to,
          })),
        );
    },
    workspaceSymbols(query: string): Promise<PaletteWorkspaceSymbol[]> {
      if (!isTypeScriptPath(path)) return Promise.resolve([]);
      const text = view.state.doc.toString();
      return sharedTsLanguageClient()
        .workspaceSymbols(path, text, query)
        .then((symbols) =>
          symbols.map((symbol) => ({
            name: symbol.name,
            kind: symbol.kind,
            path: symbol.path,
            line: symbol.line,
            column: symbol.column,
          })),
        );
    },
    problems: () => store.snapshot(),
    subscribeProblems: (listener) => store.subscribe(listener),
    find() {
      openSearchPanel(view);
    },
    replace() {
      openReplacePanel(view);
    },
    foldAll() {
      foldAll(view);
    },
    unfoldAll() {
      unfoldAll(view);
    },
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}
