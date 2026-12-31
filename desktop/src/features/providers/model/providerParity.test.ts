import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  projectFoldersSessionIssue,
  providerTakesExtraFolders,
} from "../../projects/model/projectFolders";
import {
  harnessForkMode,
  harnessSupportsFork,
} from "../../sessions/model/fork";
import { HARNESSES, type HarnessId } from "../../sessions/model/session";
import * as registry from "../../../integrations/harness/core/registry";
import { registerBuiltinHarnesses } from "../../../integrations/harness/core/register";
import {
  PROVIDER_ACCOUNT_PROFILE_PROVIDERS,
  PROVIDER_ACCOUNT_PROVIDERS,
  supportsAccountProfiles,
  supportsProviderAccounts,
} from "./providerAccounts";
import {
  PROVIDER_PARITY,
  providerForkMode,
  providerSupportsAccountProfiles,
  providerSupportsAccounts,
  providerSupportsAdditionalFolders,
  providerSupportsFork,
  providerSupportsNativeTurnFork,
  providerSupportsSteering,
} from "./providerParity";

const EXPECTED_PARITY = {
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
  kimi: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: true,
    accountProfiles: true,
  },
  commandcode: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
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
  minimax: {
    forkMode: "seeded",
    steering: true,
    additionalFolders: false,
    accounts: true,
    accountProfiles: true,
  },
  alysis: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  stepcode: {
    forkMode: "seeded",
    steering: false,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
  codebuddy: {
    forkMode: "seeded",
    steering: true,
    additionalFolders: false,
    accounts: false,
    accountProfiles: false,
  },
} as const;

describe("canonical provider parity", () => {
  it("covers exactly the known harnesses with the verified capability matrix", () => {
    expect(Object.keys(PROVIDER_PARITY)).toEqual([...HARNESSES]);
    expect(PROVIDER_PARITY).toEqual(EXPECTED_PARITY);
  });

  it("distinguishes any supported fork from an adapter-native turn fork", () => {
    for (const id of HARNESSES) {
      const expected = EXPECTED_PARITY[id];
      expect(providerForkMode(id), id).toBe(expected.forkMode);
      expect(providerSupportsFork(id), id).toBe(expected.forkMode !== null);
      expect(providerSupportsNativeTurnFork(id), id).toBe(
        expected.forkMode === "native",
      );
    }
  });

  it("reports the local steering matrix", () => {
    for (const id of HARNESSES) {
      expect(providerSupportsSteering(id), id).toBe(
        EXPECTED_PARITY[id].steering,
      );
    }
  });

  it("grants additional folders to Claude, Codex and Antigravity", () => {
    for (const id of HARNESSES) {
      expect(providerSupportsAdditionalFolders(id), id).toBe(
        EXPECTED_PARITY[id].additionalFolders,
      );
    }
    expect(providerSupportsAdditionalFolders("unknown-provider")).toBe(false);
  });

  it("separates provider-owned accounts from isolated named profiles", () => {
    for (const id of HARNESSES) {
      expect(providerSupportsAccounts(id), id).toBe(
        EXPECTED_PARITY[id].accounts,
      );
      expect(providerSupportsAccountProfiles(id), id).toBe(
        EXPECTED_PARITY[id].accountProfiles,
      );
    }
  });
});

describe("provider parity drift", () => {
  it("keeps session fork helpers aligned with the canonical matrix", () => {
    for (const id of HARNESSES) {
      expect(harnessForkMode(id), id).toBe(EXPECTED_PARITY[id].forkMode);
      expect(harnessSupportsFork(id), id).toBe(
        EXPECTED_PARITY[id].forkMode !== null,
      );
    }
  });

  it("keeps extra-folder capability and refusal aligned with the canonical matrix", () => {
    for (const id of HARNESSES) {
      const supported = EXPECTED_PARITY[id].additionalFolders;
      expect(providerTakesExtraFolders(id), id).toBe(supported);
      expect(projectFoldersSessionIssue({ provider: id }), id).toEqual(
        supported ? null : expect.any(String),
      );
    }
    expect(providerTakesExtraFolders("unknown-provider")).toBe(false);
  });

  it("keeps account and named-profile consumers aligned with the canonical matrix", () => {
    expect(PROVIDER_ACCOUNT_PROVIDERS).toEqual([
      "claude",
      "codex",
      "devin",
      "grok",
      "opencode",
      "kimi",
      "minimax",
    ]);
    expect(PROVIDER_ACCOUNT_PROFILE_PROVIDERS).toEqual([
      "claude",
      "codex",
      "grok",
      "opencode",
      "kimi",
      "minimax",
    ]);
    for (const id of HARNESSES) {
      expect(supportsProviderAccounts(id), id).toBe(
        EXPECTED_PARITY[id].accounts,
      );
      expect(supportsAccountProfiles(id), id).toBe(
        EXPECTED_PARITY[id].accountProfiles,
      );
    }
  });

  it("keeps the TS account rosters aligned with the native account providers", () => {
    const source = readFileSync(
      fileURLToPath(new URL("../../../../app/src/accounts.rs", import.meta.url)),
      "utf8",
    );
    const providersBlock =
      /pub const PROVIDERS: \[Kind; \d+\] = \[([\s\S]*?)\];/.exec(source)?.[1];
    expect(providersBlock).toBeTruthy();
    const nativeProviders = [...providersBlock!.matchAll(/Kind::(\w+)/g)].map(
      (match) => match[1].toLowerCase(),
    );
    expect(nativeProviders).toEqual([...PROVIDER_ACCOUNT_PROVIDERS]);

    const profilesBlock =
      /pub fn supports_profiles\(kind: Kind\) -> bool \{([\s\S]*?)\n\}/.exec(
        source,
      )?.[1];
    expect(profilesBlock).toBeTruthy();
    const nativeProfiles = [...profilesBlock!.matchAll(/Kind::(\w+)/g)]
      .map((match) => match[1].toLowerCase())
      .sort();
    expect(nativeProfiles).toEqual(
      [...PROVIDER_ACCOUNT_PROFILE_PROVIDERS].sort(),
    );
  });

  it("keeps adapter-native forking distinct from seeded session forks", () => {
    registerBuiltinHarnesses();

    for (const id of HARNESSES) {
      const native = EXPECTED_PARITY[id].forkMode === "native";
      expect(registry.canForkHarnessFromTurnNatively(id), id).toBe(native);
      expect(registry.getHarness(id)?.forkFromTurn != null, id).toBe(native);
      expect(providerSupportsFork(id), id).toBe(
        EXPECTED_PARITY[id].forkMode !== null,
      );
    }
  });

  it("keeps registered steering behavior aligned with the canonical matrix", () => {
    registerBuiltinHarnesses();

    for (const id of HARNESSES) {
      expect(registry.getHarness(id)?.canSteer !== false, id).toBe(
        EXPECTED_PARITY[id].steering,
      );
      expect(registry.canSteerHarness(id), id).toBe(
        EXPECTED_PARITY[id].steering,
      );
    }
  });
});
