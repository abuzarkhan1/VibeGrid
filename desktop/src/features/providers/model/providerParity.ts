import type { HarnessId } from "../../sessions/model/session";

/** Native adapters fork provider state; seeded forks start a fresh VibeGrid thread. */
export type ProviderForkMode = "native" | "seeded";

export type ProviderParity = {
  readonly forkMode: ProviderForkMode | null;
  readonly steering: boolean;
  readonly additionalFolders: boolean;
  readonly accounts: boolean;
  readonly accountProfiles: boolean;
};

/**
 * Product-level provider capabilities verified against the checked-in adapters,
 * spawn arguments, and account-profile paths. This describes local VibeGrid
 * support, not remote provider APIs or any particular installed CLI version.
 * providerParity.test.ts keeps the registry and model consumers from drifting.
 */
export const PROVIDER_PARITY = {
  claude: {
    forkMode: "seeded",
    steering: true,
    additionalFolders: true,
    accounts: true,
    accountProfiles: true,
  },
  codex: {
    forkMode: "native",
    steering: true,
    additionalFolders: true,
    accounts: true,
    accountProfiles: true,
  },
  // Cursor stores its session in the shared cursor-agent config/OS keychain
  // with no verified profile-directory override, so named accounts cannot
  // isolate credentials; only the default login is offered.
  cursor: {
    forkMode: "seeded",
    steering: true,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  grok: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: true,
    accountProfiles: true,
  },
  opencode: {
    forkMode: "native",
    steering: true,
    additionalFolders: false,
    accounts: true,
    accountProfiles: true,
  },
  pi: {
    forkMode: "native",
    steering: true,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  omp: {
    forkMode: "native",
    steering: true,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  fx: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  hermes: {
    forkMode: "seeded",
    steering: true,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  antigravity: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: true,
    accounts: false,
    accountProfiles: false,
  },
  devin: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: true,
    accountProfiles: false,
  },
  kimi: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: true,
    accountProfiles: true,
  },
  // Command Code keeps credentials in a shared home directory with no verified
  // profile-directory override, so multiple accounts cannot be isolated.
  commandcode: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  minimax: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: true,
    accountProfiles: true,
  },
} as const satisfies Record<HarnessId, ProviderParity>;

function parityFor(provider: string): ProviderParity | undefined {
  return PROVIDER_PARITY[provider as HarnessId];
}

export function providerForkMode(harness: HarnessId): ProviderForkMode | null {
  return parityFor(harness)?.forkMode ?? null;
}

/** Any session-level fork, including a transcript-seeded fork. */
export function providerSupportsFork(harness: HarnessId): boolean {
  return providerForkMode(harness) !== null;
}

/** Only adapters with a provider-native turn-fork primitive can satisfy this. */
export function providerSupportsNativeTurnFork(harness: HarnessId): boolean {
  return providerForkMode(harness) === "native";
}

export function providerSupportsSteering(harness: HarnessId): boolean {
  return parityFor(harness)?.steering === true;
}

/** Unknown or future provider strings remain unsupported until verified. */
export function providerSupportsAdditionalFolders(provider: string): boolean {
  return parityFor(provider)?.additionalFolders === true;
}

/** Provider-owned default login/account, whether or not named profiles exist. */
export function providerSupportsAccounts(harness: HarnessId): boolean {
  return parityFor(harness)?.accounts === true;
}

export function providerSupportsAccountProfiles(harness: HarnessId): boolean {
  return parityFor(harness)?.accountProfiles === true;
}

type ProvidersWith<Capability extends keyof ProviderParity> = {
  [
    Provider in HarnessId
  ]: (typeof PROVIDER_PARITY)[Provider][Capability] extends true
    ? Provider
    : never;
}[HarnessId];

// Ordered to match `accounts::PROVIDERS` in desktop/app/src/accounts.rs so the
// settings list, shim assignment and native account book agree. The parity
// test guards membership, order and the native roster.
export const PROVIDER_ACCOUNT_PROVIDERS = [
  "claude",
  "codex",
  "devin",
  "grok",
  "opencode",
  "kimi",
  "minimax",
] as const satisfies readonly ProvidersWith<"accounts">[];

export const PROVIDER_ACCOUNT_PROFILE_PROVIDERS = [
  "claude",
  "codex",
  "grok",
  "opencode",
  "kimi",
  "minimax",
] as const satisfies readonly ProvidersWith<"accountProfiles">[];
