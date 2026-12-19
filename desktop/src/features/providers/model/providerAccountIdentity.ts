import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { loadRateLimits } from "./rateLimitsCache";
import { cachedDevinIdentity } from "./rateLimitsFetch";
import type {
  ProviderAccount,
  ProviderAccountProvider,
} from "./providerAccounts";

export type ProviderAccountIdentity = {
  email?: string | null;
  name?: string | null;
  plan?: string | null;
  organization?: string | null;
};

const IDENTITY_PROVIDERS: readonly ProviderAccountProvider[] = [
  "claude",
  "codex",
];

export function supportsAccountIdentity(
  provider: ProviderAccountProvider,
): boolean {
  return IDENTITY_PROVIDERS.includes(provider);
}

export async function readProviderAccountIdentity(
  provider: ProviderAccountProvider,
  accountId: string,
): Promise<ProviderAccountIdentity | null> {
  if (provider === "devin") {
    // EXTERNAL(Devin CLI): Devin CLI does not store account identity on disk; identity metadata
    // is only returned by its usage fetch.
    await loadRateLimits("devin", accountId);
    return cachedDevinIdentity();
  }
  if (!supportsAccountIdentity(provider)) return null;
  try {
    return await invoke<ProviderAccountIdentity | null>(
      "provider_account_identity",
      { provider, accountId },
    );
  } catch {
    return null;
  }
}

export function identityOrganizationTag(
  identity: ProviderAccountIdentity | null | undefined,
): string | null {
  const name = identity?.organization?.trim();
  if (!name) return null;
  return /['’]s Organization$/.test(name) ? "Personal" : name;
}

export function identityKey(account: ProviderAccount): string {
  return `${account.provider}:${account.id}`;
}

export function useProviderAccountIdentities(
  accounts: ProviderAccount[],
  refreshKey?: unknown,
): Record<string, ProviderAccountIdentity | null> {
  const [identities, setIdentities] = useState<
    Record<string, ProviderAccountIdentity | null>
  >({});
  const key = accounts.map(identityKey).join("|");

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      accounts.map(
        async (account) =>
          [
            identityKey(account),
            await readProviderAccountIdentity(account.provider, account.id),
          ] as const,
      ),
    ).then((entries) => {
      if (!cancelled) setIdentities(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, refreshKey]);

  return identities;
}
