// FILE: tsService.ts
// Purpose: A single-workspace TypeScript language service for the editor:
//          completion, hover, signature help, navigation, references, rename,
//          quick fixes, organize imports, inlay hints and semantic diagnostics.
//          Lib files are supplied by the caller so the same service runs in a
//          worker and in tests.
// Layer: Editor language intelligence (no React, no DOM)

import ts from "typescript";

export type TsCompletionOption = {
  label: string;
  kind: string;
};

export type TsCompletionResult = {
  /** Offset where the inserted label replaces existing text. */
  from: number;
  options: TsCompletionOption[];
};

export type TsHover = {
  text: string;
  from: number;
  to: number;
};

export type TsDiagnostic = {
  code: number;
  message: string;
  severity: "error" | "warning" | "suggestion" | "message";
  from: number;
  to: number;
};

export type TsSymbol = {
  name: string;
  kind: string;
  /** 0 for a top-level declaration, 1 for its members, and so on. */
  depth: number;
  from: number;
  to: number;
  /** Enclosing declaration name, absent at the top level. */
  container?: string;
};

export type TsWorkspaceSymbol = TsSymbol & {
  path: string;
  /** 1-based, so it plugs straight into the editor's navigation request. */
  line: number;
  column: number;
};

export type TsLocation = {
  path: string;
  from: number;
  to: number;
  /** 1-based, so it plugs straight into the editor's navigation request. */
  line: number;
  column: number;
};

export type TsSignature = {
  label: string;
  documentation: string;
  parameters: { label: string; documentation: string }[];
};

export type TsSignatureHelp = {
  signatures: TsSignature[];
  activeSignature: number;
  activeParameter: number;
};

export type TsTextEdit = {
  from: number;
  to: number;
  text: string;
};

export type TsFileEdits = {
  path: string;
  edits: TsTextEdit[];
};

export type TsCodeAction = {
  title: string;
  kind: "quickfix" | "refactor";
  edits: TsFileEdits[];
};

export type TsInlayHint = {
  offset: number;
  text: string;
  kind: "type" | "parameter";
  whitespaceBefore: boolean;
  whitespaceAfter: boolean;
};

export type TsDocumentInput = {
  path: string;
  text: string;
};

/** Caps every result payload crossing the worker boundary. */
const MAX_RESULT_ITEMS = 2_000;

/**
 * What the editor assumes when a project has no config, plus the shared base a
 * project config overrides. Strict mode stays off by default: the editor checks
 * open documents only, so the project's own policy belongs in its tsconfig.
 */
export const DEFAULT_COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2020,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  allowJs: true,
  checkJs: true,
  noEmit: true,
  strict: false,
  skipLibCheck: true,
  lib: ["lib.es2020.d.ts", "lib.dom.d.ts"],
};

export type TsLanguageServiceOptions = {
  /** Lib sources keyed by file name, e.g. `lib.es2020.d.ts`. */
  libs: ReadonlyMap<string, string>;
  documents?: readonly TsDocumentInput[];
  /** Project root used for relative paths; defaults to `/vibe`. */
  root?: string;
  /** Merged over the editor defaults, so a project tsconfig wins. */
  compilerOptions?: ts.CompilerOptions;
};

export type TsLanguageService = {
  update(path: string, text: string): void;
  remove(path: string): void;
  complete(path: string, offset: number): TsCompletionResult;
  hover(path: string, offset: number): TsHover | null;
  signature(path: string, offset: number): TsSignatureHelp | null;
  definition(path: string, offset: number): TsLocation[];
  typeDefinition(path: string, offset: number): TsLocation[];
  references(path: string, offset: number): TsLocation[];
  rename(path: string, offset: number, newName: string): TsFileEdits[];
  codeActions(path: string, from: number, to: number): TsCodeAction[];
  organizeImports(path: string): TsFileEdits[];
  inlayHints(path: string, from: number, to: number): TsInlayHint[];
  workspaceSymbols(query: string): TsWorkspaceSymbol[];
  diagnostics(path: string): TsDiagnostic[];
  symbols(path: string): TsSymbol[];
  dispose(): void;
};

// Module resolution and JSX declarations need project context the editor does
// not have: the worker reads open documents, never the disk, so every package
// import and every project-wide type would otherwise be reported missing on
// each keystroke. Reporting them would be noise, not intelligence.
const IGNORED_DIAGNOSTIC_CODES = new Set([
  2307, // Cannot find module
  2688, // Cannot find type definition file
  2792, // Cannot find module (type-only)
  7016, // Could not find a declaration file
  2503, // Cannot find namespace 'JSX'
  7026, // JSX element implicitly has type 'any'
  7027, // Unreachable JSX element
]);

const IDENTIFIER = /^[$\p{ID_Start}][$\p{ID_Continue}]*$/u;
const WORD = /[A-Za-z0-9_$]/;

function normalizeRelative(input: string): string {
  return input.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

function basename(input: string): string {
  const slash = input.lastIndexOf("/");
  return slash === -1 ? input : input.slice(slash + 1);
}

function wordStart(text: string, offset: number): number {
  let start = offset;
  while (start > 0 && WORD.test(text[start - 1] ?? "")) start -= 1;
  return start;
}

function severityOf(category: ts.DiagnosticCategory): TsDiagnostic["severity"] {
  switch (category) {
    case ts.DiagnosticCategory.Error:
      return "error";
    case ts.DiagnosticCategory.Warning:
      return "warning";
    case ts.DiagnosticCategory.Suggestion:
      return "suggestion";
    default:
      return "message";
  }
}

const display = (parts: readonly ts.SymbolDisplayPart[] | undefined) =>
  ts.displayPartsToString(parts ? [...parts] : undefined);

// The defaults TS applies to a freshly inserted import are close to the
// repository's own style; the plugin refactors assume these.
const FORMATTING: ts.FormatCodeSettings = {
  indentSize: 2,
  tabSize: 2,
  convertTabsToSpaces: true,
  newLineCharacter: "\n",
  semicolons: ts.SemicolonPreference.Ignore,
  insertSpaceAfterCommaDelimiter: true,
  insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces: true,
};

const PREFERENCES: ts.UserPreferences = {
  includeCompletionsForModuleExports: false,
  includeCompletionsWithInsertText: true,
  includeInlayParameterNameHints: "all",
  includeInlayParameterNameHintsWhenArgumentMatchesName: false,
  includeInlayFunctionParameterTypeHints: true,
  includeInlayVariableTypeHints: true,
  includeInlayPropertyDeclarationTypeHints: true,
  includeInlayFunctionLikeReturnTypeHints: true,
  includeInlayEnumMemberValueHints: true,
};

export function createTsLanguageService(
  options: TsLanguageServiceOptions,
): TsLanguageService {
  const root = options.root ?? "/vibe";
  const compilerOptions: ts.CompilerOptions = {
    ...DEFAULT_COMPILER_OPTIONS,
    ...options.compilerOptions,
    noEmit: true,
    plugins: [],
  };
  const documents = new Map<string, { text: string; version: number }>();
  // The editor hands us its own path convention; navigation results have to
  // come back in that convention, not as virtual `/vibe/...` names.
  const sourcePaths = new Map<string, string>();
  const nextVersion = { value: 0 };

  const virtualPath = (path: string) => `${root}/${normalizeRelative(path)}`;
  const readDocument = (fileName: string) => documents.get(fileName)?.text;
  const readLib = (fileName: string) => options.libs.get(basename(fileName));

  const seed = (path: string, text: string) => {
    const fileName = virtualPath(path);
    nextVersion.value += 1;
    documents.set(fileName, { text, version: nextVersion.value });
    sourcePaths.set(fileName, path);
    return fileName;
  };

  for (const document of options.documents ?? []) {
    seed(document.path, document.text);
  }

  const host: ts.LanguageServiceHost = {
    getScriptFileNames: () => [...documents.keys()],
    getScriptVersion: (fileName) => String(documents.get(fileName)?.version ?? 0),
    getScriptSnapshot: (fileName) => {
      const text = readDocument(fileName) ?? readLib(fileName);
      return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
    },
    getCurrentDirectory: () => root,
    getCompilationSettings: () => compilerOptions,
    getDefaultLibFileName: () => `${root}/lib/lib.es2020.d.ts`,
    fileExists: (fileName) =>
      documents.has(fileName) || options.libs.has(basename(fileName)),
    readFile: (fileName) => readDocument(fileName) ?? readLib(fileName),
    readDirectory: () => [...documents.keys()],
  };

  const service = ts.createLanguageService(host);
  const program = () => service.getProgram();

  const requireDocument = (path: string) => {
    const fileName = virtualPath(path);
    const document = documents.get(fileName);
    if (!document) {
      throw new Error(`Document is not open in the language service: ${path}`);
    }
    return { fileName, text: document.text };
  };

  const locationOf = (
    fileName: string,
    span: ts.TextSpan,
  ): TsLocation | undefined => {
    const path = sourcePaths.get(fileName);
    const source = program()?.getSourceFile(fileName);
    if (!path || !source) return undefined;
    const start = source.getLineAndCharacterOfPosition(span.start);
    return {
      path,
      from: span.start,
      to: span.start + span.length,
      line: start.line + 1,
      column: start.character + 1,
    };
  };

  const spanOf = (source: ts.SourceFile, span: ts.TextSpan) => {
    const start = source.getLineAndCharacterOfPosition(span.start);
    return { line: start.line + 1, column: start.character + 1 };
  };

  // A file the editor cannot open is not a target it can apply an edit to:
  // library files and documents outside the open set are dropped, never
  // surfaced as paths that do not exist in the app.
  const toFileEdits = (changes: readonly ts.FileTextChanges[]): TsFileEdits[] => {
    const files: TsFileEdits[] = [];
    for (const change of changes) {
      const path = sourcePaths.get(change.fileName);
      if (change.isNewFile || !path) {
        throw new Error(
          "This action changes a file that is not open in the editor.",
        );
      }
      files.push({
        path,
        edits: change.textChanges.map(({ span, newText }) => ({
          from: span.start,
          to: span.start + span.length,
          text: newText,
        })),
      });
    }
    return files;
  };

  const allDiagnostics = (fileName: string) => [
    ...service.getSyntacticDiagnostics(fileName),
    ...service.getSemanticDiagnostics(fileName),
    ...service.getSuggestionDiagnostics(fileName),
  ];

  const navigation = (
    entries: readonly ts.DefinitionInfo[] | readonly ts.ReferenceEntry[] | undefined,
  ): TsLocation[] =>
    (entries ?? [])
      .slice(0, MAX_RESULT_ITEMS)
      .flatMap((entry) => {
        const value = locationOf(entry.fileName, entry.textSpan);
        return value ? [value] : [];
      });

  return {
    update(path, text) {
      const fileName = virtualPath(path);
      sourcePaths.set(fileName, path);
      const current = documents.get(fileName);
      if (current?.text === text) return;
      nextVersion.value += 1;
      documents.set(fileName, { text, version: nextVersion.value });
    },

    remove(path) {
      const fileName = virtualPath(path);
      documents.delete(fileName);
      sourcePaths.delete(fileName);
    },

    complete(path, offset) {
      const { fileName, text } = requireDocument(path);
      const completions = service.getCompletionsAtPosition(
        fileName,
        offset,
        PREFERENCES,
      );
      return {
        from: wordStart(text, offset),
        options: (completions?.entries ?? [])
          .slice(0, MAX_RESULT_ITEMS)
          .map((entry) => ({
            label: entry.name,
            kind: entry.kind,
          })),
      };
    },

    hover(path, offset) {
      const { fileName } = requireDocument(path);
      const quickInfo = service.getQuickInfoAtPosition(fileName, offset);
      if (!quickInfo) return null;
      const documentation = display(quickInfo.documentation);
      const text = [display(quickInfo.displayParts), documentation]
        .filter((part) => part.length > 0)
        .join("\n\n");
      if (!text) return null;
      return {
        text,
        from: quickInfo.textSpan.start,
        to: quickInfo.textSpan.start + quickInfo.textSpan.length,
      };
    },

    signature(path, offset) {
      const { fileName } = requireDocument(path);
      const help = service.getSignatureHelpItems(fileName, offset, undefined);
      if (!help) return null;
      return {
        activeSignature: help.selectedItemIndex,
        activeParameter: help.argumentIndex,
        signatures: help.items.map((item) => ({
          label:
            display(item.prefixDisplayParts) +
            item.parameters
              .map((parameter) => display(parameter.displayParts))
              .join(display(item.separatorDisplayParts)) +
            display(item.suffixDisplayParts),
          documentation: display(item.documentation),
          parameters: item.parameters.map((parameter) => ({
            label: display(parameter.displayParts),
            documentation: display(parameter.documentation),
          })),
        })),
      };
    },

    definition(path, offset) {
      const { fileName } = requireDocument(path);
      return navigation(service.getDefinitionAtPosition(fileName, offset));
    },

    typeDefinition(path, offset) {
      const { fileName } = requireDocument(path);
      return navigation(service.getTypeDefinitionAtPosition(fileName, offset));
    },

    references(path, offset) {
      const { fileName } = requireDocument(path);
      return navigation(service.getReferencesAtPosition(fileName, offset));
    },

    rename(path, offset, newName) {
      const { fileName } = requireDocument(path);
      const info = service.getRenameInfo(fileName, offset, {
        allowRenameOfImportPath: false,
      });
      if (!info.canRename) {
        throw new Error(
          info.localizedErrorMessage ?? "This symbol cannot be renamed.",
        );
      }
      if (!IDENTIFIER.test(newName)) throw new Error("Enter a valid identifier.");
      const grouped = new Map<string, TsTextEdit[]>();
      for (const location of service.findRenameLocations(
        fileName,
        offset,
        false,
        false,
        true,
      ) ?? []) {
        const editPath = sourcePaths.get(location.fileName);
        if (!editPath) continue;
        const edits = grouped.get(editPath) ?? [];
        edits.push({
          from: location.textSpan.start,
          to: location.textSpan.start + location.textSpan.length,
          text:
            (location.prefixText ?? "") +
            newName +
            (location.suffixText ?? ""),
        });
        grouped.set(editPath, edits);
      }
      return [...grouped].map(([editPath, edits]) => ({
        path: editPath,
        edits,
      }));
    },

    codeActions(path, from, to) {
      const { fileName } = requireDocument(path);
      const codes = [
        ...new Set(
          allDiagnostics(fileName)
            .filter(
              (diagnostic) =>
                (diagnostic.start ?? 0) <= to &&
                (diagnostic.start ?? 0) + (diagnostic.length ?? 0) >= from,
            )
            .map((diagnostic) => diagnostic.code),
        ),
      ];
      const actions: TsCodeAction[] = [];
      for (const fix of service.getCodeFixesAtPosition(
        fileName,
        from,
        to,
        codes,
        FORMATTING,
        PREFERENCES,
      )) {
        // A fix that invokes an external command cannot be applied as text.
        if (fix.commands?.length) continue;
        try {
          actions.push({
            title: fix.description,
            kind: "quickfix",
            edits: toFileEdits(fix.changes),
          });
        } catch {
          /* Edits outside the open documents are not advertised. */
        }
      }
      for (const refactor of service.getApplicableRefactors(
        fileName,
        { pos: from, end: to },
        PREFERENCES,
      )) {
        for (const action of refactor.actions) {
          if (action.notApplicableReason) continue;
          try {
            const result = service.getEditsForRefactor(
              fileName,
              FORMATTING,
              { pos: from, end: to },
              refactor.name,
              action.name,
              PREFERENCES,
            );
            if (result && !result.commands?.length) {
              actions.push({
                title: action.description,
                kind: "refactor",
                edits: toFileEdits(result.edits),
              });
            }
          } catch {
            /* Only text edits the editor can apply are offered. */
          }
        }
      }
      return actions;
    },

    organizeImports(path) {
      const { fileName } = requireDocument(path);
      return toFileEdits(
        service.organizeImports(
          { type: "file", fileName },
          FORMATTING,
          PREFERENCES,
        ),
      );
    },

    inlayHints(path, from, to) {
      const { fileName, text } = requireDocument(path);
      const span =
        to > from
          ? { start: from, length: to - from }
          : { start: 0, length: text.length };
      return service
        .provideInlayHints(fileName, span, PREFERENCES)
        .slice(0, MAX_RESULT_ITEMS)
        .map((hint) => ({
          offset: hint.position,
          text: hint.text,
          kind:
            hint.kind === ts.InlayHintKind.Parameter ? "parameter" : "type",
          whitespaceBefore: hint.whitespaceBefore ?? false,
          whitespaceAfter: hint.whitespaceAfter ?? false,
        }));
    },

    workspaceSymbols(query) {
      const symbols: TsWorkspaceSymbol[] = [];
      for (const item of service.getNavigateToItems(query, MAX_RESULT_ITEMS)) {
        const path = sourcePaths.get(item.fileName);
        const source = program()?.getSourceFile(item.fileName);
        if (!path || !source) continue;
        const position = spanOf(source, item.textSpan);
        symbols.push({
          name: item.name,
          kind: item.kind,
          depth: 0,
          from: item.textSpan.start,
          to: item.textSpan.start + item.textSpan.length,
          path,
          ...position,
          ...(item.containerName ? { container: item.containerName } : {}),
        });
      }
      return symbols;
    },

    diagnostics(path) {
      const { fileName } = requireDocument(path);
      return service
        .getSemanticDiagnostics(fileName)
        .filter(
          (diagnostic) =>
            !IGNORED_DIAGNOSTIC_CODES.has(diagnostic.code) &&
            diagnostic.start !== undefined &&
            diagnostic.length !== undefined,
        )
        .map((diagnostic) => ({
          code: diagnostic.code,
          message: ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
          severity: severityOf(diagnostic.category),
          from: diagnostic.start ?? 0,
          to: (diagnostic.start ?? 0) + (diagnostic.length ?? 0),
        }));
    },

    symbols(path) {
      const { fileName } = requireDocument(path);
      const tree = service.getNavigationTree(fileName);
      if (!tree) return [];
      const out: TsSymbol[] = [];
      flattenNavigation(tree, -1, undefined, out);
      return out.sort((a, b) => a.from - b.from || a.depth - b.depth);
    },

    dispose() {
      service.dispose();
    },
  };
}

function flattenNavigation(
  node: ts.NavigationTree,
  depth: number,
  container: string | undefined,
  out: TsSymbol[],
) {
  // Jump to the declaration name, not a class body or a whole statement.
  const span = node.nameSpan ?? node.spans?.[0];
  // The tree root is the script itself, not a symbol the user can jump to.
  if (depth >= 0 && span) {
    out.push({
      name: node.text,
      kind: node.kind,
      depth,
      from: span.start,
      to: span.start + span.length,
      ...(container === undefined ? {} : { container }),
    });
  }
  const nextContainer = depth >= 0 ? node.text : container;
  for (const child of node.childItems ?? []) {
    flattenNavigation(child, depth + 1, nextContainer, out);
  }
}
