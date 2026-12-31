import type { HarnessId } from "../../sessions/model/session";

export type ProviderForkMode = "native" | "seeded";

export type ProviderParity = {
  readonly forkMode: ProviderForkMode | null;
  readonly steering: boolean;
  readonly additionalFolders: boolean;
  readonly accounts: boolean;
  readonly accountProfiles: boolean;
};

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
  // EXTERNAL(Cursor CLI): Cursor stores its session in the shared cursor-agent config and OS
  // keychain without a verified profile-directory override, preventing isolated named accounts.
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
  // EXTERNAL(Command Code CLI): Command Code stores credentials in a shared home directory
  // without a verified profile-directory override, preventing isolated multi-account profiles.
  commandcode: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  minimax: {
    forkMode: "seeded",
    steering: true,
    additionalFolders: false,
    accounts: true,
    accountProfiles: true,
  },
  // EXTERNAL(Alysis Code): `alysis acp` has no mid-turn steer method and no verified
  // profile-directory override, so steering and isolated accounts are off.
  alysis: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  // EXTERNAL(Step Code): `step --mode acp` has no mid-turn steer method and rejects
  // `additionalDirectories`, and `step login` stores one shared credential.
  stepcode: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  // EXTERNAL(WorkBuddy Code): `codebuddy --acp` accepts `session/steer`, and keeps one shared
  // sign-in under `~/.codebuddy` with no verified per-account override.
  codebuddy: {
    forkMode: "seeded",
    steering: true,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
} as const satisfies Record<HarnessId, ProviderParity>;

function parityFor(provider: string): ProviderParity | undefined {
  return PROVIDER_PARITY[provider as HarnessId];
}

export function providerForkMode(harness: HarnessId): ProviderForkMode | null {
  return parityFor(harness)?.forkMode ?? null;
}

export function providerSupportsFork(harness: HarnessId): boolean {
  return providerForkMode(harness) !== null;
}

export function providerSupportsNativeTurnFork(harness: HarnessId): boolean {
  return providerForkMode(harness) === "native";
}

export function providerSupportsSteering(harness: HarnessId): boolean {
  return parityFor(harness)?.steering === true;
}

export function providerSupportsAdditionalFolders(provider: string): boolean {
  return parityFor(provider)?.additionalFolders === true;
}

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
