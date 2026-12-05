export type ExternalState = "waiting" | "paired" | "expired" | "revoked";

/** The IPC shape; credential material never appears in it. */
export type ExternalIntegration = {
  id: string;
  name: string;
  projectIds: string[];
  scopes: string[];
  state: ExternalState;
  stateLabel: string;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number | null;
};

/** Field names follow the host's audit record, which is stored verbatim. */
export type ExternalAuditEntry = {
  at: number;
  integration_id: string;
  tool: string;
  project: string | null;
  result: "ok" | "denied" | "failed" | "replayed";
};

export type ExternalCreateResult = {
  id: string;
  pairingCode: string;
  command: string;
};

export type ExternalPairingResult = {
  pairingCode: string;
  command: string;
};

export type ExternalDraft = {
  name: string;
  projectIds: string[];
  scopes: string[];
  expiryDays: number;
};

const STATE_LABELS: Record<ExternalState, string> = {
  waiting: "Waiting for pairing",
  paired: "Paired",
  expired: "Expired",
  revoked: "Revoked",
};

export function stateLabel(state: ExternalState): string {
  return STATE_LABELS[state];
}

export const scopeOptions: { key: string; label: string }[] = [
  { key: "projects:read", label: "Read projects" },
  { key: "tasks:create", label: "Create tasks" },
  { key: "tasks:reply", label: "Reply to tasks" },
  { key: "checkout:path", label: "Check out a project path" },
];

export function validateCreate(draft: ExternalDraft): string | null {
  if (draft.name.trim() === "") return "Enter a name.";
  if (draft.projectIds.length === 0) return "Choose at least one project.";
  if (draft.scopes.length === 0) return "Choose at least one scope.";
  if (
    !Number.isInteger(draft.expiryDays) ||
    draft.expiryDays < 1 ||
    draft.expiryDays > 365
  )
    return "Choose an expiry between 1 and 365 days.";
  return null;
}

export function sortIntegrations(
  views: ExternalIntegration[],
): ExternalIntegration[] {
  return [...views].sort((left, right) => right.createdAt - left.createdAt);
}

export function auditToolLabel(tool: string): string {
  return tool.startsWith("vibegrid_")
    ? tool.slice("vibegrid_".length).replace(/_/g, " ")
    : tool;
}
