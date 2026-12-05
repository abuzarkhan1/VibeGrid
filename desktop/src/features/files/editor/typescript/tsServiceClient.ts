// FILE: tsServiceClient.ts
// Purpose: Main-thread proxy for the TypeScript language service worker. Owns
//          request correlation, worker lifecycle, project config and crash
//          recovery.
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
import type { TsWorkerRequest, TsWorkerResponse } from "./tsServiceProtocol";

export type TsWorkerLike = {
  onmessage: ((event: MessageEvent<TsWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: TsWorkerRequest): void;
  terminate(): void;
};

export type TsWorkerFactory = () => TsWorkerLike;

export type TsLanguageClient = {
  configure(config: TsConfigInput): void;
  /** Keeps the worker's copy of an open document current between requests. */
  update(path: string, text: string): void;
  complete(
    path: string,
    text: string,
    offset: number,
  ): Promise<TsCompletionResult>;
  hover(path: string, text: string, offset: number): Promise<TsHover | null>;
  signature(
    path: string,
    text: string,
    offset: number,
  ): Promise<TsSignatureHelp | null>;
  definition(path: string, text: string, offset: number): Promise<TsLocation[]>;
  typeDefinition(
    path: string,
    text: string,
    offset: number,
  ): Promise<TsLocation[]>;
  references(path: string, text: string, offset: number): Promise<TsLocation[]>;
  rename(
    path: string,
    text: string,
    offset: number,
    newName: string,
  ): Promise<TsFileEdits[]>;
  codeActions(
    path: string,
    text: string,
    from: number,
    to: number,
  ): Promise<TsCodeAction[]>;
  organizeImports(path: string, text: string): Promise<TsFileEdits[]>;
  inlayHints(
    path: string,
    text: string,
    from: number,
    to: number,
  ): Promise<TsInlayHint[]>;
  workspaceSymbols(
    path: string,
    text: string,
    query: string,
  ): Promise<TsWorkspaceSymbol[]>;
  diagnostics(path: string, text: string): Promise<TsDiagnostic[]>;
  symbols(path: string, text: string): Promise<TsSymbol[]>;
  forget(path: string): void;
  dispose(): void;
};

type Pending = {
  resolve: (response: TsWorkerResponse) => void;
  reject: (error: Error) => void;
};

// Bounds mirrored from the VibeGrid reference (languageService.ts): a wedged
// worker must fail its requests and be replaced, never hang editors forever.
const REQUEST_TIMEOUT_MS = 15_000;
const STALL_TIMEOUT_MS = 60_000;
const PENDING_LIMIT = 16;

export function createTsLanguageClient(
  createWorker: TsWorkerFactory = () =>
    new Worker(new URL("./tsService.worker.ts", import.meta.url), {
      type: "module",
    }),
): TsLanguageClient {
  let worker: TsWorkerLike | undefined;
  let sequence = 0;
  const pending = new Map<number, Pending>();
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  // A replacement worker starts without a project, so the last config is kept
  // here and replayed on creation.
  let config: TsConfigInput | undefined;
  // Open documents live here too: cross-file operations (rename, references)
  // need every open file, not just the one the request names.
  const documents = new Map<string, string>();

  const clearStallTimer = () => {
    if (stallTimer) {
      clearTimeout(stallTimer);
      stallTimer = undefined;
    }
  };

  const armStallTimer = () => {
    clearStallTimer();
    stallTimer = setTimeout(() => {
      stallTimer = undefined;
      // No message within the window: the worker is wedged. Replace it; the
      // next request recreates it and re-populates the documents.
      const current = worker;
      worker = undefined;
      current?.terminate();
      failAll(new Error("The TypeScript language service stopped responding."));
    }, STALL_TIMEOUT_MS);
  };

  const failAll = (error: Error) => {
    const entries = [...pending.values()];
    pending.clear();
    clearStallTimer();
    for (const entry of entries) entry.reject(error);
  };

  const postConfig = (target: TsWorkerLike) => {
    if (!config) return;
    sequence += 1;
    target.postMessage({ id: sequence, kind: "configure", config });
  };

  const postDocuments = (target: TsWorkerLike) => {
    for (const [path, text] of documents) {
      sequence += 1;
      target.postMessage({ id: sequence, kind: "sync", path, text });
    }
  };

  const ensureWorker = (): TsWorkerLike => {
    if (worker) return worker;
    const next = createWorker();
    next.onmessage = ({ data }) => {
      const entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (pending.size === 0) clearStallTimer();
      else armStallTimer();
      entry.resolve(data);
    };
    next.onerror = () => {
      if (worker !== next) return;
      worker = undefined;
      next.terminate();
      failAll(new Error("The TypeScript language service stopped."));
    };
    worker = next;
    postConfig(next);
    postDocuments(next);
    return next;
  };

  const request = (
    build: (id: number) => TsWorkerRequest,
  ): Promise<TsWorkerResponse> =>
    new Promise((resolve, reject) => {
      if (pending.size >= PENDING_LIMIT) {
        reject(new Error("The TypeScript language service is busy."));
        return;
      }
      sequence += 1;
      const id = sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("The TypeScript language service request timed out."));
      }, REQUEST_TIMEOUT_MS);
      pending.set(id, {
        resolve: (response) => {
          clearTimeout(timer);
          resolve(response);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      armStallTimer();
      try {
        ensureWorker().postMessage(build(id));
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });

  return {
    configure(nextConfig) {
      config = nextConfig;
      if (worker) {
        postConfig(worker);
        return;
      }
      // The first request creates the worker; creating it now keeps the
      // config even when that request never comes. A host without web
      // workers must not break the editor, so the first request retries.
      try {
        ensureWorker();
      } catch {
        // No Worker here; the first request will try again.
      }
    },

    update(path, text) {
      documents.set(path, text);
      if (!worker) return;
      sequence += 1;
      worker.postMessage({ id: sequence, kind: "sync", path, text });
    },

    async complete(path, text, offset) {
      const response = await request((id) => ({
        id,
        kind: "complete",
        path,
        text,
        offset,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "complete") {
        throw new Error("Unexpected completion response.");
      }
      return response.result;
    },

    async hover(path, text, offset) {
      const response = await request((id) => ({
        id,
        kind: "hover",
        path,
        text,
        offset,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "hover") {
        throw new Error("Unexpected hover response.");
      }
      return response.result;
    },

    async signature(path, text, offset) {
      const response = await request((id) => ({
        id,
        kind: "signature",
        path,
        text,
        offset,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "signature") {
        throw new Error("Unexpected signature response.");
      }
      return response.result;
    },

    async definition(path, text, offset) {
      const response = await request((id) => ({
        id,
        kind: "definition",
        path,
        text,
        offset,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "definition") {
        throw new Error("Unexpected definition response.");
      }
      return response.result;
    },

    async typeDefinition(path, text, offset) {
      const response = await request((id) => ({
        id,
        kind: "typeDefinition",
        path,
        text,
        offset,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "typeDefinition") {
        throw new Error("Unexpected type definition response.");
      }
      return response.result;
    },

    async references(path, text, offset) {
      const response = await request((id) => ({
        id,
        kind: "references",
        path,
        text,
        offset,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "references") {
        throw new Error("Unexpected references response.");
      }
      return response.result;
    },

    async rename(path, text, offset, newName) {
      const response = await request((id) => ({
        id,
        kind: "rename",
        path,
        text,
        offset,
        newName,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "rename") {
        throw new Error("Unexpected rename response.");
      }
      return response.result;
    },

    async codeActions(path, text, from, to) {
      const response = await request((id) => ({
        id,
        kind: "codeActions",
        path,
        text,
        from,
        to,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "codeActions") {
        throw new Error("Unexpected code action response.");
      }
      return response.result;
    },

    async organizeImports(path, text) {
      const response = await request((id) => ({
        id,
        kind: "organizeImports",
        path,
        text,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "organizeImports") {
        throw new Error("Unexpected organize imports response.");
      }
      return response.result;
    },

    async inlayHints(path, text, from, to) {
      const response = await request((id) => ({
        id,
        kind: "inlayHints",
        path,
        text,
        from,
        to,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "inlayHints") {
        throw new Error("Unexpected inlay hints response.");
      }
      return response.result;
    },

    async workspaceSymbols(path, text, query) {
      const response = await request((id) => ({
        id,
        kind: "workspaceSymbols",
        path,
        text,
        query,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "workspaceSymbols") {
        throw new Error("Unexpected workspace symbols response.");
      }
      return response.result;
    },

    async diagnostics(path, text) {
      const response = await request((id) => ({
        id,
        kind: "diagnostics",
        path,
        text,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "diagnostics") {
        throw new Error("Unexpected diagnostics response.");
      }
      return response.result;
    },

    async symbols(path, text) {
      const response = await request((id) => ({
        id,
        kind: "symbols",
        path,
        text,
      }));
      if (!response.ok) throw new Error(response.error);
      if (response.kind !== "symbols") {
        throw new Error("Unexpected symbols response.");
      }
      return response.result;
    },

    forget(path) {
      documents.delete(path);
      // No worker means no service holding the document.
      if (!worker) return;
      sequence += 1;
      worker.postMessage({ id: sequence, kind: "forget", path });
    },

    dispose() {
      const current = worker;
      worker = undefined;
      failAll(new Error("The TypeScript language service was disposed."));
      current?.terminate();
    },
  };
}

let sharedClient: TsLanguageClient | undefined;

/** One service and one worker for every editor pane in the window. */
export function sharedTsLanguageClient(): TsLanguageClient {
  sharedClient ??= createTsLanguageClient();
  return sharedClient;
}
