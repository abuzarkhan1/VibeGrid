// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  saveProviderAccount,
  selectProviderAccount,
} from "./providerAccounts";
import { useProviderPlugins } from "./useProviderPlugins";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

let container: HTMLDivElement;
let root: Root;
let latest: ReturnType<typeof useProviderPlugins>;

function Probe({
  cwd,
  refreshToken,
}: {
  cwd: string;
  refreshToken: number;
}) {
  latest = useProviderPlugins(cwd, refreshToken);
  return null;
}

async function render(cwd = "/workspace") {
  await act(async () => {
    root.render(createElement(Probe, { cwd, refreshToken: 0 }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  vi.mocked(invoke).mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("useProviderPlugins", () => {
  it("reads each provider's selected project account and preserves triple identity", async () => {
    saveProviderAccount({
      provider: "claude",
      id: "account-claude-work",
      label: "Claude work",
    });
    saveProviderAccount({
      provider: "codex",
      id: "account-codex-personal",
      label: "Codex personal",
    });
    selectProviderAccount("claude", "/workspace", "account-claude-work");
    selectProviderAccount("codex", "/workspace", "account-codex-personal");
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      expect(command).toBe("provider_plugins_list");
      const { provider, accountId, account_id } = args as {
        provider: string;
        accountId?: string;
        account_id?: string;
      };
      expect(accountId ?? account_id).not.toBeUndefined();
      return [
        {
          id: "shared@team",
          name: "Shared plugin",
          description: null,
          marketplace: "team",
        },
      ];
    });

    await render();

    expect(vi.mocked(invoke)).toHaveBeenCalledWith("provider_plugins_list", {
      provider: "claude",
      accountId: "account-claude-work",
    });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("provider_plugins_list", {
      provider: "codex",
      accountId: "account-codex-personal",
    });
    expect(latest.loading).toBe(false);
    expect(latest.errors).toEqual([]);
    expect(latest.plugins).toEqual([
      expect.objectContaining({
        provider: "claude",
        accountId: "account-claude-work",
        id: "shared@team",
      }),
      expect.objectContaining({
        provider: "codex",
        accountId: "account-codex-personal",
        id: "shared@team",
      }),
    ]);
  });

  it("re-reads discovery when the selected account changes", async () => {
    saveProviderAccount({
      provider: "claude",
      id: "account-work",
      label: "Work",
    });
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const { accountId } = args as { accountId?: string };
      return [
        {
          id: accountId === "account-work" ? "work@team" : "personal@team",
          name: accountId === "account-work" ? "Work plugin" : "Personal plugin",
        },
      ];
    });
    await render();
    expect(latest.plugins[0]).toMatchObject({
      provider: "claude",
      accountId: "default",
      id: "personal@team",
    });

    await act(async () => {
      selectProviderAccount("claude", "/workspace", "account-work");
    });

    expect(vi.mocked(invoke)).toHaveBeenCalledWith("provider_plugins_list", {
      provider: "claude",
      accountId: "account-work",
    });
    expect(latest.plugins[0]).toMatchObject({
      provider: "claude",
      accountId: "account-work",
      id: "work@team",
    });
  });
});
