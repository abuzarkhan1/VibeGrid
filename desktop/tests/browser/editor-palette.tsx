import { linter } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createEditorPaletteContext } from "../../src/features/files/editor/editorPaletteContext";
import { registerActiveEditor } from "../../src/features/files/model/editorPalette";
import { FilePicker } from "../../src/features/files/ui/FilePicker";
import "../../src/styles/index.css";

const SOURCE = `export class Widget {
  render() {
    return "hi";
  }
}

export function boot(widget: Widget) {
  return widget.render();
}
`;

const BAD = SOURCE.indexOf('"hi"');

function Fixture() {
  const host = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [initial, setInitial] = useState("");
  const [saves, setSaves] = useState(0);
  const [opened, setOpened] = useState("");

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: SOURCE,
        extensions: [
          linter(() => [
            {
              from: BAD,
              to: BAD + 4,
              severity: "error",
              message: "Cannot assign string to number.",
            },
          ]),
        ],
      }),
    });
    const release = registerActiveEditor(
      createEditorPaletteContext(view, "smoke.ts", () => {
        setSaves((count) => count + 1);
      }),
    );
    (window as unknown as { __smokeEditor: EditorView }).__smokeEditor = view;
    return () => {
      release();
      view.destroy();
    };
  }, []);

  const openMode = (query: string) => {
    setInitial(query);
    setOpen(true);
  };

  return (
    <div>
      <div ref={host} />
      <output data-saves>{saves}</output>
      <output data-opened>{opened}</output>
      <button type="button" onClick={() => openMode(">")}>
        Open commands
      </button>
      <button type="button" onClick={() => openMode(":")}>
        Open line
      </button>
      <button type="button" onClick={() => openMode("@")}>
        Open symbols
      </button>
      <button type="button" onClick={() => openMode("!")}>
        Open problems
      </button>
      <FilePicker
        open={open}
        cwd="/"
        initialQuery={initial}
        onOpenFile={(path) => setOpened(path)}
        onRunAction={(id) => setOpened(id)}
        onClose={() => setOpen(false)}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
