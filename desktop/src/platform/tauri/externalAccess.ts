import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  ExternalAuditEntry,
  ExternalCreateResult,
  ExternalDraft,
  ExternalIntegration,
  ExternalPairingResult,
} from "../../features/settings/model/externalIntegrations";

const CHANGE_EVENT = "vibegrid://external";
const REQUEST_EVENT = "vibegrid-external-request";

export function externalIntegrations(): Promise<ExternalIntegration[]> {
  return invoke<ExternalIntegration[]>("external_integrations");
}

export function externalCreate(
  draft: ExternalDraft,
): Promise<ExternalCreateResult> {
  return invoke<ExternalCreateResult>("external_create", {
    name: draft.name,
    projectIds: draft.projectIds,
    scopes: draft.scopes,
    expiryDays: draft.expiryDays,
  });
}

export function externalPairing(id: string): Promise<ExternalPairingResult> {
  return invoke<ExternalPairingResult>("external_pairing", { id });
}

export function externalRevoke(id: string): Promise<void> {
  return invoke<void>("external_revoke", { id });
}

export function externalAudit(limit = 20): Promise<ExternalAuditEntry[]> {
  return invoke<ExternalAuditEntry[]>("external_audit", { limit });
}

/** Answers one forwarded tool call; false means the call already timed out. */
export function externalRespond(id: string, response: unknown): Promise<boolean> {
  return invoke<boolean>("external_respond", { id, response });
}

export type ExternalRequest = {
  id: string;
  commandId: string;
  method: string;
  params: {
    tool: string;
    arguments: Record<string, unknown>;
    integrationId: string;
    deferredProject: boolean;
  };
};

export function onExternalRequest(
  handler: (request: ExternalRequest) => void,
): () => void {
  let disposed = false;
  let unlisten: (() => void) | undefined;
  void listen<ExternalRequest>(REQUEST_EVENT, (event) => {
    handler(event.payload);
  })
    .then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    })
    .catch(() => {});
  return () => {
    disposed = true;
    unlisten?.();
  };
}

export function onExternalChange(handler: () => void): () => void {
  let disposed = false;
  let unlisten: (() => void) | undefined;
  void listen(CHANGE_EVENT, () => {
    handler();
  })
    .then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    })
    .catch(() => {});
  return () => {
    disposed = true;
    unlisten?.();
  };
}
