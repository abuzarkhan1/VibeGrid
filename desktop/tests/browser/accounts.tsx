import { createRoot } from "react-dom/client";
import { ProviderAccountsSettings } from "../../src/features/providers/ui/ProviderAccountsSettings";
import { saveProviderAccount } from "../../src/features/providers/model/providerAccounts";
import { setCachedRateLimits } from "../../src/features/providers/model/rateLimitsCache";
import { unavailableRateLimits } from "../../src/features/providers/model/rateLimits";
import "../../src/styles/index.css";

// Exercises the real Accounts settings page against mocked Tauri commands so
// the added profile-backed providers, their terminal sign-in dialogs, and the
// absence of usage probes for providers without a usage reader stay isolated
// from the desktop host.
type InvokeCall = { command: string; args?: Record<string, unknown> };
const calls: InvokeCall[] = [];

saveProviderAccount({
  id: "account-grok-work",
  provider: "grok",
  label: "Grok Work",
});
saveProviderAccount({
  id: "account-oc-work",
  provider: "opencode",
  label: "OpenCode Work",
});
saveProviderAccount({
  id: "account-mm-work",
  provider: "minimax",
  label: "MiniMax Work",
});
// Kimi starts with only its default account so the spec can add a named one.

// Warm every readable account's usage cache so the page never starts a
// provider usage fetch during this UI test. Any fetch recorded below is then
// an unexpected probe (notably for grok, kimi, or minimax).
for (const [provider, accountId] of [
  ["claude", "default"],
  ["codex", "default"],
  ["devin", "default"],
  ["opencode", "default"],
  ["opencode", "account-oc-work"],
] as const) {
  setCachedRateLimits(
    provider,
    accountId,
    unavailableRateLimits(provider, `${provider} not signed in`),
  );
}

async function fixtureInvoke(
  command: string,
  args?: Record<string, unknown>,
): Promise<unknown> {
  calls.push({ command, args });
  if (command === "plugin:event|listen") return 0;
  if (command === "plugin:event|unlisten") return undefined;
  if (command === "plugin:event|emit") return undefined;
  if (command === "home_dir") return "/home/fixture";
  if (command === "provider_shims_sync") return [];
  if (command === "provider_account_identity") return null;
  if (command === "provider_auth_status") return "unauthenticated";
  if (command === "provider_account_remove") return undefined;
  if (
    command === "pty_spawn" ||
    command === "pty_write" ||
    command === "pty_resize" ||
    command === "pty_kill" ||
    command === "pty_detach"
  ) {
    return undefined;
  }
  if (command === "pty_status") return { foreground: null };
  if (command === "mobile_status") {
    return {
      enabled: false,
      listening: false,
      name: "Desktop",
      fingerprint: null,
      openRouter: true,
      remoteAddress: "",
      routerStatus: "Off",
      addresses: [],
      devices: [],
    };
  }
  throw new Error(`Unexpected fixture command: ${command}`);
}

Object.assign(window, {
  accountsCalls: calls,
  isTauri: true,
  __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  __TAURI_INTERNALS__: {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main" },
    },
    transformCallback: () => 0,
    invoke: fixtureInvoke,
  },
});

window.addEventListener("error", (event) => {
  const log = document.createElement("pre");
  log.style.cssText =
    "position:fixed;inset:0;z-index:99999;background:#222;color:#fff;padding:16px;overflow:auto";
  log.textContent = event.error?.stack ?? event.message;
  document.body.append(log);
});

createRoot(document.getElementById("root")!).render(
  <div className="h-full overflow-auto bg-background-base p-4">
    <ProviderAccountsSettings />
  </div>,
);
