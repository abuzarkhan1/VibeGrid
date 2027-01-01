export const USAGE_PROVIDERS = [
  "claude",
  "codex",
  "cursor",
  "grok",
  "opencode",
  "pi",
  "omp",
  "fx",
  "hermes",
  "antigravity",
  "devin",
  "kimi",
  "commandcode",
  "minimax",
  "alysis",
  "stepcode",
  "codebuddy",
] as const;

export type UsageProviderId = (typeof USAGE_PROVIDERS)[number];

export type CapabilitySource =
  | "provider-api"
  | "local-turn-log"
  | "estimate"
  | "best-effort"
  | "none";

export type QuotaScope = "account" | "per-model" | "none";

export type Capability = {
  source: CapabilitySource;
  note: string | null;
};

export type ProviderCapability = {
  id: UsageProviderId;
  label: string;
  quota: Capability & { scope: QuotaScope };
  credits: Capability;
  tokens: Capability;
  cost: Capability;
};

const ESTIMATE_FROM_TOKENS = "List-price estimate from locally logged tokens.";

export const PROVIDER_CAPABILITIES: Record<
  UsageProviderId,
  ProviderCapability
> = {
  claude: {
    id: "claude",
    label: "Claude Code",
    quota: { source: "provider-api", note: null, scope: "account" },
    credits: {
      source: "none",
      note: "Claude plans do not expose reset credits.",
    },
    tokens: { source: "local-turn-log", note: null },
    cost: {
      source: "estimate",
      note: `${ESTIMATE_FROM_TOKENS} Subscription plans are not billed per token.`,
    },
  },
  codex: {
    id: "codex",
    label: "Codex",
    quota: { source: "provider-api", note: null, scope: "account" },
    credits: { source: "provider-api", note: null },
    tokens: { source: "local-turn-log", note: null },
    cost: {
      source: "estimate",
      note: `${ESTIMATE_FROM_TOKENS} ChatGPT plans are not billed per token.`,
    },
  },
  cursor: {
    id: "cursor",
    label: "Cursor",
    quota: {
      source: "none",
      note: "Usage is not reported by the Cursor CLI.",
      scope: "none",
    },
    credits: {
      source: "none",
      note: "Cursor credits are not exposed to this app.",
    },
    tokens: { source: "local-turn-log", note: null },
    cost: {
      source: "none",
      note: "No published per-token price for Cursor-hosted models.",
    },
  },
  grok: {
    id: "grok",
    label: "Grok Build",
    quota: {
      source: "none",
      note: "No official subscription usage source.",
      scope: "none",
    },
    credits: {
      source: "none",
      note: "No official credit source.",
    },
    tokens: { source: "local-turn-log", note: null },
    cost: {
      source: "estimate",
      note: `${ESTIMATE_FROM_TOKENS} Prompts above 200K input tokens are priced higher.`,
    },
  },
  opencode: {
    id: "opencode",
    label: "OpenCode",
    quota: {
      source: "provider-api",
      note: "Only OpenCode Go reports subscription windows.",
      scope: "account",
    },
    credits: {
      source: "none",
      note: "OpenCode reports no reset credits.",
    },
    tokens: {
      source: "local-turn-log",
      note: "Reasoning tokens are included in output tokens.",
    },
    cost: {
      source: "provider-api",
      note: "Per-step cost when the upstream reports one; otherwise tokens only.",
    },
  },
  pi: {
    id: "pi",
    label: "Pi",
    quota: {
      source: "provider-api",
      note: "Only Pi's Anthropic and OpenAI Codex upstreams report windows.",
      scope: "account",
    },
    credits: {
      source: "none",
      note: "Pi reports no reset credits.",
    },
    tokens: { source: "local-turn-log", note: null },
    cost: {
      source: "none",
      note: "Pi routes through upstream providers without publishing a per-token price.",
    },
  },
  omp: {
    id: "omp",
    label: "omp",
    quota: {
      source: "provider-api",
      note: "omp's Anthropic and OpenAI Codex upstreams report windows; other upstreams do not.",
      scope: "account",
    },
    credits: {
      source: "none",
      note: "omp reports no reset credits.",
    },
    tokens: { source: "local-turn-log", note: null },
    cost: {
      source: "none",
      note: "omp routes through upstream providers without a per-token price.",
    },
  },
  fx: {
    id: "fx",
    label: "fx",
    quota: {
      source: "none",
      note: "The Vercel AI Gateway reports credit balances, not usage windows.",
      scope: "none",
    },
    credits: { source: "provider-api", note: null },
    tokens: { source: "local-turn-log", note: null },
    cost: {
      source: "none",
      note: "The gateway reports a total balance, not per-model cost.",
    },
  },
  hermes: {
    id: "hermes",
    label: "Hermes Agent",
    quota: {
      source: "provider-api",
      note: "Read from the official hermes usage command.",
      scope: "account",
    },
    credits: {
      source: "none",
      note: "Hermes reports no reset credits.",
    },
    tokens: { source: "local-turn-log", note: null },
    cost: {
      source: "none",
      note: "No published per-token pricing for Hermes Agent.",
    },
  },
  antigravity: {
    id: "antigravity",
    label: "Antigravity",
    quota: {
      source: "none",
      note: "Antigravity shows quota only in its interactive /usage view; no non-interactive source is available.",
      scope: "none",
    },
    credits: {
      source: "none",
      note: "Antigravity exposes no credit balance outside its CLI.",
    },
    tokens: { source: "local-turn-log", note: null },
    cost: {
      source: "estimate",
      note: `${ESTIMATE_FROM_TOKENS} Quota reported by Antigravity itself stays separate.`,
    },
  },
  kimi: {
    id: "kimi", label: "Kimi Code",
    quota: { source: "none", note: "No account quota source is available.", scope: "none" },
    credits: { source: "none", note: "No credit balance source is available." },
    tokens: { source: "local-turn-log", note: null },
    cost: { source: "none", note: "Pricing depends on the configured provider." },
  },
  commandcode: {
    id: "commandcode", label: "Command Code",
    quota: { source: "none", note: "No account quota source is available.", scope: "none" },
    credits: { source: "none", note: "No credit balance source is available." },
    tokens: { source: "local-turn-log", note: null },
    cost: { source: "none", note: "Pricing depends on the configured provider." },
  },
  alysis: {
    id: "alysis", label: "Alysis Code",
    quota: { source: "none", note: "No account quota source is available.", scope: "none" },
    credits: { source: "none", note: "No credit balance source is available." },
    tokens: { source: "local-turn-log", note: null },
    cost: { source: "none", note: "Pricing depends on the configured provider." },
  },
  stepcode: {
    id: "stepcode", label: "Step Code",
    quota: { source: "none", note: "No account quota source is available.", scope: "none" },
    credits: { source: "none", note: "No credit balance source is available." },
    tokens: { source: "local-turn-log", note: null },
    cost: { source: "none", note: "Pricing depends on the configured provider." },
  },
  codebuddy: {
    id: "codebuddy", label: "WorkBuddy Code",
    quota: { source: "none", note: "No account quota source is available.", scope: "none" },
    credits: { source: "none", note: "WorkBuddy reports credits spent per reply. The remaining balance is only on its website." },
    tokens: { source: "local-turn-log", note: null },
    cost: { source: "none", note: "Pricing depends on the configured provider." },
  },
  minimax: {
    id: "minimax", label: "MiniMax Code",
    quota: { source: "none", note: "No account quota source is available.", scope: "none" },
    credits: { source: "none", note: "No credit balance source is available." },
    tokens: { source: "local-turn-log", note: null },
    cost: { source: "none", note: "Pricing depends on the configured provider." },
  },
  devin: {
    id: "devin",
    label: "Devin",
    quota: { source: "provider-api", note: null, scope: "account" },
    credits: { source: "provider-api", note: null },
    tokens: { source: "local-turn-log", note: null },
    cost: {
      source: "none",
      note: "Devin does not expose per-token pricing.",
    },
  },
};

export function providerCapability(
  id: UsageProviderId,
): ProviderCapability {
  return PROVIDER_CAPABILITIES[id];
}

export function providerLabel(id: string): string {
  return PROVIDER_CAPABILITIES[id as UsageProviderId]?.label ?? id;
}

export function quotaCapableProviders(): ProviderCapability[] {
  return USAGE_PROVIDERS.map(providerCapability).filter(
    (entry) => entry.quota.source === "provider-api",
  );
}

export function providersWithoutQuota(): ProviderCapability[] {
  return USAGE_PROVIDERS.map(providerCapability).filter(
    (entry) => entry.quota.source === "none",
  );
}
