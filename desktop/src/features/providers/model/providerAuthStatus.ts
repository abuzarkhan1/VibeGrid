import { invoke, isTauri } from "@tauri-apps/api/core";
import type { HarnessId } from "../../sessions/model/session";
import { DEFAULT_PROVIDER_ACCOUNT_ID } from "./providerAccounts";

/** What the provider CLI says about its own session. */
export type ProviderAuthState =
  | "authenticated"
  | "unauthenticated"
  | "unknown";

const STATUS_PROVIDERS: readonly HarnessId[] = ["claude", "codex"];

export function supportsAuthStatus(provider: HarnessId): boolean {
  return STATUS_PROVIDERS.includes(provider);
}

/**
 * Ask the host whether the CLI behind an account is signed in. Without a
 * status command, outside the desktop host, or on a host error the answer is
 * unknown — never signed out.
 */
export async function probeProviderAuthStatus(
  provider: HarnessId,
  accountId?: string,
): Promise<ProviderAuthState | null> {
  if (!isTauri() || !supportsAuthStatus(provider)) return null;
  try {
    const state = await invoke<string | null>("provider_auth_status", {
      provider,
      accountId:
        accountId && accountId !== DEFAULT_PROVIDER_ACCOUNT_ID
          ? accountId
          : null,
    });
    return state === "authenticated" ||
      state === "unauthenticated" ||
      state === "unknown"
      ? state
      : null;
  } catch {
    return null;
  }
}

const POLL_INTERVAL_MS = 2_000;
export const PROVIDER_AUTH_TIMEOUT_MS = 10 * 60_000;

type WatchOptions = {
  intervalMs?: number;
  timeoutMs?: number;
  probe?: (
    provider: HarnessId,
    accountId?: string,
  ) => Promise<ProviderAuthState | null>;
};

/**
 * Polls the account's CLI until it reports a sign-in or the time limit
 * passes. Returns the stop function; both callbacks fire at most once.
 */
export function watchProviderAuthStatus(
  provider: HarnessId,
  accountId: string | undefined,
  handlers: { onSignedIn: () => void; onTimeout: () => void },
  options: WatchOptions = {},
): () => void {
  const {
    intervalMs = POLL_INTERVAL_MS,
    timeoutMs = PROVIDER_AUTH_TIMEOUT_MS,
    probe = probeProviderAuthStatus,
  } = options;
  let stopped = false;
  let timer: number | null = null;
  let deadline: number | null = null;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer != null) window.clearTimeout(timer);
    if (deadline != null) window.clearTimeout(deadline);
  };
  deadline = window.setTimeout(() => {
    stop();
    handlers.onTimeout();
  }, timeoutMs);
  const poll = async () => {
    const state = await probe(provider, accountId);
    if (stopped) return;
    if (state === "authenticated") {
      stop();
      handlers.onSignedIn();
      return;
    }
    timer = window.setTimeout(() => void poll(), intervalMs);
  };
  void poll();
  return stop;
}
