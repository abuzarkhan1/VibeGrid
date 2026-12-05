// FILE: editorTypeScript.ts
// Purpose: Type-aware completion, hover types, signature help, inlay hints,
//          navigation, rename, quick fixes and compiler diagnostics for
//          JavaScript/TypeScript docs, backed by the shared language service
//          worker. Syntax linting stays in editorLint; the two run side by side.
// Layer: Editor extension composition

import {
  autocompletion,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import {
  linter,
  type Diagnostic as LintDiagnostic,
} from "@codemirror/lint";
import {
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type Transaction,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  hoverTooltip,
  keymap,
  showTooltip,
  type DecorationSet,
  type Tooltip,
  type ViewUpdate,
} from "@codemirror/view";
import { basename } from "../../../platform/tauri/fs";
import type {
  TsCompletionResult,
  TsDiagnostic,
  TsFileEdits,
  TsLocation,
} from "./typescript/tsService";
import {
  sharedTsLanguageClient,
  type TsLanguageClient,
} from "./typescript/tsServiceClient";
import {
  actionItems,
  hintDecorations,
  referenceItems,
  signatureTooltip,
  type TsMenuItem,
} from "./typescript/tsEditorPresentation";

/** Mirrors `MAX_FORMAT_CHARS` in lib/format: past this, skip type checking. */
const MAX_CHECK_CHARS = 512 * 1024;
const MAX_DIAGNOSTICS = 100;
const LINT_DELAY_MS = 500;
const SIGNATURE_DELAY_MS = 120;
const INLAY_DELAY_MS = 300;

const TYPESCRIPT_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

// Non-explicit completion only fires after something a member or identifier
// can follow; otherwise every space would open a completion list.
const TYPING_TRIGGER = /[\w$.]/;
const WORD = /[A-Za-z0-9_$]/;

const COMPLETION_TYPES: Record<string, string> = {
  class: "class",
  const: "constant",
  enum: "enum",
  "enum member": "enum",
  function: "function",
  interface: "interface",
  keyword: "keyword",
  method: "method",
  constructor: "method",
  module: "namespace",
  property: "property",
  getter: "property",
  setter: "property",
  type: "type",
  "type parameter": "type",
  "primitive type": "type",
};

export type TsEditorOptions = {
  /** Called with the target of a go-to-definition or reference pick. */
  onNavigate?: (location: TsLocation) => void;
  /** Called with text edits from rename, quick fixes and organize imports. */
  onApplyEdits?: (edits: readonly TsFileEdits[]) => void;
};

export function isTypeScriptPath(path: string): boolean {
  const name = basename(path).toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot >= 0 && TYPESCRIPT_EXTENSIONS.has(name.slice(dot));
}

export function tsCompletionSource(
  path: string,
  client: TsLanguageClient,
): CompletionSource {
  return async (context) => {
    if (!context.explicit && !isTypingPosition(context.state, context.pos)) {
      return null;
    }
    // Huge docs would ship megabytes per keystroke through postMessage.
    if (context.state.doc.length > MAX_CHECK_CHARS) return null;
    try {
      const result = await client.complete(
        path,
        context.state.doc.toString(),
        context.pos,
      );
      // The doc moved on while the service was thinking; the offsets no
      // longer describe this state.
      if (context.aborted) return null;
      return toCompletionResult(result);
    } catch {
      return null;
    }
  };
}

function isTypingPosition(state: EditorState, pos: number): boolean {
  if (pos === 0) return false;
  return TYPING_TRIGGER.test(state.doc.sliceString(pos - 1, pos));
}

function toCompletionResult(result: TsCompletionResult): CompletionResult | null {
  if (result.options.length === 0) return null;
  return {
    from: result.from,
    options: result.options.map(({ label, kind }) => ({
      label,
      type: COMPLETION_TYPES[kind] ?? "variable",
    })),
  };
}

export async function tsHoverAt(
  state: EditorState,
  pos: number,
  path: string,
  client: TsLanguageClient,
): Promise<Tooltip | null> {
  // Same postMessage-size guard as completions and diagnostics.
  if (state.doc.length > MAX_CHECK_CHARS) return null;
  try {
    const info = await client.hover(path, state.doc.toString(), pos);
    if (!info || info.from >= state.doc.length) return null;
    return {
      pos: info.from,
      end: Math.min(
        state.doc.length,
        Math.max(info.to, info.from + 1),
      ),
      create: () => {
        const dom = document.createElement("div");
        dom.className = "cm-ts-hover";
        dom.textContent = info.text;
        return { dom };
      },
    };
  } catch {
    return null;
  }
}

export async function tsDiagnostics(
  state: EditorState,
  path: string,
  client: TsLanguageClient,
): Promise<LintDiagnostic[]> {
  const text = state.doc.toString();
  if (text.length > MAX_CHECK_CHARS) return [];
  try {
    const diagnostics = await client.diagnostics(path, text);
    return diagnostics
      .flatMap((diagnostic) => toLintDiagnostic(state, diagnostic))
      .slice(0, MAX_DIAGNOSTICS);
  } catch {
    return [];
  }
}

function toLintDiagnostic(
  state: EditorState,
  diagnostic: TsDiagnostic,
): LintDiagnostic[] {
  const length = state.doc.length;
  if (diagnostic.from >= length) return [];
  const from = Math.max(0, diagnostic.from);
  const to = Math.min(length, Math.max(from + 1, diagnostic.to));
  return [
    {
      from,
      to,
      severity: lintSeverity(diagnostic.severity),
      message: diagnostic.message,
      source: "TypeScript",
    },
  ];
}

function lintSeverity(
  severity: TsDiagnostic["severity"],
): LintDiagnostic["severity"] {
  if (severity === "error") return "error";
  if (severity === "warning") return "warning";
  return "info";
}

export async function signatureHelpAt(
  state: EditorState,
  pos: number,
  path: string,
  client: TsLanguageClient,
): Promise<Tooltip | null> {
  if (state.doc.length > MAX_CHECK_CHARS) return null;
  try {
    const help = await client.signature(path, state.doc.toString(), pos);
    return help ? signatureTooltip(help, pos) : null;
  } catch {
    return null;
  }
}

export function isSignatureTrigger(inserted: string): boolean {
  const trimmed = inserted.trimEnd();
  return trimmed.endsWith("(") || trimmed.endsWith(",");
}

export function wordSpan(
  state: EditorState,
  pos: number,
): { from: number; to: number } {
  const text = state.doc.toString();
  let from = Math.min(pos, text.length);
  let to = from;
  while (from > 0 && WORD.test(text[from - 1] ?? "")) from -= 1;
  while (to < text.length && WORD.test(text[to] ?? "")) to += 1;
  return { from, to };
}

export function quickFixRange(state: EditorState): { from: number; to: number } {
  const selection = state.selection.main;
  if (!selection.empty) return { from: selection.from, to: selection.to };
  return wordSpan(state, selection.head);
}

const setSignatureHelp = StateEffect.define<Tooltip | null>();

const signatureField = StateField.define<Tooltip | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setSignatureHelp)) value = effect.value;
    }
    return value;
  },
});

const setMenu = StateEffect.define<{ pos: number; items: TsMenuItem[] } | null>();

const menuField = StateField.define<{ pos: number; items: TsMenuItem[] } | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setMenu)) value = effect.value;
      else if (value && transaction.docChanged) value = null;
    }
    return value;
  },
});

const setRename = StateEffect.define<{
  pos: number;
  from: number;
  to: number;
  value: string;
} | null>();

const renameField = StateField.define<{
  pos: number;
  from: number;
  to: number;
  value: string;
} | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setRename)) value = effect.value;
      else if (value && transaction.docChanged) value = null;
    }
    return value;
  },
});

const setInlayHints = StateEffect.define<DecorationSet>();

const inlayField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setInlayHints)) value = effect.value;
    }
    return value.map(transaction.changes);
  },
  provide: (field) => EditorView.decorations.from(field),
});

function insertedText(transaction: Transaction): string {
  let text = "";
  if (!transaction.isUserEvent("input")) return text;
  transaction.changes.iterChanges((_fromA, _toA, _fromB, _toB, inserted) => {
    text += inserted.toString();
  });
  return text;
}

function signaturePlugin(path: string, client: TsLanguageClient): Extension {
  return ViewPlugin.fromClass(
    class {
      private timer: ReturnType<typeof setTimeout> | undefined;

      constructor(readonly view: EditorView) {}

      update(update: ViewUpdate) {
        if (!update.docChanged && !update.selectionSet) return;
        const active = update.state.field(signatureField) !== null;
        const triggered = update.transactions.some((transaction) =>
          isSignatureTrigger(insertedText(transaction)),
        );
        if (!active && !triggered) return;
        this.schedule();
      }

      private schedule() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.refresh(), SIGNATURE_DELAY_MS);
      }

      private async refresh() {
        this.timer = undefined;
        const state = this.view.state;
        const pos = state.selection.main.head;
        const text = state.doc.toString();
        const help = await signatureHelpAt(state, pos, path, client);
        const current = this.view.state;
        if (current.doc.toString() !== text) return;
        if (current.selection.main.head !== pos) return;
        this.view.dispatch({ effects: setSignatureHelp.of(help) });
      }

      destroy() {
        clearTimeout(this.timer);
      }
    },
  );
}

function inlayPlugin(path: string, client: TsLanguageClient): Extension {
  return ViewPlugin.fromClass(
    class {
      private timer: ReturnType<typeof setTimeout> | undefined;

      constructor(readonly view: EditorView) {
        this.schedule();
      }

      update(update: ViewUpdate) {
        if (!update.docChanged) return;
        this.schedule();
      }

      private schedule() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.refresh(), INLAY_DELAY_MS);
      }

      private async refresh() {
        this.timer = undefined;
        const state = this.view.state;
        const text = state.doc.toString();
        if (text.length > MAX_CHECK_CHARS) {
          if (state.field(inlayField).size > 0) {
            this.view.dispatch({ effects: setInlayHints.of(Decoration.none) });
          }
          return;
        }
        let hints;
        try {
          hints = await client.inlayHints(path, text, 0, text.length);
        } catch {
          return;
        }
        const current = this.view.state;
        if (current.doc.toString() !== text) return;
        this.view.dispatch({
          effects: setInlayHints.of(hintDecorations(hints, current.doc.length)),
        });
      }

      destroy() {
        clearTimeout(this.timer);
      }
    },
  );
}

function renderMenu(items: readonly TsMenuItem[], view: EditorView): HTMLElement {
  const dom = document.createElement("div");
  dom.className = "cm-ts-menu";
  for (const item of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "cm-ts-menu-item";
    button.textContent = item.label;
    if (!item.run) {
      button.disabled = true;
    } else {
      // Keep the editor selection while the pointer is on the menu.
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", (event) => {
        event.preventDefault();
        item.run?.();
        view.dispatch({ effects: setMenu.of(null) });
      });
    }
    dom.append(button);
  }
  return dom;
}

function renderRename(
  value: { pos: number; value: string },
  view: EditorView,
  path: string,
  client: TsLanguageClient,
  options: TsEditorOptions,
): HTMLElement {
  const dom = document.createElement("div");
  dom.className = "cm-ts-rename";
  const label = document.createElement("div");
  label.className = "cm-ts-rename-label";
  label.textContent = "Rename symbol";
  const input = document.createElement("input");
  input.className = "cm-ts-rename-input";
  input.value = value.value;
  input.spellcheck = false;
  input.setAttribute("aria-label", "New name");
  const error = document.createElement("div");
  error.className = "cm-ts-rename-error";
  dom.append(label, input, error);

  const close = () => view.dispatch({ effects: setRename.of(null) });
  const submit = async () => {
    if (!input.value || input.value === value.value) {
      close();
      return;
    }
    input.disabled = true;
    try {
      const text = view.state.doc.toString();
      const edits = await client.rename(path, text, value.pos, input.value);
      if (view.state.doc.toString() !== text) {
        throw new Error("The document changed while renaming. Try again.");
      }
      options.onApplyEdits?.(edits);
      close();
    } catch (failure) {
      error.textContent =
        failure instanceof Error ? failure.message : String(failure);
      input.disabled = false;
      input.focus();
    }
  };

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void submit();
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  });
  requestAnimationFrame(() => {
    input.focus();
    input.select();
  });
  return dom;
}

function renderMenuTooltips(): Extension {
  return showTooltip.compute([menuField], (state) => {
    const value = state.field(menuField);
    if (!value) return null;
    return {
      pos: Math.min(value.pos, state.doc.length),
      create: (view) => ({ dom: renderMenu(value.items, view) }),
    };
  });
}

function editorKeymap(
  path: string,
  client: TsLanguageClient,
  options: TsEditorOptions,
): Extension {
  const navigateTo = (
    view: EditorView,
    locations: readonly TsLocation[],
    emptyLabel: string,
  ) => {
    if (locations.length === 1) {
      options.onNavigate?.(locations[0]!);
      return;
    }
    view.dispatch({
      effects: setMenu.of({
        pos: view.state.selection.main.head,
        items: referenceItems(
          locations,
          (location) => options.onNavigate?.(location),
          emptyLabel,
        ),
      }),
    });
  };

  const goTo = async (
    view: EditorView,
    kind: "definition" | "typeDefinition",
  ) => {
    if (!options.onNavigate) return;
    const state = view.state;
    const pos = state.selection.main.head;
    const text = state.doc.toString();
    if (text.length > MAX_CHECK_CHARS) return;
    let locations: readonly TsLocation[];
    try {
      locations =
        kind === "definition"
          ? await client.definition(path, text, pos)
          : await client.typeDefinition(path, text, pos);
    } catch {
      return;
    }
    if (view.state.doc.toString() !== text) return;
    navigateTo(
      view,
      locations,
      kind === "definition"
        ? "No definition found."
        : "No type definition found.",
    );
  };

  const findReferences = async (view: EditorView) => {
    if (!options.onNavigate) return;
    const state = view.state;
    const pos = state.selection.main.head;
    const text = state.doc.toString();
    if (text.length > MAX_CHECK_CHARS) return;
    let locations: readonly TsLocation[];
    try {
      locations = await client.references(path, text, pos);
    } catch {
      return;
    }
    if (view.state.doc.toString() !== text) return;
    view.dispatch({
      effects: setMenu.of({
        pos,
        items: referenceItems(
          locations,
          (location) => options.onNavigate?.(location),
          "No references found.",
        ),
      }),
    });
  };

  const showQuickFixes = async (view: EditorView) => {
    if (!options.onApplyEdits) return;
    const state = view.state;
    const { from, to } = quickFixRange(state);
    const text = state.doc.toString();
    if (text.length > MAX_CHECK_CHARS) return;
    let actions;
    try {
      actions = await client.codeActions(path, text, from, to);
    } catch {
      return;
    }
    if (view.state.doc.toString() !== text) return;
    view.dispatch({
      effects: setMenu.of({
        pos: from,
        items: actionItems(actions, (edits) => options.onApplyEdits?.(edits)),
      }),
    });
  };

  const organizeImports = async (view: EditorView) => {
    if (!options.onApplyEdits) return;
    const state = view.state;
    const text = state.doc.toString();
    if (text.length > MAX_CHECK_CHARS) return;
    let edits: readonly TsFileEdits[];
    try {
      edits = await client.organizeImports(path, text);
    } catch {
      return;
    }
    if (view.state.doc.toString() !== text) return;
    options.onApplyEdits(edits);
  };

  return keymap.of([
    {
      key: "F12",
      run: (view) => {
        void goTo(view, "definition");
        return true;
      },
    },
    {
      key: "Mod-F12",
      run: (view) => {
        void goTo(view, "typeDefinition");
        return true;
      },
    },
    {
      key: "Shift-F12",
      run: (view) => {
        void findReferences(view);
        return true;
      },
    },
    {
      key: "F2",
      run: (view) => {
        const state = view.state;
        const pos = state.selection.main.head;
        const { from, to } = wordSpan(state, pos);
        if (from === to) return false;
        view.dispatch({
          effects: setRename.of({
            pos,
            from,
            to,
            value: state.doc.sliceString(from, to),
          }),
        });
        return true;
      },
    },
    {
      key: "Mod-.",
      run: (view) => {
        void showQuickFixes(view);
        return true;
      },
    },
    {
      key: "Shift-Alt-o",
      run: (view) => {
        void organizeImports(view);
        return true;
      },
    },
    {
      key: "Escape",
      run: (view) => {
        const state = view.state;
        if (
          state.field(signatureField) === null &&
          state.field(menuField) === null &&
          state.field(renameField) === null
        ) {
          return false;
        }
        view.dispatch({
          effects: [
            setSignatureHelp.of(null),
            setMenu.of(null),
            setRename.of(null),
          ],
        });
        return true;
      },
    },
  ]);
}

const EDITOR_THEME = EditorView.baseTheme({
  ".cm-ts-hover": {
    padding: "5px 8px",
    fontFamily: "var(--font-mono)",
    fontSize: "12px",
    lineHeight: "1.5",
    maxWidth: "460px",
    whiteSpace: "pre-wrap",
  },
  ".cm-ts-signature": {
    padding: "6px 9px",
    fontFamily: "var(--font-mono)",
    fontSize: "12px",
    lineHeight: "1.5",
    maxWidth: "520px",
  },
  ".cm-ts-signature-item + .cm-ts-signature-item": {
    marginTop: "6px",
    opacity: "0.7",
  },
  ".cm-ts-signature-active": {
    color: "var(--color-usage-accent)",
    fontWeight: "600",
  },
  ".cm-ts-signature-doc": {
    marginTop: "4px",
    color: "color-mix(in srgb, var(--color-content) 60%, transparent)",
    whiteSpace: "pre-wrap",
  },
  ".cm-ts-inlay": {
    fontSize: "0.92em",
    fontStyle: "normal",
    color: "color-mix(in srgb, var(--color-content) 70%, transparent)",
    userSelect: "none",
  },
  ".cm-ts-menu": {
    display: "flex",
    flexDirection: "column",
    minWidth: "220px",
    maxHeight: "320px",
    overflowY: "auto",
    padding: "4px",
  },
  ".cm-ts-menu-item": {
    padding: "4px 8px",
    textAlign: "left",
    fontFamily: "var(--font-mono)",
    fontSize: "12px",
    color: "inherit",
    background: "none",
    border: "none",
    borderRadius: "4px",
    cursor: "pointer",
  },
  ".cm-ts-menu-item:hover:not(:disabled)": {
    background: "var(--color-selection-subtle)",
  },
  ".cm-ts-menu-item:disabled": {
    opacity: "0.5",
    cursor: "default",
  },
  ".cm-ts-rename": {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    padding: "6px 8px",
    fontSize: "12px",
  },
  ".cm-ts-rename-input": {
    padding: "3px 6px",
    fontFamily: "var(--font-mono)",
    fontSize: "12px",
    color: "inherit",
    background: "var(--color-surface)",
    border: "1px solid var(--color-stroke)",
    borderRadius: "4px",
    outline: "none",
  },
  ".cm-ts-rename-error": {
    maxWidth: "320px",
    color: "var(--color-danger-fg)",
  },
});

export function editorTypeScript(
  path: string,
  client: TsLanguageClient = sharedTsLanguageClient(),
  options: TsEditorOptions = {},
): Extension {
  if (!isTypeScriptPath(path)) return [];
  return [
    signatureField,
    menuField,
    renameField,
    signaturePlugin(path, client),
    inlayField,
    inlayPlugin(path, client),
    showTooltip.compute([signatureField], (state) =>
      state.field(signatureField),
    ),
    renderMenuTooltips(),
    showTooltip.compute([renameField], (state) => {
      const value = state.field(renameField);
      if (!value) return null;
      return {
        pos: Math.min(value.from, state.doc.length),
        above: true,
        create: (view) => ({
          dom: renderRename(value, view, path, client, options),
        }),
      };
    }),
    editorKeymap(path, client, options),
    autocompletion({
      activateOnTyping: true,
      selectOnOpen: true,
      defaultKeymap: true,
      override: [tsCompletionSource(path, client)],
    }),
    hoverTooltip((view, pos) => tsHoverAt(view.state, pos, path, client), {
      hoverTime: 300,
    }),
    linter((view) => tsDiagnostics(view.state, path, client), {
      delay: LINT_DELAY_MS,
    }),
    EDITOR_THEME,
  ];
}
