// FILE: ProviderAccountsSettings.tsx
// Purpose: Every provider account this computer can run agents as: add, rename,
//          sign in, set the command alias and watch its usage. Moved out of the
//          settings view so Accounts can have its own page.
// Layer: Providers UI
// Exports: ProviderAccountsSettings

import { useEffect, useState, type FormEvent } from "react";
import {
  Loader,
  Pencil,
  Plus,
  Terminal,
  Trash2,
} from "../../../shared/ui/icons";
import { ask } from "@tauri-apps/plugin-dialog";
import { HARNESS_TITLE } from "../../sessions/model/session";
import { Group } from "../../settings/ui/settingsPrimitives";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import {
  DEFAULT_PROVIDER_ACCOUNT_ID,
  PROVIDER_ACCOUNT_PROVIDERS,
  newProviderAccount,
  providerAccounts,
  removeProviderAccount,
  renameProviderAccount,
  saveProviderAccount,
  subscribeProviderAccounts,
  supportsAccountProfiles,
  type ProviderAccount,
  type ProviderAccountProvider,
} from "../model/providerAccounts";
import {
  accountCommands,
  normalizeCliAlias,
  providerCommandName,
} from "../model/providerCliProfiles";
import { loginHarness } from "../../../integrations/harness/core/auth";
import { syncProviderShims } from "../model/providerShims";
import { removeProviderAccountCredentials } from "../model/providerAccountCredentials";
import { clearCachedRateLimits } from "../model/rateLimitsCache";
import {
  identityKey,
  identityOrganizationTag,
  useProviderAccountIdentities,
} from "../model/providerAccountIdentity";
import {
  accountStatus,
  accountUsageKey,
  useProviderAccountUsage,
} from "../model/accountUsage";
import { supportsRateLimitUsage } from "../model/rateLimits";
import { copyText } from "../../../platform/tauri/clipboard";
import { SignInTerminalDialog } from "../../settings/ui/SignInTerminalDialog";
import {
  AccountStatusLabel,
  AccountUsageMeters,
  AccountUsageRefresh,
} from "./ProviderAccountUsage";
import { ProviderAccountSubtitle } from "./ProviderAccountSubtitle";
import {
  probeProviderAuthStatus,
  supportsAuthStatus,
  type ProviderAuthState,
} from "../model/providerAuthStatus";

/**
 * Accounts live on their own page, so this is the whole body of it: one group
 * per provider, each listing that provider's accounts.
 */

type AccountEditor = {
  provider: ProviderAccountProvider;
  accountId?: string;
  label: string;
  alias: string;
};

function aliasProblem(value: string): string | null {
  if (!value.trim()) return null;
  return normalizeCliAlias(value)
    ? null
    : "That command is reserved or not portable.";
}

export function ProviderAccountsSettings() {
  const [version, setVersion] = useState(0);
  const [editor, setEditor] = useState<AccountEditor | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signIn, setSignIn] = useState<{
    provider: ProviderAccountProvider;
    account: ProviderAccount;
    command: string;
  } | null>(null);
  const { states: authStates, refresh: refreshAuthStates } =
    useProviderAuthStates(version);

  useEffect(
    () => subscribeProviderAccounts(() => setVersion((value) => value + 1)),
    [],
  );

  const startAdd = (provider: ProviderAccountProvider) => {
    setError(null);
    setEditor({ provider, label: "", alias: "" });
  };

  const startRename = (account: ProviderAccount) => {
    setError(null);
    setEditor({
      provider: account.provider,
      accountId: account.id,
      label: account.label,
      alias: account.cliAlias ?? "",
    });
  };

  const submitEditor = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editor || !editor.label.trim() || aliasProblem(editor.alias)) return;
    if (working) return;
    const key = editor.accountId
      ? `rename:${editor.provider}:${editor.accountId}`
      : `add:${editor.provider}`;
    setWorking(key);
    setError(null);
    try {
      if (editor.accountId) {
        renameProviderAccount(
          editor.provider,
          editor.accountId,
          editor.label,
          editor.alias,
        );
        setEditor(null);
      } else {
        const account = newProviderAccount(editor.provider, editor.label);
        const pending = {
          ...account,
          cliAlias: editor.alias.trim() || undefined,
        };
        if (supportsAccountProfiles(editor.provider)) {
          // The login must run under the profile's own shim, so the command
          // exists before the terminal dialog starts it.
          const command = accountCommands([
            ...PROVIDER_ACCOUNT_PROVIDERS.flatMap(providerAccounts),
            pending,
          ]).get(account.id);
          await syncProviderShims([pending]);
          setEditor(null);
          setSignIn({
            provider: editor.provider,
            account: pending,
            command: command ?? account.id,
          });
        } else {
          await loginHarness(editor.provider, account.id);
          saveProviderAccount(pending);
          setEditor(null);
        }
      }
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not save this account",
      );
    } finally {
      setWorking(null);
    }
  };

  const closeSignIn = () => {
    setSignIn(null);
    // Drop the pending account's shim; the account was never saved.
    void syncProviderShims();
  };

  const completeSignIn = () => {
    if (!signIn) return;
    saveProviderAccount(signIn.account);
    setSignIn(null);
  };

  const removeAccount = async (account: ProviderAccount) => {
    if (account.isDefault || working) return;
    const confirmed = await ask(
      `Remove “${account.label}”? Its stored credentials will be deleted and any running turns for this account will stop. Existing conversations stay in history, but cannot continue until you switch accounts.`,
      {
        title: `Remove ${HARNESS_TITLE[account.provider]} account`,
        kind: "warning",
        okLabel: "Remove account",
        cancelLabel: "Cancel",
      },
    );
    if (!confirmed) return;
    const key = `remove:${account.provider}:${account.id}`;
    setWorking(key);
    setError(null);
    try {
      await removeProviderAccountCredentials(account.provider, account.id);
      removeProviderAccount(account.provider, account.id);
      if (supportsRateLimitUsage(account.provider)) {
        clearCachedRateLimits(account.provider, account.id);
      }
      if (
        editor?.provider === account.provider &&
        editor.accountId === account.id
      ) {
        setEditor(null);
      }
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Could not remove this account",
      );
    } finally {
      setWorking(null);
    }
  };

  const allAccounts = PROVIDER_ACCOUNT_PROVIDERS.flatMap(providerAccounts);
  const identities = useProviderAccountIdentities(allAccounts, version);
  const usage = useProviderAccountUsage(version);
  // The host assigns commands across every profile at once, so aliases that
  // repeat between providers gain suffixes here too.
  const commands = accountCommands(allAccounts);

  return (
    <Group
      id="provider-accounts"
      title="Accounts"
      description="Separate sign-ins for providers that support profiles."
      action={<AccountUsageRefresh usage={usage} />}
    >
      {PROVIDER_ACCOUNT_PROVIDERS.map((provider) => {
        const accounts = providerAccounts(provider);
        const adding = editor?.provider === provider && !editor.accountId;
        const readsUsage = supportsRateLimitUsage(provider);
        return (
          <div
            key={provider}
            data-provider-account-group={provider}
            className="border-b border-content/5 last:border-b-0"
          >
            <div className="flex items-center gap-4 px-4 py-3.5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-content/[0.05] ring-1 ring-inset ring-content/[0.06]">
                  <HarnessIcon harness={provider} className="size-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-content">
                    {HARNESS_TITLE[provider]}
                  </div>
                  <div className="mt-0.5 text-[11px] text-content-muted">
                    {accounts.length}{" "}
                    {accounts.length === 1 ? "account" : "accounts"}
                  </div>
                </div>
              </div>
              {supportsAccountProfiles(provider) ? (
                <button
                  type="button"
                  disabled={Boolean(working)}
                  onClick={() => startAdd(provider)}
                  className="flex shrink-0 items-center gap-1.5 rounded-md border border-content/10 px-2.5 py-1 text-[12px] text-content/70 transition-[background-color,color,border-color,transform] duration-150 hover:bg-content/10 hover:text-content active:scale-[0.97] disabled:cursor-default disabled:opacity-40"
                >
                  <Plus className="size-3.5" strokeWidth={1.75} aria-hidden />
                  Add account
                </button>
              ) : null}
            </div>
            <div className="border-t border-content/5 bg-content/[0.015] pl-10">
              {accounts.map((account) => {
                const editing =
                  editor?.provider === provider &&
                  editor.accountId === account.id;
                const removing = working === `remove:${provider}:${account.id}`;
                const identity = identities[identityKey(account)];
                const orgTag = identityOrganizationTag(identity);
                const limits = usage.usage[accountUsageKey(account)];
                const command = commands.get(account.id);
                const authState = authStates[identityKey(account)];
                return editing ? (
                  <ProviderAccountEditor
                    key={account.id}
                    editor={editor}
                    working={Boolean(working)}
                    onChange={(patch) =>
                      setEditor((current) =>
                        current ? { ...current, ...patch } : current,
                      )
                    }
                    onCancel={() => setEditor(null)}
                    onSubmit={submitEditor}
                  />
                ) : (
                  <div
                    key={account.id}
                    className="flex h-12 items-center gap-3 border-b border-content/5 px-4 py-2 last:border-b-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-[12px] text-content/85">
                          {account.label}
                        </span>
                        {orgTag ? (
                          <span className="max-w-[8rem] shrink-0 truncate rounded bg-content/[0.07] px-1 text-[9px] leading-4 text-content-muted">
                            {orgTag}
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex min-w-0 items-center gap-2.5 text-[10px]">
                        {readsUsage ? (
                          <AccountStatusLabel
                            status={accountStatus(limits, usage.now)}
                            className="shrink-0"
                          />
                        ) : null}
                        {authState != null ? (
                          <button
                            type="button"
                            title="Refresh sign-in status"
                            aria-label={`Refresh sign-in status for ${account.label}`}
                            onClick={() => refreshAuthStates(account)}
                            className={`shrink-0 transition-colors duration-150 hover:text-content ${
                              authState === "authenticated"
                                ? "text-state-done"
                                : authState === "unauthenticated"
                                  ? "text-state-danger"
                                  : "text-content/40"
                            }`}
                          >
                            {authState === "authenticated"
                              ? "Signed in"
                              : authState === "unauthenticated"
                                ? "Not signed in"
                                : "Unknown"}
                          </button>
                        ) : null}
                        <ProviderAccountSubtitle
                          identity={identity}
                          fallback={
                            account.isDefault
                              ? "Provider CLI profile"
                              : "Isolated profile"
                          }
                          className="truncate text-content/30"
                        />
                      </div>
                    </div>
                    {command ? (
                      <button
                        type="button"
                        title="Copy command"
                        aria-label={`Copy command ${command}`}
                        onClick={() => void copyText(command)}
                        className="flex h-6 max-w-[11rem] shrink-0 items-center gap-1.5 rounded-md border border-content/10 px-2 font-mono text-[10.5px] text-content-muted transition-[background-color,color,border-color,transform] duration-150 hover:bg-content/10 hover:text-content active:scale-[0.97]"
                      >
                        <Terminal
                          className="size-3 shrink-0"
                          strokeWidth={1.75}
                          aria-hidden
                        />
                        <span className="truncate">{command}</span>
                      </button>
                    ) : null}
                    {readsUsage ? (
                      <AccountUsageMeters limits={limits} now={usage.now} />
                    ) : null}
                    <div className="flex w-24 shrink-0 items-center justify-end gap-1">
                      {account.isDefault ? (
                        <span className="mr-1 text-[10px] font-medium uppercase tracking-wide text-content-muted">
                          Default
                        </span>
                      ) : null}
                      <button
                        type="button"
                        disabled={Boolean(working)}
                        aria-label={`Rename ${account.label}`}
                        title="Rename account"
                        onClick={() => startRename(account)}
                        className="grid size-7 place-items-center rounded-md text-content/40 transition-[background-color,color,border-color,transform] duration-150 hover:bg-content/10 hover:text-content active:scale-[0.96] disabled:opacity-35"
                      >
                        <Pencil className="size-3.5" strokeWidth={1.75} />
                      </button>
                      {!account.isDefault ? (
                        <button
                          type="button"
                          disabled={Boolean(working)}
                          aria-label={`Remove ${account.label}`}
                          title="Remove account"
                          onClick={() => void removeAccount(account)}
                          className="grid size-7 place-items-center rounded-md text-content/35 transition-[background-color,color,border-color,transform] duration-150 hover:bg-state-danger/10 hover:text-state-danger active:scale-[0.96] disabled:opacity-35"
                        >
                          {removing ? (
                            <Loader className="size-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="size-3.5" strokeWidth={1.75} />
                          )}
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
              {adding && editor ? (
                <ProviderAccountEditor
                  editor={editor}
                  working={Boolean(working)}
                  onChange={(patch) =>
                    setEditor((current) =>
                      current ? { ...current, ...patch } : current,
                    )
                  }
                  onCancel={() => setEditor(null)}
                  onSubmit={submitEditor}
                />
              ) : null}
            </div>
          </div>
        );
      })}
      {error ? (
        <p
          className="border-t border-content/5 px-4 py-2.5 text-[11px] leading-4 text-state-danger"
          role="alert"
        >
          {error}
        </p>
      ) : null}
      {signIn ? (
        <SignInTerminalDialog
          provider={signIn.provider}
          accountId={signIn.account.id}
          label={signIn.account.label}
          command={signIn.command}
          onCancel={closeSignIn}
          onSignedIn={completeSignIn}
        />
      ) : null}
    </Group>
  );
}

/** Probes each profile-backed account's CLI for its current sign-in state. */
function useProviderAuthStates(version: number) {
  const [states, setStates] = useState<
    Record<string, ProviderAuthState | null>
  >({});
  useEffect(() => {
    let cancelled = false;
    const accounts = PROVIDER_ACCOUNT_PROVIDERS.flatMap(
      providerAccounts,
    ).filter((account) => supportsAuthStatus(account.provider));
    for (const account of accounts) {
      void probeProviderAuthStatus(account.provider, account.id).then(
        (state) => {
          if (!cancelled) {
            setStates((current) => ({
              ...current,
              [identityKey(account)]: state,
            }));
          }
        },
      );
    }
    return () => {
      cancelled = true;
    };
  }, [version]);
  const refresh = (account: ProviderAccount) => {
    void probeProviderAuthStatus(account.provider, account.id).then((state) =>
      setStates((current) => ({
        ...current,
        [identityKey(account)]: state,
      })),
    );
  };
  return { states, refresh };
}

function ProviderAccountEditor({
  editor,
  working,
  onChange,
  onCancel,
  onSubmit,
}: {
  editor: AccountEditor;
  working: boolean;
  onChange: (patch: Partial<AccountEditor>) => void;
  onCancel: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const adding = !editor.accountId;
  // The default account keeps its provider binary, so it has no command.
  const showsAlias = editor.accountId !== DEFAULT_PROVIDER_ACCOUNT_ID;
  const problem = aliasProblem(editor.alias);
  const preview = providerCommandName(
    editor.provider,
    editor.label || "Profile",
    editor.accountId ?? "account",
    undefined,
  );
  return (
    <form
      className="border-b border-content/5 px-4 py-2 last:border-b-0"
      onSubmit={onSubmit}
    >
      <div
        data-provider-account-editor-field
        className="flex items-center pr-1 h-8 min-w-0 flex-1 overflow-hidden rounded-md border border-content/10 bg-content/[0.04] focus-within:border-content/20"
      >
        <label className="h-full min-w-0 flex-1">
          <span className="sr-only">Account name</span>
          <input
            autoFocus
            type="text"
            maxLength={48}
            value={editor.label}
            disabled={working}
            placeholder="Work or Personal"
            aria-label={`${adding ? "New" : "Rename"} ${HARNESS_TITLE[editor.provider]} account`}
            onChange={(event) => onChange({ label: event.target.value })}
            className="h-full w-full bg-transparent px-2.5 text-[12px] text-content outline-none placeholder:text-content-muted disabled:opacity-50"
          />
        </label>
        {showsAlias ? (
          <>
            <div className="mx-1 h-4 w-px shrink-0 bg-content/10" aria-hidden />
            <label className="h-full w-24 shrink-0">
              <span className="sr-only">Command alias</span>
              <input
                type="text"
                maxLength={64}
                value={editor.alias}
                disabled={working}
                placeholder={preview}
                aria-label="Command alias (optional)"
                onChange={(event) => onChange({ alias: event.target.value })}
                className="h-full w-full bg-transparent px-1.5 font-mono text-[11px] text-content outline-none placeholder:text-content-muted disabled:opacity-50"
              />
            </label>
          </>
        ) : null}
        <button
          type="button"
          disabled={working}
          onClick={onCancel}
          className="flex h-6 shrink-0 items-center rounded-sm bg-content/[0.05] px-2.5 text-[11px] text-content-muted transition-[background-color,color,border-color,transform] duration-150 hover:bg-content/10 hover:text-content active:scale-[0.97] disabled:opacity-40"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={working || !editor.label.trim() || Boolean(problem)}
          className="ml-1 flex h-6 shrink-0 items-center gap-1.5 rounded-sm bg-content px-2.5 text-[11px] font-medium text-background-base transition-[background-color,color,border-color,transform] duration-150 hover:bg-content/85 active:scale-[0.97] disabled:cursor-default disabled:opacity-40"
        >
          {working ? <Loader className="size-3 animate-spin" /> : null}
          {adding
            ? working
              ? supportsAccountProfiles(editor.provider)
                ? "Opening terminal…"
                : "Waiting for browser…"
              : "Sign in and add"
            : "Save"}
        </button>
      </div>
      {problem ? (
        <p
          className="mt-1.5 px-1 text-[10px] leading-4 text-state-danger"
          role="alert"
        >
          {problem}
        </p>
      ) : null}
    </form>
  );
}
