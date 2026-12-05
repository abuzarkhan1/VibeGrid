export type ConnectorStatus =
  | "connected"
  | "expired"
  | "reauth_required"
  | "error";

export type ConnectorPreset = {
  id: string;
  label: string;
  url: string;
  docs: string;
  category: "popular" | "developer" | "productivity";
  description: string;
  requiresOwnApp: boolean;
  appSetupUrl: string | null;
};

/** The IPC shape; the host never puts token material in it. */
export type ConnectorView = {
  id: string;
  preset: string | null;
  label: string;
  url: string;
  accountLabel: string | null;
  status: ConnectorStatus;
  errorCode: string | null;
  createdAtMs: number;
  lastUsedAtMs: number | null;
};

export type ConnectorGroups = {
  connected: ConnectorView[];
  needsAttention: ConnectorView[];
  available: ConnectorPreset[];
};

export function groupConnectors(
  views: ConnectorView[],
  presets: ConnectorPreset[],
): ConnectorGroups {
  const used = new Set(
    views
      .map((view) => view.preset)
      .filter((id): id is string => id !== null),
  );
  return {
    connected: views.filter((view) => view.status === "connected"),
    needsAttention: views.filter((view) => view.status !== "connected"),
    available: presets.filter((preset) => !used.has(preset.id)),
  };
}

const STATUS_LABELS: Record<ConnectorStatus, string> = {
  connected: "Connected",
  expired: "Expired",
  reauth_required: "Sign in again",
  error: "Error",
};

export function statusLabel(status: ConnectorStatus): string {
  return STATUS_LABELS[status];
}

const CONNECT_ERRORS: Record<string, string> = {
  required: "Enter a server URL.",
  "too-long": "That URL is too long.",
  invalid: "That URL is not valid.",
  "https-required": "Use an HTTPS server URL.",
  credentials: "Remove the username and password from the URL.",
  "public-host": "Use the server's full hostname.",
  "unknown-preset": "That connector is no longer in the catalog.",
  "own-app-required": "This server needs an OAuth app you registered.",
  "already-connected": "This connector is already connected.",
  "no-sign-in": "This server does not support sign-in.",
};

export function connectErrorCopy(error: unknown): string {
  if (typeof error !== "string") return "The connector could not connect.";
  return CONNECT_ERRORS[error] ?? error;
}
