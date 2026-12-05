/// <reference lib="webworker" />
// FILE: tsService.worker.ts
// Purpose: Runs the TypeScript language service off the main thread. One service
//          per worker; every request refreshes the document it asks about, and a
//          project config rebuilds the service with that project's options.
// Layer: Editor language intelligence

import { compilerOptionsFromTsConfig, type TsConfigInput } from "./tsConfigOptions";
import { createTsLanguageService, type TsLanguageService } from "./tsService";
import { executeTsRequest } from "./tsWorkerOps";
import { TS_LIBS } from "./tsLibs";
import type { TsWorkerRequest, TsWorkerResponse } from "./tsServiceProtocol";

let service: TsLanguageService | undefined;
let config: TsConfigInput | undefined;
// The service is rebuilt when a project config arrives, so the open documents
// are kept here as well and re-seeded into the replacement.
const documents = new Map<string, string>();

function ensureService(): TsLanguageService {
  if (service) return service;
  service = createTsLanguageService({
    libs: TS_LIBS,
    documents: [...documents].map(([path, text]) => ({ path, text })),
    ...(config
      ? { compilerOptions: compilerOptionsFromTsConfig(config) ?? undefined }
      : {}),
  });
  return service;
}

self.onmessage = ({ data }: MessageEvent<TsWorkerRequest>) => {
  const reply = (response: TsWorkerResponse) => self.postMessage(response);
  try {
    if (data.kind === "configure") {
      if (
        config &&
        config.path === data.config.path &&
        config.text === data.config.text
      ) {
        return;
      }
      config = data.config;
      service?.dispose();
      service = undefined;
      return;
    }
    if (data.kind === "sync") {
      documents.set(data.path, data.text);
      service?.update(data.path, data.text);
      return;
    }
    if (data.kind === "forget") {
      documents.delete(data.path);
      service?.remove(data.path);
      return;
    }

    documents.set(data.path, data.text);
    const language = ensureService();
    language.update(data.path, data.text);
    reply({ id: data.id, ok: true, ...executeTsRequest(language, data) });
  } catch (error) {
    reply({
      id: data.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
};
