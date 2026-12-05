// FILE: tsServiceProtocol.ts
// Purpose: Message shapes between the editor and the TypeScript worker. Every
//          document request carries its text, so the worker needs no sync state
//          and replies can never describe a stale document.
// Layer: Editor language intelligence

import type { TsConfigInput } from "./tsConfigOptions";
import type {
  TsCodeAction,
  TsCompletionResult,
  TsDiagnostic,
  TsFileEdits,
  TsHover,
  TsInlayHint,
  TsLocation,
  TsSignatureHelp,
  TsSymbol,
  TsWorkspaceSymbol,
} from "./tsService";

type OffsetRequest = {
  id: number;
  path: string;
  text: string;
  offset: number;
};

export type TsWorkerRequest =
  | ({ kind: "complete" } & OffsetRequest)
  | ({ kind: "hover" } & OffsetRequest)
  | ({ kind: "signature" } & OffsetRequest)
  | ({ kind: "definition" } & OffsetRequest)
  | ({ kind: "typeDefinition" } & OffsetRequest)
  | ({ kind: "references" } & OffsetRequest)
  | ({
      kind: "rename";
      newName: string;
    } & OffsetRequest)
  | {
      id: number;
      kind: "codeActions";
      path: string;
      text: string;
      from: number;
      to: number;
    }
  | { id: number; kind: "organizeImports"; path: string; text: string }
  | {
      id: number;
      kind: "inlayHints";
      path: string;
      text: string;
      from: number;
      to: number;
    }
  | {
      id: number;
      kind: "workspaceSymbols";
      path: string;
      text: string;
      query: string;
    }
  | { id: number; kind: "diagnostics"; path: string; text: string }
  | { id: number; kind: "symbols"; path: string; text: string }
  | { id: number; kind: "sync"; path: string; text: string }
  | { id: number; kind: "configure"; config: TsConfigInput }
  | { id: number; kind: "forget"; path: string };

/** Requests the service answers; lifecycle messages never produce a reply. */
export type TsDocumentRequest = Exclude<
  TsWorkerRequest,
  { kind: "configure" } | { kind: "forget" } | { kind: "sync" }
>;

export type TsWorkerSuccess =
  | { kind: "complete"; result: TsCompletionResult }
  | { kind: "hover"; result: TsHover | null }
  | { kind: "signature"; result: TsSignatureHelp | null }
  | { kind: "definition"; result: TsLocation[] }
  | { kind: "typeDefinition"; result: TsLocation[] }
  | { kind: "references"; result: TsLocation[] }
  | { kind: "rename"; result: TsFileEdits[] }
  | { kind: "codeActions"; result: TsCodeAction[] }
  | { kind: "organizeImports"; result: TsFileEdits[] }
  | { kind: "inlayHints"; result: TsInlayHint[] }
  | { kind: "workspaceSymbols"; result: TsWorkspaceSymbol[] }
  | { kind: "diagnostics"; result: TsDiagnostic[] }
  | { kind: "symbols"; result: TsSymbol[] };

export type TsWorkerResponse =
  | ({ id: number; ok: true } & TsWorkerSuccess)
  | { id: number; ok: false; error: string };
