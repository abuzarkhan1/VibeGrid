// @vitest-environment happy-dom
import { setDiagnostics } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it, vi } from "vitest";
import { createEditorPaletteContext, problemsForState } from "./editorPaletteContext";

function mount(doc: string) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = new EditorView({ state: EditorState.create({ doc }), parent: host });
  return {
    view,
    dispose() {
      view.destroy();
      host.remove();
    },
  };
}

describe("problemsForState", () => {
  it("maps lint diagnostics to their lines and keeps severity and source", () => {
    let state = EditorState.create({ doc: "const a = 1;\nconst b = 2;\n" });
    state = state.update(
      setDiagnostics(state, [
        { from: 6, to: 7, severity: "error", message: "bad a" },
        {
          from: 19,
          to: 20,
          severity: "warning",
          message: "bad b",
          source: "TypeScript",
        },
      ]),
    ).state;

    expect(problemsForState(state)).toEqual([
      {
        from: 6,
        to: 7,
        line: 1,
        severity: "error",
        message: "bad a",
        source: undefined,
      },
      {
        from: 19,
        to: 20,
        line: 2,
        severity: "warning",
        message: "bad b",
        source: "TypeScript",
      },
    ]);
  });

  it("orders by position and honours the cap", () => {
    let state = EditorState.create({ doc: "abcdefghij" });
    state = state.update(
      setDiagnostics(state, [
        { from: 8, to: 9, severity: "error", message: "later" },
        { from: 2, to: 3, severity: "error", message: "earlier" },
        { from: 5, to: 6, severity: "error", message: "middle" },
      ]),
    ).state;

    expect(problemsForState(state, 2).map((problem) => problem.message)).toEqual([
      "earlier",
      "middle",
    ]);
  });
});

describe("createEditorPaletteContext", () => {
  it("counts lines and forwards save", () => {
    const editor = mount("a\nb");
    const save = vi.fn();
    const context = createEditorPaletteContext(editor.view, "notes.md", save);

    context.save();

    expect(save).toHaveBeenCalledOnce();
    expect(context.lineCount()).toBe(2);
    editor.dispose();
  });

  it("clamps a revealed line and column to the document", () => {
    const editor = mount("one\ntwo\nthree");
    const context = createEditorPaletteContext(editor.view, "notes.md", () => {});

    context.revealLine(99, 99);

    expect(editor.view.state.doc.lineAt(editor.view.state.selection.main.head).number).toBe(3);
    expect(editor.view.state.selection.main.head).toBe(
      editor.view.state.doc.line(3).to,
    );

    context.revealLine(0, 0);

    expect(editor.view.state.selection.main.head).toBe(0);
    editor.dispose();
  });

  it("clamps a revealed offset to the document", () => {
    const editor = mount("abcdef");
    const context = createEditorPaletteContext(editor.view, "notes.md", () => {});

    context.revealOffset(2, 99);

    expect(editor.view.state.selection.main.from).toBe(2);
    expect(editor.view.state.selection.main.to).toBe(6);
    editor.dispose();
  });

  it("returns no symbols for a non-TypeScript file", async () => {
    const editor = mount("# notes");
    const context = createEditorPaletteContext(editor.view, "notes.md", () => {});

    await expect(context.symbols()).resolves.toEqual([]);
    editor.dispose();
  });

  it("returns no workspace symbols for a non-TypeScript file", async () => {
    const editor = mount("# notes");
    const context = createEditorPaletteContext(editor.view, "notes.md", () => {});

    await expect(context.workspaceSymbols("note")).resolves.toEqual([]);
    editor.dispose();
  });

  it("publishes diagnostics that arrive after the palette opened", () => {
    const editor = mount("const a = 1;\n");
    const context = createEditorPaletteContext(editor.view, "smoke.ts", () => {});
    const counts: number[] = [];
    const unsubscribe = context.subscribeProblems(() => {
      counts.push(context.problems().length);
    });

    expect(context.problems()).toEqual([]);
    editor.view.dispatch(
      setDiagnostics(editor.view.state, [
        {
          from: 6,
          to: 7,
          severity: "error",
          message: "Cannot assign string to number.",
        },
      ]),
    );

    expect(counts).toEqual([1]);
    expect(context.problems()[0]).toMatchObject({
      line: 1,
      severity: "error",
      message: "Cannot assign string to number.",
    });

    unsubscribe();
    editor.view.dispatch(setDiagnostics(editor.view.state, []));
    expect(counts).toEqual([1]);
    editor.dispose();
  });

  it("keeps a stable snapshot and stays quiet on selection-only updates", () => {
    const editor = mount("const a = 1;\nconst b = 2;\n");
    const context = createEditorPaletteContext(editor.view, "smoke.ts", () => {});
    editor.view.dispatch(
      setDiagnostics(editor.view.state, [
        { from: 6, to: 7, severity: "error", message: "bad a" },
      ]),
    );
    const before = context.problems();
    let notified = 0;
    const unsubscribe = context.subscribeProblems(() => {
      notified += 1;
    });

    editor.view.dispatch({ selection: { anchor: 2 } });

    expect(notified).toBe(0);
    expect(context.problems()).toBe(before);
    unsubscribe();
    editor.dispose();
  });

  it("shares one problems store across contexts on the same view", () => {
    const editor = mount("const a = 1;\n");
    const first = createEditorPaletteContext(editor.view, "smoke.ts", () => {});
    const second = createEditorPaletteContext(editor.view, "smoke.ts", () => {});
    let notified = 0;
    const unsubscribe = second.subscribeProblems(() => {
      notified += 1;
    });

    editor.view.dispatch(
      setDiagnostics(editor.view.state, [
        { from: 6, to: 7, severity: "warning", message: "bad a" },
      ]),
    );

    expect(notified).toBe(1);
    expect(first.problems()).toBe(second.problems());
    unsubscribe();
    editor.dispose();
  });
});
