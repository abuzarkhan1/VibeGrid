import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { diagnosticCount, linter, type Diagnostic } from "@codemirror/lint";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { basename } from "../../../platform/tauri/fs";
import { MAX_FORMAT_CHARS } from "../../../shared/lib/format";

// EXTERNAL(Lezer): `@lezer/rust` lacks `let`-`else` and statement attribute support, producing
// cascading parse errors across the rest of the file.

const MAX_LINT_CHARS = MAX_FORMAT_CHARS;

const MAX_DIAGNOSTICS = 50;

const LINT_DELAY_MS = 700;

const MAX_TOKEN_CHARS = 24;

const PARSE_BUDGET_MS = 150;

const LINTABLE_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".json",
  ".css",
  ".html",
  ".htm",
  ".py",
]);

export function editorLint(
  path: string,
  onErrorCount?: (count: number) => void,
): Extension {
  if (!isLintable(path)) return [];
  return [
    linter((view) => syntaxDiagnostics(view.state), {
      delay: LINT_DELAY_MS,
      // EXTERNAL(CodeMirror): CodeMirror's `linter` only re-runs on document changes by
      // default, missing async language compartment loads and chunked Lezer parse completion
      // unless `needsRefresh` checks `syntaxTree` changes.
      needsRefresh: (update) =>
        syntaxTree(update.state) !== syntaxTree(update.startState),
    }),
    onErrorCount ? errorCountReporter(onErrorCount) : [],
    lintTheme,
  ];
}

function errorCountReporter(onErrorCount: (count: number) => void): Extension {
  let reported = 0;
  return EditorView.updateListener.of((update) => {
    const count = diagnosticCount(update.state);
    if (count === reported) return;
    reported = count;
    onErrorCount(count);
  });
}

export function isLintable(path: string): boolean {
  const name = basename(path).toLowerCase();
  const extension = name.includes(".") ? name.slice(name.lastIndexOf(".")) : "";
  return LINTABLE_EXTENSIONS.has(extension);
}

export function syntaxDiagnostics(state: EditorState): Diagnostic[] {
  if (state.doc.length > MAX_LINT_CHARS) return [];

  // EXTERNAL(Lezer): Lezer's viewport-only parsing leaves a dummy error node at the ~3 KB
  // frontier, so `ensureSyntaxTree` must finish the tree before linting.
  const tree =
    ensureSyntaxTree(state, state.doc.length, PARSE_BUDGET_MS) ??
    syntaxTree(state);
  if (tree.length === 0) return [];

  const incomplete = tree.length < state.doc.length;
  const diagnostics: Diagnostic[] = [];
  tree.iterate({
    enter: (node) => {
      if (!node.type.isError) return true;
      if (incomplete && node.from >= tree.length) return false;
      if (isGrammarGap(state, node.node.parent, node.from)) return false;
      if (diagnostics.length < MAX_DIAGNOSTICS) {
        diagnostics.push(errorDiagnostic(state, node.from, node.to));
      }
      return false;
    },
  });
  return diagnostics;
}

const TYPE_PREDICATE = /:\s*(?:asserts\s+)?(?:this|[\w$]+)\s+is\b/;

// EXTERNAL(Lezer): `@lezer/javascript`'s `catch` clause grammar does not allow type
// annotations, causing false parse errors on typed `catch` parameters.
const TYPED_CATCH = /^catch\s*\(\s*[\w$]+\s*:/;

const JSX_BLOCK_COMMENT = /^\{\s*\/\*/;

// EXTERNAL(Lezer): `@lezer/css` does not recognize Tailwind v4 at-rules (`@source`, `@plugin`,
// `@theme`, etc.) and marks them as parse errors.
const TAILWIND_AT =
  /^@(?:source|plugin|theme|utility|custom-variant|reference|config)\b/;

// EXTERNAL(Lezer): `@lezer/javascript` misparses `typeof import("...")` type queries as dynamic
// `import(` calls.
const TYPEOF_IMPORT = /<typeof\s+import\s*\(/;

function isGrammarGap(
  state: EditorState,
  parent: { name: string; from: number; to: number; parent: unknown } | null,
  from: number,
): boolean {
  const line = state.doc.lineAt(from).text;
  // EXTERNAL(Lezer): `@lezer/javascript` fails to parse tuple return type predicates (`x is [K,
  // V]`), breaking the `is` token out of `TypeAnnotation`.
  if (TYPE_PREDICATE.test(line) || TYPEOF_IMPORT.test(line)) return true;

  for (; parent; parent = parent.parent as typeof parent) {
    const text = state.doc.sliceString(parent.from, parent.to);
    if (parent.name === "CatchClause" && TYPED_CATCH.test(text)) return true;
    if (parent.name === "JSXEscape" && JSX_BLOCK_COMMENT.test(text)) return true;
    if (parent.name === "AtRule" && TAILWIND_AT.test(text)) return true;
  }
  return false;
}

function errorDiagnostic(
  state: EditorState,
  from: number,
  to: number,
): Diagnostic {
  const message = errorMessage(state, from, to);
  let [start, end] = [from, to];

  if (start === end) {
    const line = state.doc.lineAt(start);
    if (end < line.to) end += 1;
    else if (start > line.from) start -= 1;
  }

  return { from: start, to: end, severity: "error", message };
}

function errorMessage(state: EditorState, from: number, to: number): string {
  const skipped = to > from ? state.doc.sliceString(from, to).trim() : "";
  if (skipped) return `Unexpected ${quote(skipped)}`;

  const token = tokenAt(state, from);
  if (token) return `Unexpected ${quote(token)}`;

  return from >= state.doc.length
    ? "Unexpected end of file"
    : "Unexpected end of line";
}

function tokenAt(state: EditorState, pos: number): string | null {
  if (pos >= state.doc.length) return null;
  const line = state.doc.lineAt(pos);
  if (pos >= line.to) return null;

  const rest = state.doc.sliceString(
    pos,
    Math.min(line.to, pos + MAX_TOKEN_CHARS + 1),
  );
  return rest.trimStart().match(/^(\w+|[^\s\w])/)?.[1] ?? null;
}

function quote(text: string): string {
  const flat = text.replace(/\s+/g, " ");
  const clipped =
    flat.length > MAX_TOKEN_CHARS ? `${flat.slice(0, MAX_TOKEN_CHARS)}…` : flat;
  return `"${clipped}"`;
}

const lintTheme = EditorView.theme({
  ".cm-lintRange-error": {
    // EXTERNAL(CodeMirror): `@codemirror/lint`'s base theme draws squiggles using a data-URI
    // SVG `backgroundImage`, which must be cleared with `backgroundImage: "none"` when using
    // CSS `textDecoration` underlines.
    backgroundImage: "none",
    textDecoration: "underline wavy #f87171",
    textDecorationSkipInk: "none",
    textUnderlineOffset: "3px",
  },
  ".cm-lintPoint:after": {
    borderBottomColor: "#f87171",
  },
  ".cm-tooltip-lint .cm-diagnostic": {
    fontFamily: "var(--font-mono)",
    fontSize: "12px",
    padding: "4px 8px",
    marginLeft: "0",
  },
  ".cm-tooltip-lint .cm-diagnostic-error": {
    borderLeft: "2px solid #f87171",
  },
});
