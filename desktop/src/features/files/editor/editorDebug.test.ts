// @vitest-environment happy-dom
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  editorDebug,
  updateEditorBreakpoints,
  updateEditorPausedLine,
} from "./editorDebug";

let view: EditorView | null = null;

afterEach(() => {
  view?.destroy();
  view = null;
});

function mount(onToggle: (line: number) => void = () => {}) {
  const parent = document.createElement("div");
  document.body.append(parent);
  view = new EditorView({
    state: EditorState.create({
      doc: "alpha\nbeta\ngamma\n",
      extensions: [editorDebug({ onToggleBreakpoint: onToggle })],
    }),
    parent,
  });
  return view.dom;
}

describe("editorDebug", () => {
  it("renders a breakpoint dot for each configured line", () => {
    const dom = mount();
    expect(dom.querySelectorAll(".cm-breakpointDot")).toHaveLength(0);

    updateEditorBreakpoints(view!, [1, 3]);
    const dots = dom.querySelectorAll(".cm-breakpointGutter .cm-breakpointDot");
    expect(dots).toHaveLength(2);
  });

  it("replaces the dot set without duplicating markers", () => {
    const dom = mount();
    updateEditorBreakpoints(view!, [2]);
    expect(dom.querySelectorAll(".cm-breakpointDot")).toHaveLength(1);
    updateEditorBreakpoints(view!, [2, 3]);
    expect(dom.querySelectorAll(".cm-breakpointDot")).toHaveLength(2);
    updateEditorBreakpoints(view!, []);
    expect(dom.querySelectorAll(".cm-breakpointDot")).toHaveLength(0);
  });

  it("highlights the paused line and clears it again", () => {
    const dom = mount();
    updateEditorPausedLine(view!, 2);
    const paused = [...dom.querySelectorAll(".cm-debugPausedLine")];
    expect(paused).toHaveLength(1);
    expect(paused[0]?.textContent).toBe("beta");

    updateEditorPausedLine(view!, null);
    expect(dom.querySelectorAll(".cm-debugPausedLine")).toHaveLength(0);
  });

  it("ignores redundant updates so store polls stay cheap", () => {
    const dom = mount();
    updateEditorBreakpoints(view!, [2]);
    updateEditorBreakpoints(view!, [2]);
    expect(dom.querySelectorAll(".cm-breakpointDot")).toHaveLength(1);
    updateEditorPausedLine(view!, 2);
    updateEditorPausedLine(view!, 2);
    expect(dom.querySelectorAll(".cm-debugPausedLine")).toHaveLength(1);
  });

  it("routes gutter clicks through the provided callback", () => {
    const onToggle = vi.fn();
    const dom = mount(onToggle);
    const gutterElement = dom.querySelector(".cm-breakpointGutter");
    expect(gutterElement).toBeTruthy();
    // With no layout in happy-dom every coordinate maps to the first line,
    // so a click lands on line 1.
    gutterElement!.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, button: 0, clientY: 0 }),
    );
    expect(onToggle).toHaveBeenCalledWith(1);
  });
});
