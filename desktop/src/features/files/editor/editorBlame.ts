import { lineNumbers } from "@codemirror/view";

/** A non-empty selection means the click was a drag's endpoint, not a request. */
export function selectionBlocksBlame(
  selection: Pick<Selection, "rangeCount" | "isCollapsed"> | null,
): boolean {
  return selection !== null && selection.rangeCount > 0 && !selection.isCollapsed;
}

/**
 * Line numbers double as the blame opener: a primary click on a line number
 * asks for that line's attribution, anchored to the number that was clicked.
 */
export function blameLineNumbers(options: {
  onOpen: (line: number, anchor: DOMRect) => void;
}) {
  return lineNumbers({
    domEventHandlers: {
      mousedown(view, block, event) {
        if (!(event instanceof MouseEvent) || event.button !== 0) return false;
        if (selectionBlocksBlame(window.getSelection())) return false;
        const target = event.target;
        const rect =
          target instanceof Element
            ? target.getBoundingClientRect()
            : view.dom.getBoundingClientRect();
        options.onOpen(view.state.doc.lineAt(block.from).number, rect);
        event.preventDefault();
        return true;
      },
    },
  });
}
