// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PluginLibrary } from "./PluginLibrary";
import {
  saveProviderAccount,
  selectProviderAccount,
} from "../../providers/model/providerAccounts";
import {
  loadPluginPolicy,
  PLUGIN_POLICY_KEY,
} from "../../providers/model/pluginPolicy";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

let container: HTMLDivElement;
let root: Root;

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(cwd = "/workspace") {
  await act(async () => root.render(createElement(PluginLibrary, { cwd })));
  await flush();
}

function control<T extends Element>(label: string): T {
  const found = container.querySelector<T>(`[aria-label="${label}"]`);
  expect(found, `Control: ${label}`).not.toBeNull();
  return found!;
}

async function setTrust(label: string, trust: string) {
  const select = control<HTMLSelectElement>(label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLSelectElement.prototype,
      "value",
    )!.set!.call(select, trust);
    select.dispatchEvent(new Event("change", { bubbles: true }));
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

describe("PluginLibrary", () => {
  it("lists installed plugins from every supporting provider", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      expect(command).toBe("provider_plugins_list");
      const provider = (args as { provider: string }).provider;
      if (provider === "claude") {
        return [
          {
            id: "reminders@team",
            name: "reminders",
            description: "Reminder helpers",
            marketplace: "team",
          },
        ];
      }
      if (provider === "codex") {
        return [
          {
            id: "pdf@local",
            name: "pdf-tools",
            description: null,
            marketplace: "local",
          },
        ];
      }
      throw new Error(`Unexpected provider: ${provider}`);
    });
    await render();
    const text = container.textContent ?? "";
    expect(text).toContain("reminders");
    expect(text).toContain("Reminder helpers");
    expect(text).toContain("pdf-tools");
    expect(text).toContain("Claude Code");
    expect(text).toContain("Codex");
    expect(text).toContain("team");
    expect(text).toContain("2 plugins");
  });

  it("filters by name, marketplace and description", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command !== "provider_plugins_list") throw new Error(command);
      const provider = (args as { provider: string }).provider;
      return [
        { id: "reminders@team", name: "reminders", description: "Reminder helpers", marketplace: "team" },
        { id: "pdf@local", name: "pdf-tools", description: null, marketplace: "local" },
      ].map((row) => (provider === "claude" && row.name === "pdf-tools" ? null : row))
        .filter((row) => row !== null);
    });
    await render();
    const input = container.querySelector<HTMLInputElement>(
      'input[aria-label="Filter plugins"]',
    );
    expect(input).not.toBeNull();
    const setValue = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!;
    await act(async () => {
      setValue.call(input, "local");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("pdf-tools");
    expect(container.textContent).not.toContain("reminders");
    await act(async () => {
      setValue.call(input, "kubernetes");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("No matching plugins");
  });

  it("says when nothing is installed and names the install command", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    await render();
    const text = container.textContent ?? "";
    expect(text).toContain("No plugins installed.");
    expect(text).toContain("claude plugin install");
    expect(text).toContain("codex plugin add");
  });

  it("keeps the other provider's list when one fails", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command !== "provider_plugins_list") throw new Error(command);
      const provider = (args as { provider: string }).provider;
      if (provider === "claude") throw new Error("claude is not installed");
      return [
        { id: "pdf@local", name: "pdf-tools", description: null, marketplace: "local" },
      ];
    });
    await render();
    expect(container.textContent).toContain("pdf-tools");
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Could not read Claude Code plugins");
    expect(alert?.textContent).toContain("claude is not installed");
  });

  it("re-asks the providers when refresh is pressed", async () => {
    let calls = 0;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command !== "provider_plugins_list") throw new Error(command);
      calls += 1;
      return [];
    });
    await render();
    expect(calls).toBe(2);
    const refresh = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button"),
    ).find((button) => button.getAttribute("aria-label") === "Refresh plugins");
    expect(refresh).toBeDefined();
    await act(async () => refresh!.click());
    await flush();
    expect(calls).toBe(4);
  });

  it("shows selected account labels and unique controls for provider, account, and plugin", async () => {
    saveProviderAccount({
      provider: "claude",
      id: "account-work",
      label: "Claude work",
    });
    saveProviderAccount({
      provider: "codex",
      id: "account-personal",
      label: "Codex personal",
    });
    selectProviderAccount("claude", "/workspace", "account-work");
    selectProviderAccount("codex", "/workspace", "account-personal");
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const { provider } = args as { provider: string };
      return [
        { id: "shared@team", name: "Shared plugin" },
        { id: `${provider}-only@team`, name: `${provider} only` },
      ];
    });

    await render();

    expect(container.textContent).toContain("Claude work");
    expect(container.textContent).toContain("Codex personal");
    expect(
      control<HTMLSelectElement>(
        "Trust Claude Code Claude work plugin shared@team",
      ).value,
    ).toBe("unknown");
    expect(
      control<HTMLSelectElement>(
        "Trust Codex Codex personal plugin shared@team",
      ).value,
    ).toBe("unknown");
    expect(
      control<HTMLButtonElement>(
        "Enable Claude Code Claude work plugin shared@team",
      ),
    ).not.toBeNull();
    expect(
      control<HTMLButtonElement>(
        "Enable Codex Codex personal plugin shared@team",
      ),
    ).not.toBeNull();
  });

  it("defaults to unknown and disabled, persists trust and enabled, and disables on revocation", async () => {
    vi.mocked(invoke).mockResolvedValue([
      { id: "shared@team", name: "Shared plugin" },
    ]);
    await render();
    const trust = control<HTMLSelectElement>(
      "Trust Claude Code Default account plugin shared@team",
    );
    const enabled = control<HTMLButtonElement>(
      "Enable Claude Code Default account plugin shared@team",
    );
    expect(trust.value).toBe("unknown");
    expect(enabled.getAttribute("aria-checked")).toBe("false");
    expect(enabled.disabled).toBe(true);

    await setTrust(trust.getAttribute("aria-label")!, "trusted");
    expect(enabled.disabled).toBe(false);
    await act(async () => enabled.click());
    expect(enabled.getAttribute("aria-checked")).toBe("true");
    expect(loadPluginPolicy()).toEqual({
      entries: [
        {
          provider: "claude",
          accountId: "default",
          pluginId: "shared@team",
          trust: "trusted",
          enabled: true,
        },
      ],
      invalid: false,
    });

    await setTrust(trust.getAttribute("aria-label")!, "blocked");
    expect(enabled.disabled).toBe(true);
    expect(enabled.getAttribute("aria-checked")).toBe("false");
    expect(loadPluginPolicy().entries[0]).toMatchObject({
      trust: "blocked",
      enabled: false,
    });
  });

  it("fails closed with a readable alert when stored policy is malformed", async () => {
    localStorage.setItem(PLUGIN_POLICY_KEY, "{not json");
    vi.mocked(invoke).mockResolvedValue([
      { id: "shared@team", name: "Shared plugin" },
    ]);
    await render();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Local plugin policy is malformed");
    expect(alert?.textContent).toContain("disabled");
    expect(
      control<HTMLSelectElement>(
        "Trust Claude Code Default account plugin shared@team",
      ).disabled,
    ).toBe(true);
    expect(
      control<HTMLButtonElement>(
        "Enable Claude Code Default account plugin shared@team",
      ).disabled,
    ).toBe(true);
  });

  it("labels Codex preferences as catalog-only and never presents discovery as verified or sandboxed", async () => {
    vi.mocked(invoke).mockImplementation(async (_command, args) => {
      const { provider } = args as { provider: string };
      return provider === "codex"
        ? [{ id: "shared@team", name: "Shared plugin" }]
        : [];
    });
    await render();

    const text = (container.textContent ?? "").toLowerCase();
    expect(text).toContain("provider-controlled");
    expect(text).toContain("catalog-only");
    expect(text).toContain("does not verify signatures or sandbox plugins");
    expect(text).toContain("not provider execution");
    expect(text).not.toContain("signature-verified");
    expect(text).not.toContain("sandboxed plugins");
    expect(
      vi.mocked(invoke).mock.calls.every(
        ([command]) => command === "provider_plugins_list",
      ),
    ).toBe(true);
  });
});
