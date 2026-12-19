import { diff } from "@codemirror/merge";
import type { Annotation, ChangeSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

const DOC_DIFF = { scanLimit: 5_000, timeout: 100 };

// EXTERNAL(CodeMirror): CodeMirror `EditorView` splits documents on any line break into LF-only
// storage, so inserting or diffing unnormalized CRLF text turns lone `\r` characters into extra
// blank lines.
export function normalizeLineBreaks(value: string): string {
  return value.includes("\r") ? value.replace(/\r\n?/g, "\n") : value;
}

export type LineEnding = "\n" | "\r\n" | "\r";

export function detectLineEnding(value: string): LineEnding {
  return value.includes("\r\n") ? "\r\n" : value.includes("\r") ? "\r" : "\n";
}

export function restoreLineEnding(value: string, eol: LineEnding): string {
  return eol === "\n" ? value : value.replace(/\n/g, eol);
}

export function editorDocChanges(from: string, to: string): ChangeSpec[] {
  const target = normalizeLineBreaks(to);
  if (from === target) return [];
  return diff(from, target, DOC_DIFF).map((change) => ({
    from: change.fromA,
    to: change.toA,
    insert: target.slice(change.fromB, change.toB),
  }));
}

export function replaceEditorDoc(
  view: EditorView,
  next: string,
  options?: {
    selection?: { anchor: number; head?: number };
    annotations?: readonly Annotation<unknown>[];
  },
): boolean {
  const prev = view.state.doc.toString();
  const target = normalizeLineBreaks(next);
  if (prev === target) return false;
  const changes = editorDocChanges(prev, target);
  view.dispatch({
    changes:
      changes.length > 0
        ? changes
        : { from: 0, to: view.state.doc.length, insert: target },
    selection: options?.selection,
    annotations: options?.annotations,
    scrollIntoView: false,
    effects: view.scrollSnapshot(),
  });
  return true;
}

export function preserveEditorViewport(view: EditorView, mutate: () => void) {
  const head = view.state.selection.main.head;
  const before = view.coordsAtPos(head);
  const scroller = view.scrollDOM;
  const scrollerTop = scroller.getBoundingClientRect().top;
  const offsetY = before ? before.top - scrollerTop : null;
  const scrollTop = scroller.scrollTop;
  const scrollLeft = scroller.scrollLeft;

  mutate();

  const restore = () => {
    if (!view.dom.isConnected) return;
    if (offsetY == null) {
      scroller.scrollTop = scrollTop;
      scroller.scrollLeft = scrollLeft;
      return;
    }
    const after = view.coordsAtPos(view.state.selection.main.head);
    if (!after) return;
    scroller.scrollTop +=
      after.top - scroller.getBoundingClientRect().top - offsetY;
  };
  restore();
  view.requestMeasure({
    key: preserveEditorViewport,
    read: () => {
      if (!view.dom.isConnected || offsetY == null) return null;
      const after = view.coordsAtPos(view.state.selection.main.head);
      return after
        ? after.top - scroller.getBoundingClientRect().top - offsetY
        : null;
    },
    write: (shift) => {
      if (!view.dom.isConnected) return;
      if (offsetY == null) {
        scroller.scrollTop = scrollTop;
        scroller.scrollLeft = scrollLeft;
      } else if (shift != null) scroller.scrollTop += shift;
    },
  });
}
