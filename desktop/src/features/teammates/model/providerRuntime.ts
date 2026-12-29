import type { CrewMessageKey } from "./crewI18n";

export const CUSTOM_ENDPOINT_KEY = "vibegrid:crew-custom-openai-endpoint:v1";

export type ProviderInstallMode = "binary" | "unavailable";

export type ProviderRuntimePhase =
  | "downloading"
  | "verifying"
  | "extracting"
  | "installing"
  | "ready"
  | "error";

export type ProviderRuntimeStatus = {
  readonly providerId: string;
  readonly label: string;
  readonly binary: string;
  readonly installed: boolean;
  readonly version: string | null;
  readonly managedPath: string | null;
  readonly status: "ready" | "not-installed" | "update-available" | "unavailable";
  readonly installMode?: ProviderInstallMode;
  readonly installReason?: string | null;
  readonly sourceUrl?: string | null;
  readonly installCommand?: string | null;
  readonly latestVersion?: string | null;
  readonly updateAvailable?: boolean;
  readonly error?: string | null;
};

export type ProviderRuntimeProgressEvent = {
  readonly providerId: string;
  readonly phase: ProviderRuntimePhase;
  readonly progressPct: number;
};

export type LocalModelServer = {
  readonly id: string;
  readonly label: string;
  readonly baseUrl: string;
  readonly reachable: boolean;
  readonly models: readonly string[];
};

export type CustomOpenAiEndpoint = {
  readonly label: string;
  readonly baseUrl: string;
  readonly apiKeyVaultRef: string | null;
};

export type EndpointValidationResult =
  | { readonly ok: true; readonly value: CustomOpenAiEndpoint }
  | { readonly ok: false; readonly errorKey: CrewMessageKey };

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const VAULT_HANDLE_RE = /^(?:op:\/\/[^\s/]+\/[^\s/]+\/[^\s/]+|bw:\/\/[^\s/]+\/[^\s/]+)$/;

const SECRET_PREFIXES = [
  "sk-",
  "pk_",
  "rk_",
  "ghp_",
  "gho_",
  "ghu_",
  "ghs_",
  "ghr_",
  "github_pat_",
  "xoxb-",
  "xoxp-",
  "xoxa-",
  "xoxs-",
  "aiza",
  "ya29.",
  "akia",
  "asia",
  "vg_local_",
];

export function validateCustomOpenAiBaseUrl(raw: string): CrewMessageKey | null {
  const trimmed = raw.trim();
  if (!trimmed) return "crew.runtime.endpointErrUrlRequired";
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return "crew.runtime.endpointErrUrlInvalid";
  }
  if (parsed.username || parsed.password) {
    return "crew.runtime.endpointErrUrlCredentials";
  }
  if (parsed.protocol === "https:") {
    return parsed.hostname ? null : "crew.runtime.endpointErrUrlInvalid";
  }
  if (parsed.protocol === "http:") {
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
      ? null
      : "crew.runtime.endpointErrUrlNonLoopbackHttp";
  }
  return "crew.runtime.endpointErrUrlInvalid";
}

export function validateVaultApiKeyHandle(raw: string): CrewMessageKey | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return VAULT_HANDLE_RE.test(trimmed) ? null : "crew.runtime.endpointErrApiKeyPlaintext";
}

export function validateCustomOpenAiEndpoint(draft: {
  readonly label: string;
  readonly baseUrl: string;
  readonly apiKeyVaultRef: string;
}): EndpointValidationResult {
  const urlErr = validateCustomOpenAiBaseUrl(draft.baseUrl);
  if (urlErr) return { ok: false, errorKey: urlErr };
  const keyErr = validateVaultApiKeyHandle(draft.apiKeyVaultRef);
  if (keyErr) return { ok: false, errorKey: keyErr };
  const trimmedKey = draft.apiKeyVaultRef.trim();
  return {
    ok: true,
    value: {
      label: draft.label.trim(),
      baseUrl: draft.baseUrl.trim(),
      apiKeyVaultRef: trimmedKey || null,
    },
  };
}

export function loadCustomOpenAiEndpoint(): CustomOpenAiEndpoint | null {
  try {
    const raw = localStorage.getItem(CUSTOM_ENDPOINT_KEY);
    if (!raw || !raw.trim()) return null;
    const trimmed = raw.trim();
    if (trimmed.startsWith("{")) {
      const parsed = JSON.parse(trimmed) as Partial<CustomOpenAiEndpoint> | null;
      if (!parsed || typeof parsed !== "object" || typeof parsed.baseUrl !== "string") {
        return null;
      }
      const checked = validateCustomOpenAiEndpoint({
        label: typeof parsed.label === "string" ? parsed.label : "",
        baseUrl: parsed.baseUrl,
        apiKeyVaultRef: typeof parsed.apiKeyVaultRef === "string" ? parsed.apiKeyVaultRef : "",
      });
      return checked.ok ? checked.value : null;
    }
    const legacy = validateCustomOpenAiEndpoint({
      label: "",
      baseUrl: trimmed,
      apiKeyVaultRef: "",
    });
    return legacy.ok ? legacy.value : null;
  } catch {
    return null;
  }
}

export function saveCustomOpenAiEndpoint(draft: {
  readonly label: string;
  readonly baseUrl: string;
  readonly apiKeyVaultRef: string;
}): EndpointValidationResult {
  const checked = validateCustomOpenAiEndpoint(draft);
  if (!checked.ok) return checked;
  try {
    localStorage.setItem(CUSTOM_ENDPOINT_KEY, JSON.stringify(checked.value));
  } catch {
  }
  return checked;
}

export function clearCustomOpenAiEndpoint(): void {
  try {
    localStorage.removeItem(CUSTOM_ENDPOINT_KEY);
  } catch {
  }
}

export function isSafeHttpsUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

function looksLikeSecretToken(word: string): boolean {
  const clean = word.replace(/^['"`(\[{<]+|['"`)\]}>.,;:!?]+$/g, "");
  if (clean.length < 10) return false;
  const lower = clean.toLowerCase();
  if (SECRET_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
    return true;
  }
  if (
    clean.length >= 32 &&
    !clean.includes("/") &&
    !clean.includes(".") &&
    /^[A-Za-z0-9_-]+$/.test(clean) &&
    /[A-Za-z]/.test(clean) &&
    /[0-9]/.test(clean)
  ) {
    return true;
  }
  return false;
}

export function sanitizeRuntimeError(raw: unknown): string {
  const text = raw instanceof Error ? raw.message : String(raw ?? "");
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let skipNext = false;
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]!;
    if (skipNext) {
      out.push("[REDACTED]");
      skipNext = false;
      continue;
    }
    const lower = word.toLowerCase();
    if ((lower === "bearer" || lower === "basic") && i + 1 < words.length) {
      out.push(word);
      skipNext = true;
      continue;
    }
    out.push(looksLikeSecretToken(word) ? "[REDACTED]" : word);
  }
  return out.join(" ").slice(0, 240);
}
