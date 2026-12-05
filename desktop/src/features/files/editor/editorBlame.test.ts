// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blameLineNumbers, selectionBlocksBlame } from "./editorBlame";

let view: EditorView | null = null;

afterEach(() => {
  view?.destroy();
  view = null;
  vi.restoreAllMocks();
});

function mount(onOpen: (line: number, anchor: DOMRect) => void) {
  const parent = document.createElement("div");
  document.body.append(parent);
  view = new EditorView({
    state: EditorState.create({
      doc: "alpha\nbeta\ngamma\n",
      extensions: [blameLineNumbers({ onOpen })],
    }),
    parent,
  });
  return view.dom;
}

describe("blameLineNumbers", () => {
  it("opens blame with the clicked line and its gutter rect", () => {
    const onOpen = vi.fn();
    const dom = mount(onOpen);
    const gutter = dom.querySelector(".cm-lineNumbers");
    expect(gutter).toBeTruthy();

    // With no layout in happy-dom every coordinate maps to the first line.
    const event = new MouseEvent("mousedown", {
      bubbles: true,
      button: 0,
      clientY: 0,
      cancelable: true,
    });
    gutter!.dispatchEvent(event);

    expect(onOpen).toHaveBeenCalledTimes(1);
    const [line, anchor] = onOpen.mock.calls[0]!;
    expect(line).toBe(1);
    expect(typeof anchor.left).toBe("number");
    expect(typeof anchor.top).toBe("number");
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves non-primary clicks to the editor", () => {
    const onOpen = vi.fn();
    const dom = mount(onOpen);
    dom
      .querySelector(".cm-lineNumbers")!
      .dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 2, clientY: 0 }),
      );
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("does not steal a click that ends a text selection", () => {
    const onOpen = vi.fn();
    const dom = mount(onOpen);
    vi.spyOn(window, "getSelection").mockReturnValue({
      rangeCount: 1,
      isCollapsed: false,
    } as Selection);
    dom
      .querySelector(".cm-lineNumbers")!
      .dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0, clientY: 0 }),
      );
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("selectionBlocksBlame", () => {
  it("ignores a missing or collapsed selection", () => {
    expect(selectionBlocksBlame(null)).toBe(false);
    expect(selectionBlocksBlame({ rangeCount: 0, isCollapsed: true })).toBe(
      false,
    );
    expect(selectionBlocksBlame({ rangeCount: 1, isCollapsed: true })).toBe(
      false,
    );
  });

  it("blocks only a non-empty selection", () => {
    expect(selectionBlocksBlame({ rangeCount: 1, isCollapsed: false })).toBe(
      true,
    );
  });
});
