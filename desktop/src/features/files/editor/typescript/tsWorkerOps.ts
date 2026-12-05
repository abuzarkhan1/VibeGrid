// FILE: tsWorkerOps.ts
// Purpose: The request switch the worker runs, kept pure so every operation is
//          covered in unit tests instead of only inside a bundled worker.
// Layer: Editor language intelligence

import type { TsLanguageService } from "./tsService";
import type { TsDocumentRequest, TsWorkerSuccess } from "./tsServiceProtocol";

export function executeTsRequest(
  language: TsLanguageService,
  request: TsDocumentRequest,
): TsWorkerSuccess {
  switch (request.kind) {
    case "complete":
      return {
        kind: "complete",
        result: language.complete(request.path, request.offset),
      };
    case "hover":
      return {
        kind: "hover",
        result: language.hover(request.path, request.offset),
      };
    case "signature":
      return {
        kind: "signature",
        result: language.signature(request.path, request.offset),
      };
    case "definition":
      return {
        kind: "definition",
        result: language.definition(request.path, request.offset),
      };
    case "typeDefinition":
      return {
        kind: "typeDefinition",
        result: language.typeDefinition(request.path, request.offset),
      };
    case "references":
      return {
        kind: "references",
        result: language.references(request.path, request.offset),
      };
    case "rename":
      return {
        kind: "rename",
        result: language.rename(request.path, request.offset, request.newName),
      };
    case "codeActions":
      return {
        kind: "codeActions",
        result: language.codeActions(request.path, request.from, request.to),
      };
    case "organizeImports":
      return {
        kind: "organizeImports",
        result: language.organizeImports(request.path),
      };
    case "inlayHints":
      return {
        kind: "inlayHints",
        result: language.inlayHints(request.path, request.from, request.to),
      };
    case "workspaceSymbols":
      return {
        kind: "workspaceSymbols",
        result: language.workspaceSymbols(request.query),
      };
    case "diagnostics":
      return {
        kind: "diagnostics",
        result: language.diagnostics(request.path),
      };
    case "symbols":
      return {
        kind: "symbols",
        result: language.symbols(request.path),
      };
  }
}
