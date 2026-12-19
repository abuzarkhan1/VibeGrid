import { Facet, StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutter,
  type DecorationSet,
} from "@codemirror/view";

export type EditorDebugOptions = {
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

export function editorDebug(options: EditorDebugOptions): Extension {
  return [
    debugField,
    breakpointGutter,
    pausedLineHighlight,
    debugTheme,
    debugOptionsFacet.of(options),
  ];
}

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

export function updateEditorPausedLine(view: EditorView, line: number | null) {
  if (view.state.field(debugField).pausedLine === line) return;
  view.dispatch({ effects: setPausedLineEffect.of(line) });
}
