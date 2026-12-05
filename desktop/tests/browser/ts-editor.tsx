import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { minimalSetup } from "codemirror";
import { useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  editorTypeScript,
  type TsEditorOptions,
} from "../../src/features/files/editor/editorTypeScript";
import type {
  TsFileEdits,
  TsLocation,
  TsSignatureHelp,
} from "../../src/features/files/editor/typescript/tsService";
import type { TsLanguageClient } from "../../src/features/files/editor/typescript/tsServiceClient";
import {
  applyEditorEdits,
  registerEditorEdits,
} from "../../src/features/files/model/editorEdits";
import "../../src/styles/index.css";

const SOURCE = "const value = 1;\nfunction greet(name: string, count: number) {}\n";

const SIGNATURE: TsSignatureHelp = {
  activeSignature: 0,
  activeParameter: 1,
  signatures: [
    {
      label: "greet(name: string, count: number): void",
      documentation: "Says hello.",
      parameters: [
        { label: "name: string", documentation: "" },
        { label: "count: number", documentation: "" },
      ],
    },
  ],
};

type Events = {
  navigate: TsLocation[];
  applied: TsFileEdits[][];
};
const events: Events = { navigate: [], applied: [] };

const client: TsLanguageClient = {
  configure() {},
  update() {},
  async complete() {
    return { from: 0, options: [] };
  },
  async hover() {
    return null;
  },
  async signature() {
    return SIGNATURE;
  },
  async definition() {
    return [
      {
        path: "/repo/src/other.ts",
        from: 3,
        to: 9,
        line: 4,
        column: 5,
      },
    ];
  },
  async typeDefinition() {
    return [];
  },
  async references() {
    return [
      { path: "/repo/src/a.ts", from: 6, to: 11, line: 1, column: 7 },
      { path: "/repo/src/other.ts", from: 3, to: 9, line: 4, column: 5 },
    ];
  },
  async rename() {
    return [
      { path: "smoke.ts", edits: [{ from: 6, to: 11, text: "amount" }] },
    ];
  },
  async codeActions() {
    return [
      {
        title: "Rename to 'total'",
        kind: "quickfix",
        edits: [
          { path: "smoke.ts", edits: [{ from: 6, to: 11, text: "total" }] },
        ],
      },
    ];
  },
  async organizeImports() {
    return [
      { path: "smoke.ts", edits: [{ from: 0, to: 0, text: "// organized\n" }] },
    ];
  },
  async inlayHints() {
    return [
      {
        offset: 11,
        text: ": number",
        kind: "type",
        whitespaceBefore: true,
        whitespaceAfter: false,
      },
    ];
  },
  async workspaceSymbols() {
    return [];
  },
  async diagnostics() {
    return [];
  },
  async symbols() {
    return [];
  },
  forget() {},
  dispose() {},
};

function Fixture() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const options: TsEditorOptions = {
      onNavigate: (location) => {
        events.navigate.push(location);
      },
      onApplyEdits: (edits) => {
        events.applied.push([...edits]);
        for (const file of edits) applyEditorEdits(file.path, file.edits);
      },
    };
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: SOURCE,
        extensions: [minimalSetup, editorTypeScript("smoke.ts", client, options)],
      }),
    });
    const release = registerEditorEdits("smoke.ts", (edits) => {
      const changes = [...edits]
        .sort((a, b) => b.from - a.from)
        .map(({ from, to, text }) => ({ from, to, insert: text }));
      view.dispatch({ changes });
    });
    const exposed = window as unknown as {
      __tsEditor: EditorView;
      __tsEvents: Events;
    };
    exposed.__tsEditor = view;
    exposed.__tsEvents = events;
    return () => {
      release();
      view.destroy();
    };
  }, []);

  return <div ref={host} style={{ color: "#ddd" }} />;
}

createRoot(document.getElementById("root")!).render(<Fixture />);
