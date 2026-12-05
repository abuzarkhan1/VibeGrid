// FILE: editorDebug.ts
// Purpose: The debugger's editor surface: a breakpoint gutter with click-to-
//          toggle dots and the paused-line highlight for the selected frame.
//          Breakpoint/pause state lives in the debug store; the editor renders
//          it through state effects so the gutter stays in sync with React.
// Layer: Files editor (CodeMirror extension)

import { Facet, StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutter,
  type DecorationSet,
} from "@codemirror/view";

export type EditorDebugOptions = {
  /** Toggles the breakpoint on the gutter line. */
  onToggleBreakpoint: (line: number) => void;
};

const setBreakpointsEffect = StateEffect.define<readonly number[]>();
const setPausedLineEffect = StateEffect.define<number | null>();

type DebugEditorState = { lines: readonly number[]; pausedLine: number | null };

const debugField = StateField.define<DebugEditorState>({
  create: () => ({ lines: [], pausedLine: null }),
  update(state, transaction) {
    let next = state;
    for (const effect of transaction.effects) {
      if (effect.is(setBreakpointsEffect)) next = { ...next, lines: effect.value };
      if (effect.is(setPausedLineEffect)) next = { ...next, pausedLine: effect.value };
    }
    return next;
  },
});

const debugOptionsFacet = Facet.define<EditorDebugOptions, EditorDebugOptions>({
  combine: (values) => values[0],
});

class BreakpointMarker extends GutterMarker {
  toDOM() {
    const dot = document.createElement("div");
    dot.className = "cm-breakpointDot";
    return dot;
  }
}

const breakpointMarker = new BreakpointMarker();

/** Reserves the dot column so lines do not shift on the first breakpoint. */
class BreakpointSpacer extends GutterMarker {
  toDOM() {
    const spacer = document.createElement("div");
    spacer.className = "cm-breakpointSpacer";
    return spacer;
  }
}

const breakpointSpacer = new BreakpointSpacer();

const pausedLineDecoration = Decoration.line({ class: "cm-debugPausedLine" });

const pausedLineHighlight = EditorView.decorations.compute(
  [debugField],
  (state): DecorationSet => {
    const paused = state.field(debugField).pausedLine;
    if (!paused || paused > state.doc.lines) return Decoration.none;
    return Decoration.set([
      pausedLineDecoration.range(state.doc.line(paused).from),
    ]);
  },
);

const breakpointGutter = gutter({
  class: "cm-breakpointGutter",
  lineMarker: (view, line) =>
    view.state
      .field(debugField)
      .lines.includes(view.state.doc.lineAt(line.from).number)
      ? breakpointMarker
      : null,
  lineMarkerChange: (update) =>
    update.startState.field(debugField) !== update.state.field(debugField),
  initialSpacer: () => breakpointSpacer,
  domEventHandlers: {
    mousedown(view, line) {
      const lineNumber = view.state.doc.lineAt(line.from).number;
      view.state.facet(debugOptionsFacet).onToggleBreakpoint(lineNumber);
      return true;
    },
  },
});

/** Gutter chrome: the dot lane left of the line numbers, ghost dots on hover. */
const debugTheme = EditorView.theme({
  ".cm-breakpointGutter": {
    width: "14px",
    cursor: "pointer",
  },
  ".cm-breakpointGutter .cm-gutterElement": {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  ".cm-breakpointDot": {
    width: "8px",
    height: "8px",
    borderRadius: "9999px",
    background: "var(--color-state-danger, #ef4444)",
    opacity: 0.9,
  },
  ".cm-breakpointSpacer": {
    width: "8px",
    height: "8px",
  },
  ".cm-breakpointGutter .cm-gutterElement:hover::before": {
    content: "''",
    position: "absolute",
    width: "8px",
    height: "8px",
    borderRadius: "9999px",
    background: "var(--color-state-danger, #ef4444)",
    opacity: 0.35,
  },
  ".cm-debugPausedLine": {
    background:
      "color-mix(in srgb, var(--color-state-warn, #eab308) 22%, transparent)",
  },
});

/**
 * Debug chrome for a source editor. Breakpoint lines and the paused line are
 * pushed in from React with `updateEditorBreakpoints` / `updateEditorPausedLine`.
 */
export function editorDebug(options: EditorDebugOptions): Extension {
  return [
    debugField,
    breakpointGutter,
    pausedLineHighlight,
    debugTheme,
    debugOptionsFacet.of(options),
  ];
}

/** Replaces this editor's breakpoint lines (from the debug store). */
export function updateEditorBreakpoints(
  view: EditorView,
  lines: readonly number[],
) {
  const current = view.state.field(debugField).lines;
  if (
    current.length === lines.length &&
    current.every((line, index) => line === lines[index])
  )
    return;
  view.dispatch({ effects: setBreakpointsEffect.of([...lines]) });
}

/** Moves (or clears) the paused-line highlight for the current frame. */
export function updateEditorPausedLine(view: EditorView, line: number | null) {
  if (view.state.field(debugField).pausedLine === line) return;
  view.dispatch({ effects: setPausedLineEffect.of(line) });
}
