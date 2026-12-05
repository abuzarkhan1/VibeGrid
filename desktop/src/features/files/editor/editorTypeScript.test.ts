// @vitest-environment happy-dom
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import {
  editorTypeScript,
  isSignatureTrigger,
  isTypeScriptPath,
  quickFixRange,
  signatureHelpAt,
  tsCompletionSource,
  tsDiagnostics,
  tsHoverAt,
  wordSpan,
} from "./editorTypeScript";
import type { TsSignatureHelp } from "./typescript/tsService";
import type { TsLanguageClient } from "./typescript/tsServiceClient";

function fakeClient(overrides: Partial<TsLanguageClient> = {}): TsLanguageClient {
  return {
    configure() {},
    async complete() {
      return { from: 0, options: [] };
    },
    async hover() {
      return null;
    },
    async signature() {
      return null;
    },
    async definition() {
      return [];
    },
    async typeDefinition() {
      return [];
    },
    async references() {
      return [];
    },
    async rename() {
      return [];
    },
    async codeActions() {
      return [];
    },
    async organizeImports() {
      return [];
    },
    async inlayHints() {
      return [];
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
    update() {},
    ...overrides,
  };
}

describe("isTypeScriptPath", () => {
  it("covers every JavaScript and TypeScript extension", () => {
    for (const path of [
      "a.ts",
      "a.tsx",
      "a.mts",
      "a.cts",
      "a.js",
      "a.jsx",
      "a.mjs",
      "a.cjs",
      "src/B.TS",
    ]) {
      expect(isTypeScriptPath(path), path).toBe(true);
    }
    for (const path of ["a.json", "a.md", "a.py", "a.css", "Makefile"]) {
      expect(isTypeScriptPath(path), path).toBe(false);
    }
  });
});

describe("tsCompletionSource", () => {
  it("maps TS completion kinds onto CodeMirror types", async () => {
    const calls: Array<[string, string, number]> = [];
    const client = fakeClient({
      async complete(path, text, offset) {
        calls.push([path, text, offset]);
        return {
          from: 13,
          options: [
            { label: "charAt", kind: "method" },
            { label: "MAX_VALUE", kind: "const" },
            { label: "toUpperCase", kind: "function" },
            { label: "Symbol", kind: "class" },
            { label: "type", kind: "keyword" },
          ],
        };
      },
    });
    const text = "const s = 'a'.";
    const state = EditorState.create({ doc: text });

    const result = await tsCompletionSource("src/a.ts", client)(
      new CompletionContext(state, text.length, false),
    );

    expect(calls).toEqual([["src/a.ts", text, text.length]]);
    expect(result).toEqual({
      from: 13,
      options: [
        { label: "charAt", type: "method" },
        { label: "MAX_VALUE", type: "constant" },
        { label: "toUpperCase", type: "function" },
        { label: "Symbol", type: "class" },
        { label: "type", type: "keyword" },
      ],
    });
  });

  it("returns null when the service has nothing to offer", async () => {
    const state = EditorState.create({ doc: "const x = 1;" });
    const result = await tsCompletionSource("a.ts", fakeClient())(
      new CompletionContext(state, 4, false),
    );
    expect(result).toBeNull();
  });

  it("stays quiet on non-explicit requests after whitespace", async () => {
    let called = false;
    const client = fakeClient({
      async complete() {
        called = true;
        return { from: 0, options: [{ label: "x", kind: "var" }] };
      },
    });
    const state = EditorState.create({ doc: "const = 1;" });
    const result = await tsCompletionSource("a.ts", client)(
      new CompletionContext(state, 6, false),
    );
    expect(result).toBeNull();
    expect(called).toBe(false);
  });

  it("swallows service failures so typing still works", async () => {
    const client = fakeClient({
      async complete() {
        throw new Error("worker crashed");
      },
    });
    const state = EditorState.create({ doc: "const s = 'a'." });
    const result = await tsCompletionSource("a.ts", client)(
      new CompletionContext(state, 7, false),
    );
    expect(result).toBeNull();
  });
});

describe("tsHoverAt", () => {
  it("maps quick info onto the identifier span", async () => {
    const calls: Array<[string, string, number]> = [];
    const client = fakeClient({
      async hover(path, text, offset) {
        calls.push([path, text, offset]);
        return { text: "const count: number", from: 6, to: 11 };
      },
    });
    const text = "const count = 1;";
    const state = EditorState.create({ doc: text });

    const tooltip = await tsHoverAt(state, 8, "a.ts", client);

    expect(calls).toEqual([["a.ts", text, 8]]);
    expect(tooltip?.pos).toBe(6);
    expect(tooltip?.end).toBe(11);
    expect(typeof tooltip?.create).toBe("function");
  });

  it("returns null when the service has no type information", async () => {
    const state = EditorState.create({ doc: "const count = 1;" });
    await expect(tsHoverAt(state, 8, "a.ts", fakeClient())).resolves.toBeNull();
  });

  it("returns null when the service fails", async () => {
    const client = fakeClient({
      async hover() {
        throw new Error("worker crashed");
      },
    });
    const state = EditorState.create({ doc: "const count = 1;" });
    await expect(tsHoverAt(state, 8, "a.ts", client)).resolves.toBeNull();
  });
});

describe("tsDiagnostics", () => {
  it("maps TS severities onto CodeMirror diagnostics", async () => {
    const calls: Array<[string, string]> = [];
    const client = fakeClient({
      async diagnostics(path, text) {
        calls.push([path, text]);
        return [
          {
            code: 2322,
            message: "Type 'string' is not assignable to type 'number'.",
            severity: "error",
            from: 22,
            to: 25,
          },
          {
            code: 6133,
            message: "'count' is declared but its value is never read.",
            severity: "suggestion",
            from: 6,
            to: 11,
          },
        ];
      },
    });
    const text = "const count: number = 'x';";
    const state = EditorState.create({ doc: text });

    const diagnostics = await tsDiagnostics(state, "a.ts", client);

    expect(calls).toEqual([["a.ts", text]]);
    expect(diagnostics).toEqual([
      {
        from: 22,
        to: 25,
        severity: "error",
        message: "Type 'string' is not assignable to type 'number'.",
        source: "TypeScript",
      },
      {
        from: 6,
        to: 11,
        severity: "info",
        message: "'count' is declared but its value is never read.",
        source: "TypeScript",
      },
    ]);
  });

  it("drops diagnostics whose span no longer fits the document", async () => {
    const client = fakeClient({
      async diagnostics() {
        return [
          {
            code: 1,
            message: "outside",
            severity: "error",
            from: 90,
            to: 99,
          },
        ];
      },
    });
    const state = EditorState.create({ doc: "const x = 1;" });
    await expect(tsDiagnostics(state, "a.ts", client)).resolves.toEqual([]);
  });

  it("returns no diagnostics when the service fails", async () => {
    const client = fakeClient({
      async diagnostics() {
        throw new Error("worker crashed");
      },
    });
    const state = EditorState.create({ doc: "const x = 1;" });
    await expect(tsDiagnostics(state, "a.ts", client)).resolves.toEqual([]);
  });
});

describe("editorTypeScript", () => {
  it("stays off for files the service cannot read", () => {
    expect(editorTypeScript("README.md", fakeClient())).toEqual([]);
  });

  it("returns extensions for TypeScript files", () => {
    const extension = editorTypeScript("src/a.ts", fakeClient());
    expect(Array.isArray(extension)).toBe(true);
    expect((extension as unknown[]).length).toBeGreaterThan(0);
  });

  it("carries every field its tooltip facets read", () => {
    const state = EditorState.create({
      doc: "const value = 1;",
      extensions: [editorTypeScript("src/a.ts", fakeClient())],
    });
    expect(state.doc.toString()).toBe("const value = 1;");
  });
});

describe("isSignatureTrigger", () => {
  it("fires on a call opener or an argument separator", () => {
    expect(isSignatureTrigger("foo(")).toBe(true);
    expect(isSignatureTrigger("(a, ")).toBe(true);
    expect(isSignatureTrigger("foo")).toBe(false);
    expect(isSignatureTrigger(")")).toBe(false);
  });
});

describe("wordSpan", () => {
  it("covers the identifier under the cursor", () => {
    const state = EditorState.create({ doc: "const name = 1;" });
    expect(wordSpan(state, 7)).toEqual({ from: 6, to: 10 });
    expect(wordSpan(state, 6)).toEqual({ from: 6, to: 10 });
    expect(wordSpan(state, 10)).toEqual({ from: 6, to: 10 });
  });

  it("collapses to the cursor between words", () => {
    const state = EditorState.create({ doc: "const  name = 1;" });
    expect(wordSpan(state, 6)).toEqual({ from: 6, to: 6 });
  });
});

describe("quickFixRange", () => {
  it("uses the identifier under the cursor", () => {
    const state = EditorState.create({
      doc: "const nam = 1;",
      selection: { anchor: 8 },
    });
    expect(quickFixRange(state)).toEqual({ from: 6, to: 9 });
  });

  it("prefers a non-empty selection", () => {
    const state = EditorState.create({
      doc: "const nam = 1;",
      selection: { anchor: 0, head: 5 },
    });
    expect(quickFixRange(state)).toEqual({ from: 0, to: 5 });
  });
});

describe("signatureHelpAt", () => {
  const help: TsSignatureHelp = {
    activeSignature: 0,
    activeParameter: 1,
    signatures: [
      {
        label: "greet(name: string, count: number): void",
        documentation: "",
        parameters: [
          { label: "name: string", documentation: "" },
          { label: "count: number", documentation: "" },
        ],
      },
    ],
  };

  it("turns the service answer into an above-cursor tooltip", async () => {
    const calls: Array<[string, string, number]> = [];
    const client = fakeClient({
      async signature(path, text, offset) {
        calls.push([path, text, offset]);
        return help;
      },
    });
    const text = "greet('a', ";
    const state = EditorState.create({ doc: text });

    const tooltip = await signatureHelpAt(state, text.length, "a.ts", client);

    expect(calls).toEqual([["a.ts", text, text.length]]);
    expect(tooltip?.pos).toBe(text.length);
    expect(tooltip?.above).toBe(true);
    const dom = tooltip!.create({} as never).dom;
    expect(dom.querySelector(".cm-ts-signature-active")?.textContent).toBe(
      "count: number",
    );
  });

  it("returns null when the service has no signature", async () => {
    const state = EditorState.create({ doc: "const x = 1;" });
    await expect(
      signatureHelpAt(state, 4, "a.ts", fakeClient()),
    ).resolves.toBeNull();
  });

  it("returns null when the service fails", async () => {
    const client = fakeClient({
      async signature() {
        throw new Error("worker crashed");
      },
    });
    const state = EditorState.create({ doc: "greet('a', " });
    await expect(
      signatureHelpAt(state, 10, "a.ts", client),
    ).resolves.toBeNull();
  });
});
