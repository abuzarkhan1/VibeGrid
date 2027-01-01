// @vitest-environment happy-dom
import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { ask, open } from "@tauri-apps/plugin-dialog";
import { preloadSettingsPages, SettingsView } from "./SettingsView";
import { rememberNotificationProjects } from "../../notifications/model/notificationProjects";
import {
  SETTINGS_INDEX,
  SETTINGS_SECTIONS,
  type SettingsSectionId,
} from "../model/settings";
import {
  providerAccounts,
  saveProviderAccount,
} from "../../providers/model/providerAccounts";
import {
  clearCachedRateLimits,
  setCachedRateLimits,
} from "../../providers/model/rateLimitsCache";
import {
  HARNESSES,
  HARNESS_TITLE,
} from "../../sessions/model/session";
import { saveMaskEmails, saveShowRemainingUsage } from "../model/displayPrefs";
import { loadUsageBudget } from "../model/usageBudget";
import {
  createVibe,
  findVibe,
  vibeLook,
  updateVibe,
} from "../../vibes/model/vibe";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => undefined),
  convertFileSrc: (path: string) => path,
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMaximized: async () => false,
    onResized: async () => () => {},
  }),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(async () => true), open: vi.fn() }));
const updaterPlugin = vi.hoisted(() => ({
  check: vi.fn<() => Promise<{ version: string; body?: string } | null>>(
    async () => null,
  ),
}));
vi.mock("@tauri-apps/plugin-updater", () => updaterPlugin);

const diagnosticsActions = vi.hoisted(() => ({
  pickExportFolder: vi.fn(async (): Promise<string | null> => "/tmp/exports"),
  exportDiagnostics: vi.fn(
    async () => "/tmp/exports/diagnostics-1700000000000",
  ),
  recordDiagnostic: vi.fn(),
}));
vi.mock("../../../platform/tauri/diagnostics", () => diagnosticsActions);

const clipboardActions = vi.hoisted(() => ({
  copyText: vi.fn(async (text: string) => {
    await navigator.clipboard.writeText(text);
  }),
}));
vi.mock("../../../platform/tauri/clipboard", () => clipboardActions);
vi.mock("../../terminal/ui/TerminalView", () => ({
  TerminalView: () => null,
}));
vi.mock("./ExternalMcpSettings", () => ({
  ExternalMcpSettings: () => null,
}));
vi.mock("../../../integrations/harness/core/availability", () => ({
  isHarnessAvailable: (id: string) => id === "claude" || id === "cursor",
  hasProbedHarnessAvailability: () => true,
  getHarnessAvailabilitySnapshot: () => 0,
  subscribeHarnessAvailability: () => () => {},
  probeHarnessAvailability: async () => {},
  harnessUnavailableHint: () => "",
}));

let container: HTMLDivElement;
let root: Root;
let onSelectSection: ReturnType<typeof vi.fn>;

function mockLocalStorage() {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
    clear: () => data.clear(),
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
  });
}

async function render(
  section: SettingsSectionId,
  options: Partial<ComponentProps<typeof SettingsView>> = {},
) {
  await act(async () =>
    root.render(
      createElement(SettingsView, {
        section,
        cwd: "/repo",
        sessions: [],
        onClose: vi.fn(),
        onSelectSection,
        onOpenSession: vi.fn(),
        onArchiveSession: vi.fn(),
        onDeleteSession: vi.fn(),
        onOpenWhatsNew: vi.fn(),
        ...options,
      }),
    ),
  );
}

function renderedSettingIds(): string[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>("[data-setting-id]"),
    (node) => node.dataset.settingId!,
  );
}

beforeAll(async () => {
  await preloadSettingsPages();
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mockLocalStorage();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  onSelectSection = vi.fn();
  vi.mocked(invoke).mockReset().mockImplementation(async command =>
    command === "browser_vault_cookie_sources" || command.startsWith("usage_query_")
      ? []
      : command === "mobile_status"
        ? {
            enabled: false, port: 443, ports: [443], state: "disabled", problem: null,
            origin: null, hostName: "Desktop", inviteOpen: false, pending: null, devices: [],
            leases: [], previews: [], confirmations: [], signals: {}, audit: [], keepAwakeUntil: null,
          }
        : undefined);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  clearCachedRateLimits();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("reveals the target only after a cold Settings page mounts", async () => {
  vi.resetModules();
  const { SettingsView: ColdSettingsView } = await import("./SettingsView");
  const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
  act(() =>
    root.render(
      createElement(ColdSettingsView, {
        section: "appearance",
        anchor: "theme",
        cwd: "/repo",
        sessions: [],
        onClose: vi.fn(),
        onOpenSession: vi.fn(),
        onArchiveSession: vi.fn(),
        onDeleteSession: vi.fn(),
        onOpenWhatsNew: vi.fn(),
        onOpenFeedback: vi.fn(),
      }),
    ),
  );
  expect(container.querySelector("#setting-theme")).toBeNull();
  expect(scroll).not.toHaveBeenCalled();
  await act(async () => {
    await vi.waitFor(() => expect(container.querySelector("#setting-theme")).not.toBeNull());
  });
  expect(scroll).toHaveBeenCalledWith({ block: "center" });
  expect(scroll.mock.contexts).toContain(container.querySelector("#setting-theme"));
});

describe("settings pages", () => {
  it("focuses search on entry, contains Tab, and restores the opener on close", async () => {
    const opener = document.createElement("button");
    opener.textContent = "Open settings";
    document.body.append(opener);
    opener.focus();

    await render("general");
    const search = container.querySelector<HTMLInputElement>(
      '[aria-label="Search settings"]',
    )!;
    expect(document.activeElement).toBe(search);
    expect(opener.inert).toBe(true);
    act(() => {
      search.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }),
      );
    });
    expect(container.contains(document.activeElement)).toBe(true);

    await act(async () => root.render(null));
    expect(document.activeElement).toBe(opener);
    expect(opener.inert).toBe(false);
    opener.remove();
  });

  it("blurs account emails by default and hides them when settings reopen", async () => {
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      if (command === "provider_account_identity") {
        const { provider } = args as { provider: string };
        return { email: `${provider}@example.com`, plan: "Pro" };
      }
      return undefined;
    });
    await render("accounts");

    const emails = container.querySelectorAll<HTMLButtonElement>(
      '[aria-label="Reveal email"]',
    );
    expect(emails).toHaveLength(2);
    expect(
      [...emails].every((email) =>
        email.querySelector("span")?.className.includes("blur-[5px]"),
      ),
    ).toBe(true);
    expect(container.textContent).toContain("Pro");
    await act(async () => emails[0].click());
    expect(emails[0].getAttribute("aria-label")).toBe("Hide email");
    expect(emails[0].querySelector("span")?.className).not.toContain("blur");
    expect(emails[1].getAttribute("aria-label")).toBe("Reveal email");
    await act(async () => emails[0].click());
    expect(emails[0].getAttribute("aria-label")).toBe("Reveal email");

    await act(async () => emails[0].click());
    await render("general");
    await render("accounts");
    expect(container.querySelector('[aria-label="Hide email"]')).toBeNull();
    expect(
      container.querySelectorAll('[aria-label="Reveal email"]'),
    ).toHaveLength(2);
  });

  it("shows used usage and plain emails until the options are turned on", async () => {
    saveMaskEmails(false);
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === "provider_account_identity"
        ? { email: "user@example.com", plan: "Pro" }
        : undefined,
    );
    setCachedRateLimits("claude", "default", {
      provider: "claude",
      session: {
        usedPercent: 23,
        windowMinutes: 300,
        resetsAt: Date.now() + 3_600_000,
      },
      weekly: null,
      monthly: null,
      resetCredits: null,
      updatedAt: Date.now(),
      error: null,
      status: "ok",
    });

    await render("accounts");

    const used = container.querySelector('[aria-label="5h limit used"]');
    expect(used?.getAttribute("aria-valuenow")).toBe("23");
    expect(used?.querySelector("span")?.getAttribute("style")).toBe(
      "width: 23%;",
    );
    expect(container.textContent).toContain("user@example.com");
    expect(container.querySelector('[aria-label="Reveal email"]')).toBeNull();

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Show remaining usage"]',
        )!
        .click(),
    );
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Mask account emails"]')!
        .click(),
    );

    const remaining = container.querySelector(
      '[aria-label="5h limit remaining"]',
    );
    expect(remaining?.getAttribute("aria-valuenow")).toBe("77");
    expect(
      container.querySelectorAll('[aria-label="Reveal email"]').length,
    ).toBeGreaterThan(0);
  });

  it("keeps the usage budget alert off until enabled and stores the amount", async () => {
    await render("accounts");
    const budgetSwitch = () =>
      container.querySelector<HTMLButtonElement>(
        '[role="switch"][aria-label="Usage budget alert"]',
      )!;
    const amountInput = () =>
      container.querySelector<HTMLInputElement>(
        '[aria-label="Monthly usage budget in US dollars"]',
      );

    expect(budgetSwitch().getAttribute("aria-checked")).toBe("false");
    expect(amountInput()).toBeNull();

    await act(async () => budgetSwitch().click());
    expect(budgetSwitch().getAttribute("aria-checked")).toBe("true");
    const input = amountInput()!;
    expect(input.value).toBe("50");

    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "25.5");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      ),
    );

    expect(loadUsageBudget()).toEqual({
      enabled: true,
      monthlyBudgetUsd: 25.5,
    });

    await render("general");
    await render("accounts");
    expect(budgetSwitch().getAttribute("aria-checked")).toBe("true");
    expect(amountInput()!.value).toBe("25.5");
  });

  it("keeps the computer awake only when asked", async () => {
    await render("providers");
    const group = () =>
      container.querySelector<HTMLElement>(
        '[aria-label="Keep computer awake"]',
      )!;
    const option = (label: string) =>
      [...group().querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
        (radio) => radio.textContent === label,
      )!;

    expect(option("Off").getAttribute("aria-checked")).toBe("true");
    await act(async () => option("While agents run").click());
    expect(option("While agents run").getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(localStorage.getItem("vibegrid.keepAwake")).toBe("agent");

    await render("general");
    await render("providers");
    expect(option("While agents run").getAttribute("aria-checked")).toBe(
      "true",
    );
    await act(async () => option("Always").click());
    expect(localStorage.getItem("vibegrid.keepAwake")).toBe("always");
  });

  it("runs providers below the app until keep responsive is switched off", async () => {
    await render("providers");
    const toggle = () =>
      container.querySelector<HTMLButtonElement>(
        '[role="switch"][aria-label="Keep VibeGrid responsive"]',
      )!;

    expect(toggle().getAttribute("aria-checked")).toBe("true");
    await act(async () => toggle().click());
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem("vibegrid.keepResponsive")).toBe("0");

    await render("general");
    await render("providers");
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    await act(async () => toggle().click());
    expect(localStorage.getItem("vibegrid.keepResponsive")).toBe("1");
  });

  it("shows account usage bars as remaining capacity", async () => {
    saveShowRemainingUsage(true);
    setCachedRateLimits("claude", "default", {
      provider: "claude",
      session: {
        usedPercent: 23,
        windowMinutes: 300,
        resetsAt: Date.now() + 3_600_000,
      },
      weekly: null,
      monthly: null,
      resetCredits: null,
      updatedAt: Date.now(),
      error: null,
      status: "ok",
    });

    await render("accounts");

    const bar = container.querySelector('[aria-label="5h limit remaining"]');
    expect(bar?.getAttribute("aria-valuenow")).toBe("77");
    expect(bar?.querySelector("span")?.getAttribute("style")).toBe(
      "width: 77%;",
    );
    expect(bar?.parentElement?.textContent).toContain("77% left");
  });

  it("picks the Dock and taskbar artwork from the appearance page", async () => {
    await render("appearance");

    const tiles = [
      ...container.querySelectorAll<HTMLButtonElement>("[data-app-icon]"),
    ];
    expect(tiles.map((tile) => tile.dataset.appIcon)).toEqual([
      "midnight",
      "frost",
      "mono",
    ]);
    expect(tiles[2].getAttribute("aria-pressed")).toBe("true");
    expect(tiles[1].querySelector("img")?.getAttribute("src")).toBe(
      "/app-icons/frost.png",
    );

    await act(async () => tiles[1].click());
    expect(localStorage.getItem("vibegrid.appIcon")).toBe("frost");
    expect(tiles[1].getAttribute("aria-pressed")).toBe("true");
    expect(tiles[2].getAttribute("aria-pressed")).toBe("false");
    expect(invoke).toHaveBeenCalledWith("app_icon_set", { icon: "frost" });

    await render("appearance");
    expect(
      container
        .querySelector('[data-app-icon="frost"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
  });

  it("applies the picked accent color to the document", async () => {
    await render("appearance");

    const blue = container.querySelector<HTMLButtonElement>(
      '[aria-label="Blue"]',
    )!;
    expect(blue).not.toBeNull();
    await act(async () => blue.click());

    expect(localStorage.getItem("vibegrid.accentColor")).toBe("#4da3f5");
    expect(
      document.documentElement.classList.contains("has-user-accent"),
    ).toBe(true);
    expect(
      document.documentElement.style.getPropertyValue("--user-accent-color"),
    ).toBe("#4da3f5");
    expect(
      document.documentElement.style.getPropertyValue("--user-accent-foreground"),
    ).not.toBe("");
    expect(blue.getAttribute("aria-pressed")).toBe("true");

    document.documentElement.className = "";
    document.documentElement.removeAttribute("style");
  });

  it("keeps an imported wallpaper available when switching presets and clearing the selection", async () => {
    localStorage.setItem("vibegrid.colorScheme", "dark");
    await render("appearance");
    const find = (label: string) =>
      container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    const click = (label: string) => act(async () => find(label).click());
    const key = "vibegrid.darkBackgroundPath";
    await click("Blue hour");
    expect(find("Blue hour").getAttribute("aria-pressed")).toBe("true");
    await click("None");
    expect(document.documentElement.style.getPropertyValue("--gradient-intensity")).toBe("0");
    expect(find("None").getAttribute("aria-pressed")).toBe("true");
    await click("Blue hour");
    expect(document.documentElement.style.getPropertyValue("--gradient-intensity")).toBe("0.8");
    expect(find("Alpine moon")).toBeNull();
    await click("Aurora");
    expect(document.documentElement.style.getPropertyValue("--dark-home")).toBe("var(--sky-aurora)");
    expect(find("Keep the background in chats")).toBeNull();
    vi.mocked(open).mockResolvedValueOnce(null);
    await click("Import wallpaper");
    expect(find("Aurora").getAttribute("aria-pressed")).toBe("true");
    vi.mocked(open).mockResolvedValueOnce("/example.png");
    vi.mocked(invoke).mockResolvedValueOnce("/background.png");
    await click("Import wallpaper");
    expect(invoke).toHaveBeenCalledWith("save_chat_background", { sourcePath: "/example.png" });
    expect(localStorage.getItem(key)).toBe("/background.png");
    await click("Keep the background in chats");
    expect(localStorage.getItem("vibegrid.chatBackgroundScope")).toBe("empty");
    await click("Afterglow");
    await click("None");
    expect(localStorage.getItem(key)).toBe("");
    expect(invoke).not.toHaveBeenCalledWith("remove_chat_background");
    await render("providers");
    await render("appearance");
    await click("Imported wallpaper");
    expect(localStorage.getItem(key)).toBe("/background.png");
    await click("None");
  });

  it("shows background effects alongside the chat toggle when artwork is available", async () => {
    localStorage.setItem("vibegrid.chatBackgroundPath", "/app-data/backgrounds/chat-background.png");
    await render("appearance");
    const effect = container.querySelector("#new-thread-background-effect-dither")!;
    expect(container.querySelector('[aria-label="Keep the background in chats"]')).not.toBeNull();
    expect(effect).not.toBeNull();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false })),
    );
    await act(async () => (effect as HTMLButtonElement).click());
    expect(localStorage.getItem("vibegrid.newThreadBackgroundEffect")).toBe(
      "dither",
    );
    expect(effect.getAttribute("aria-checked")).toBe("true");
    expect(container.textContent).toContain(
      "Rebuilds the artwork with a dithered color palette.",
    );
  });

  it("previews and restores Haze with the existing empty-chat visibility", async () => {
    localStorage.setItem("vibegrid.chatBackgroundPath", "/background.png");
    localStorage.setItem("vibegrid.chatBackgroundEmptyOpacity", "0.4");
    await render("appearance");

    const option = container.querySelector<HTMLButtonElement>(
      "#new-thread-background-effect-gradient-blur",
    )!;
    expect(option.textContent).toBe("Haze");
    await act(async () => option.click());

    const preview = container.querySelector<HTMLElement>(
      ".gradient-blur-background",
    )!;
    expect(option.getAttribute("aria-checked")).toBe("true");
    expect(preview.style.opacity).toBe("0.4");
    expect(preview.querySelectorAll("span")).toHaveLength(2);
    expect(localStorage.getItem("vibegrid.newThreadBackgroundEffect")).toBe(
      "gradient-blur",
    );

    await render("providers");
    await render("appearance");
    expect(
      container
        .querySelector("#new-thread-background-effect-gradient-blur")
        ?.getAttribute("aria-checked"),
    ).toBe("true");
    expect(container.querySelector(".gradient-blur-background")).not.toBeNull();
  });

  it("manages named accounts independently for each supported provider", async () => {
    saveProviderAccount({
      id: "account-work",
      provider: "codex",
      label: "Wrk",
    });
    await render("accounts");

    expect(container.textContent).toContain("Claude Code");
    expect(container.textContent).toContain("Codex");
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Rename Default account"]',
        )!
        .click(),
    );
    const defaultInput = container.querySelector<HTMLInputElement>(
      '[aria-label="Rename Claude Code account"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(defaultInput, "Primary");
      defaultInput.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[type="submit"]')!
        .click(),
    );
    expect(providerAccounts("claude")[0]?.label).toBe("Primary");

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Rename Wrk"]')!
        .click(),
    );
    const input = container.querySelector<HTMLInputElement>(
      '[aria-label="Rename Codex account"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, "Work");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[type="submit"]')!
        .click(),
    );
    expect(providerAccounts("codex")[1]?.label).toBe("Work");

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Remove Work"]')!
        .click(),
    );
    expect(ask).toHaveBeenCalled();
    expect(invoke).toHaveBeenCalledWith("provider_account_remove", {
      provider: "codex",
      accountId: "account-work",
    });
    expect(providerAccounts("codex")).toHaveLength(1);
  });

  it("shows each profile's command and renames it with a portable alias", async () => {
    saveProviderAccount({
      id: "account-work",
      provider: "codex",
      label: "Work",
    });
    await render("accounts");
    expect(
      container.querySelector('[aria-label="Copy command codex-work"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[aria-label="Copy command claude"]'),
    ).toBeNull();

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Rename Work"]')!
        .click(),
    );
    const alias = container.querySelector<HTMLInputElement>(
      '[aria-label="Command alias (optional)"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(alias, "cwx");
      alias.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[type="submit"]')!
        .click(),
    );
    expect(providerAccounts("codex")[1]?.cliAlias).toBe("cwx");
    const command = container.querySelector<HTMLButtonElement>(
      '[aria-label="Copy command cwx"]',
    )!;
    expect(command.textContent).toContain("cwx");
    await act(async () => command.click());
    expect(await navigator.clipboard.readText()).toBe("cwx");
  });

  it("holds submit while a typed alias shadows a provider binary", async () => {
    saveProviderAccount({
      id: "account-work",
      provider: "codex",
      label: "Work",
    });
    await render("accounts");
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="Rename Work"]')!
        .click(),
    );
    const alias = container.querySelector<HTMLInputElement>(
      '[aria-label="Command alias (optional)"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(alias, "claude");
      alias.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const submit = container.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    expect(submit.disabled).toBe(true);
    expect(container.textContent).toContain("reserved");
  });

  it("adds an account once the terminal sign-in confirms", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "mobile_status")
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
      if (command === "provider_shims_sync") return [];
      if (command === "provider_auth_status") return "authenticated";
      return undefined;
    });
    await render("accounts");

    const add = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.includes("Add account"))!;
    await act(async () => add.click());
    const name = container.querySelector<HTMLInputElement>(
      '[aria-label="New Claude Code account"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(name, "Work");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[type="submit"]')!
        .click(),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(providerAccounts("claude")[1]?.label).toBe("Work");
    expect(document.body.textContent).not.toContain("Sign in to Claude Code");
    expect(
      vi
        .mocked(invoke)
        .mock.calls.filter(([command]) => command === "provider_shims_sync")
        .some(([, args]) =>
          (args as { accounts: { label: string }[] }).accounts.some(
            (account) => account.label === "Work",
          ),
        ),
    ).toBe(true);
  });

  it("leaves no account behind when the terminal sign-in is cancelled", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "mobile_status")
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
      if (command === "provider_shims_sync") return [];
      if (command === "provider_auth_status") return "unauthenticated";
      return undefined;
    });
    await render("accounts");

    const add = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.includes("Add account"))!;
    await act(async () => add.click());
    const name = container.querySelector<HTMLInputElement>(
      '[aria-label="New Claude Code account"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(name, "Work");
      name.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>('button[type="submit"]')!
        .click(),
    );
    const close = [
      ...document.querySelectorAll<HTMLButtonElement>("button"),
    ].find((button) => button.textContent?.includes("Close"))!;
    await act(async () => close.click());

    expect(providerAccounts("claude")).toHaveLength(1);
    expect(document.body.textContent).not.toContain("Sign in to Claude Code");
  });

  it("shows each account's sign-in state and refreshes it on demand", async () => {
    saveProviderAccount({
      id: "account-work",
      provider: "claude",
      label: "Work",
    });
    let state: "authenticated" | "unauthenticated" = "unauthenticated";
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "mobile_status")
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
      if (command === "provider_shims_sync") return [];
      if (command === "provider_auth_status") return state;
      return undefined;
    });
    await render("accounts");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    const chip = container.querySelector<HTMLButtonElement>(
      '[aria-label="Refresh sign-in status for Work"]',
    )!;
    expect(chip.textContent).toContain("Not signed in");

    state = "authenticated";
    await act(async () => chip.click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(
      container.querySelector(
        '[aria-label="Refresh sign-in status for Work"]',
      )?.textContent,
    ).toContain("Signed in");
  });

  it("lists the additional profile-backed providers with their own accounts", async () => {
    saveProviderAccount({
      id: "account-grok-work",
      provider: "grok",
      label: "Grok Work",
    });
    saveProviderAccount({
      id: "account-kimi-work",
      provider: "kimi",
      label: "Kimi Work",
    });
    await render("accounts");

    for (const title of [
      "Grok Build",
      "OpenCode",
      "Kimi Code",
      "MiniMax Code",
    ]) {
      expect(container.textContent).toContain(title);
    }
    expect(container.textContent).toContain("Grok Work");
    expect(container.textContent).toContain("Kimi Work");
    expect(providerAccounts("grok")[1]?.label).toBe("Grok Work");
    expect(providerAccounts("kimi")[1]?.label).toBe("Kimi Work");
    const addButtons = [
      ...container.querySelectorAll<HTMLButtonElement>("button"),
    ].filter((button) => button.textContent?.includes("Add account"));
    expect(addButtons).toHaveLength(6);
  });

  it("validates and stores Codex and OpenCode binary overrides", async () => {
    let failAutoCodex = false;
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const payload = args as { binaryPath?: string } | undefined;
      if (command === "harness_resolve_configured") {
        return { path: payload?.binaryPath };
      }
      if (command === "harness_resolve_codex") {
        if (failAutoCodex && payload?.binaryPath == null) {
          throw new Error("Codex auto-detection failed");
        }
        return { path: payload?.binaryPath ?? "/auto/codex" };
      }
      if (command === "harness_resolve_opencode") {
        return { path: payload?.binaryPath ?? "/auto/opencode" };
      }
      if (command === "harness_exec") {
        if (payload?.binaryPath === "/bad/codex") {
          throw new Error("Codex failed to start");
        }
        return payload?.binaryPath?.includes("opencode")
          ? "opencode 1.18.32"
          : "codex-cli 0.156.1";
      }
      return undefined;
    });
    await render("providers");

    const details = container.querySelector<HTMLButtonElement>(
      '[aria-label="Show Codex CLI details"]',
    )!;
    await act(async () => details.click());
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          '[aria-label="Open Codex CLI location"]',
        )!
        .click(),
    );
    expect(invoke).toHaveBeenCalledWith("reveal_path", {
      path: "/auto/codex",
    });

    const save = async (provider: "Codex" | "OpenCode", path: string) => {
      const id = `${provider.toLowerCase()}-binary-path`;
      if (!document.querySelector(`#${id}`)) {
        if (!document.querySelector(`[aria-label="Edit ${provider} CLI path"]`)) {
          await act(async () =>
            container
              .querySelector<HTMLButtonElement>(
                `[aria-label^="Show ${provider} CLI details"]`,
              )!
              .click(),
          );
        }
        await act(async () =>
          document
            .querySelector<HTMLButtonElement>(
              `[aria-label="Edit ${provider} CLI path"]`,
            )!
            .click(),
        );
      }
      const input = document.querySelector<HTMLInputElement>(`#${id}`)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )!.set!.call(input, path);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => input.closest("form")!.requestSubmit());
    };

    await save("Codex", "/opt/codex/bin/codex");
    await save("OpenCode", "/opt/opencode/bin/opencode");
    expect(
      JSON.parse(
        localStorage.getItem("vibegrid.providerBinaryPaths.v1") ?? "{}",
      ),
    ).toEqual({
      codex: "/opt/codex/bin/codex",
      opencode: "/opt/opencode/bin/opencode",
    });
    await act(async () => details.click());
    expect(document.body.textContent).toContain("/opt/codex/bin/codex");
    expect(document.body.textContent).toContain("codex-cli 0.156.1");
    expect(document.body.textContent).toContain("Restart required");
    await act(async () => details.click());
    const openCodeDetails = container.querySelector<HTMLButtonElement>(
      '[aria-label^="Show OpenCode CLI details"]',
    )!;
    await act(async () => openCodeDetails.click());
    expect(document.body.textContent).toContain("/opt/opencode/bin/opencode");
    expect(document.body.textContent).toContain("opencode 1.18.32");
    await act(async () => openCodeDetails.click());

    await save("Codex", "/bad/codex");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Codex failed to start",
    );
    expect(container.textContent).not.toContain("/opt/codex/bin/codex");
    expect(
      JSON.parse(
        localStorage.getItem("vibegrid.providerBinaryPaths.v1") ?? "{}",
      ).codex,
    ).toBe("/opt/codex/bin/codex");
    await act(async () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
        (button) => button.textContent === "Cancel",
      )!.click(),
    );
    expect(document.querySelector('[aria-label="Retry Codex configured path"]')).not.toBeNull();

    failAutoCodex = true;
    await save("Codex", "");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain(
      "Codex auto-detection failed",
    );
    expect(
      JSON.parse(
        localStorage.getItem("vibegrid.providerBinaryPaths.v1") ?? "{}",
      ).codex,
    ).toBe("/opt/codex/bin/codex");

    failAutoCodex = false;
    await save("Codex", "");
    expect(
      JSON.parse(
        localStorage.getItem("vibegrid.providerBinaryPaths.v1") ?? "{}",
      ).codex,
    ).toBeUndefined();
    await act(async () => details.click());
    expect(document.body.textContent).toContain("/auto/codex");
    expect(document.body.textContent).toContain("Auto-detected");
  });

  it("offers manual auto-detect retry when a CLI is missing", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "harness_resolve_codex") {
        throw new Error("Codex CLI not found");
      }
      return undefined;
    });
    await render("providers");
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Show Codex CLI details"]',
        )!
        .click(),
    );
    const retry = document.querySelector<HTMLButtonElement>(
      '[aria-label="Retry Codex auto-detect"]',
    )!;
    expect(retry).not.toBeNull();
    await act(async () => retry.click());
    expect(invoke).toHaveBeenCalledWith("harness_resolve_codex", undefined);
  });

  it("reopens, scrolls to, focuses and highlights the same project on a repeated notification settings request", async () => {
    vi.useFakeTimers();
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    rememberNotificationProjects([
      {
        id: "repository:github.com/work/app",
        name: "work/app",
        detail: "github.com",
        kind: "repository",
        paths: ["/repo"],
      },
    ]);
    const shortcut = {
      anchor: "project-notifications" as const,
      notificationProjectPath: "/repo",
      notificationSettingsRequest: 1,
    };
    await render("inbox", shortcut);
    const project = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Notification categories for work/app"]',
    )!;
    const card = project.closest("fieldset")!;
    const section = container.querySelector(
      '[data-setting-id="project-notifications"]',
    )!;
    const highlight = () => section.querySelector(".border-accent\\/60");
    expect(highlight()).not.toBeNull();
    expect(project.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(card);

    await act(async () => vi.advanceTimersByTimeAsync(1800));
    expect(highlight()).toBeNull();
    await act(async () => project.click());
    expect(project.getAttribute("aria-expanded")).toBe("false");
    const search = container.querySelector<HTMLInputElement>(
      '[aria-label="Search settings"]',
    )!;
    search.focus();
    expect(document.activeElement).toBe(search);
    scroll.mockClear();

    await render("inbox", { ...shortcut, notificationSettingsRequest: 2 });

    expect.soft(project.getAttribute("aria-expanded")).toBe("true");
    expect.soft(scroll).toHaveBeenCalledWith({ block: "nearest" });
    expect.soft(scroll.mock.contexts).toContain(card);
    expect.soft(document.activeElement === card).toBe(true);
    expect.soft(highlight()).not.toBeNull();

    await act(async () => vi.advanceTimersByTimeAsync(1800));
    expect(highlight()).toBeNull();
    expect(project.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(card);
  });

  it("clears the project shortcut highlight after 1.8 seconds while keeping its project open and focused", async () => {
    vi.useFakeTimers();
    rememberNotificationProjects([
      {
        id: "repository:github.com/work/app",
        name: "work/app",
        detail: "github.com",
        kind: "repository",
        paths: ["/repo"],
      },
    ]);
    await render("inbox", {
      anchor: "project-notifications",
      notificationProjectPath: "/repo",
    });
    const section = container.querySelector(
      '[data-setting-id="project-notifications"]',
    )!;
    const project = section.querySelector(
      'button[aria-label="Notification categories for work/app"]',
    )!;
    expect(section.querySelector(".border-accent\\/60")).not.toBeNull();
    expect(project.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(project.closest("fieldset"));

    await act(async () => vi.advanceTimersByTimeAsync(1800));

    expect(section.querySelector(".border-accent\\/60")).toBeNull();
    expect(project.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(project.closest("fieldset"));
  });

  it("gives every section a rail group", () => {
    const groups = new Set(SETTINGS_SECTIONS.map((section) => section.group));
    expect([...groups]).toEqual(["app", "agents", "workspace"]);
  });

  it("indexes each setting once", () => {
    const ids = SETTINGS_INDEX.map((entry) => entry.id);
    expect(ids).toEqual([...new Set(ids)]);
  });

  it("lets files open as normal top-bar tabs", async () => {
    await render("general");
    const control = container.querySelector<HTMLElement>(
      '[role="radiogroup"][aria-label="File tabs"]',
    )!;
    const [besideChat, topBar] = Array.from(
      control.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    );

    expect(besideChat?.getAttribute("aria-checked")).toBe("true");
    expect(topBar?.getAttribute("aria-checked")).toBe("false");

    await act(async () => topBar?.click());

    expect(topBar?.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("vibegrid.fileTabMode")).toBe("workspace");
  });

  it("allows disabling tab animations", async () => {
    await render("general");
    const control = container.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Tab animations"]',
    )!;

    expect(control.getAttribute("aria-checked")).toBe("true");
    await act(async () => control.click());
    expect(control.getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem("vibegrid.tabAnimationsEnabled")).toBe("0");
  });

  it("asks before resuming a cold, large conversation only when switched on", async () => {
    await render("chat");
    const control = container.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Ask before cold resume"]',
    )!;

    expect(control.getAttribute("aria-checked")).toBe("false");
    await act(async () => control.click());
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("vibegrid.coldResumeEnabled")).toBe("1");
  });

  it("keeps auto-compaction off until switched on in chat settings", async () => {
    await render("chat");
    const control = container.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="Auto-compact full conversations"]',
    )!;

    expect(control.getAttribute("aria-checked")).toBe("false");
    await act(async () => control.click());
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("vibegrid.autoCompactEnabled")).toBe("1");
  });

  it("defaults to the icon rail and lets users hide it", async () => {
    await render("appearance");
    let control = container.querySelector<HTMLElement>(
      '[role="radiogroup"][aria-label="Collapsed project rail"]',
    )!;
    let [iconRail, hidden] = Array.from(
      control.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    );

    expect(iconRail?.getAttribute("aria-checked")).toBe("true");
    expect(hidden?.getAttribute("aria-checked")).toBe("false");

    await act(async () => hidden?.click());

    expect(hidden?.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("vibegrid.collapsedProjectRailMode")).toBe(
      "hidden",
    );

    await act(async () => root.unmount());
    root = createRoot(container);
    await render("appearance");

    control = container.querySelector<HTMLElement>(
      '[role="radiogroup"][aria-label="Collapsed project rail"]',
    )!;
    [iconRail, hidden] = Array.from(
      control.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    );
    expect(iconRail?.getAttribute("aria-checked")).toBe("false");
    expect(hidden?.getAttribute("aria-checked")).toBe("true");
  });

  it("sets interface scale from a menu instead of a live slider", async () => {
    await render("appearance");
    const row = container.querySelector('[data-setting-id="interface-scale"]')!;
    expect(row.querySelector('input[type="range"]')).toBeNull();
    const trigger = row.querySelector<HTMLButtonElement>(
      '[aria-haspopup="listbox"]',
    )!;
    expect(trigger.getAttribute("aria-label")).toBe("Interface scale: 100%");

    await act(async () => trigger.click());
    const option = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ).find((node) => node.textContent?.includes("150%"));
    expect(option).toBeTruthy();
    await act(async () => option!.click());

    expect(localStorage.getItem("vibegrid.uiScale")).toBe("1.5");
    expect(trigger.getAttribute("aria-label")).toBe("Interface scale: 150%");
    document.documentElement.style.removeProperty("zoom");
  });

  it("offers three workspace densities and four live theme previews", async () => {
    await render("appearance");
    expect(container.querySelectorAll('[aria-label="Density"] [role="radio"]')).toHaveLength(3);
    expect(container.querySelectorAll(".theme-mini")).toHaveLength(4);
  });

  it("sets the conversation column width from presets", async () => {
    await render("appearance");
    const control = container.querySelector<HTMLElement>(
      '[role="radiogroup"][aria-label="Chat width"]',
    )!;
    const [standard, wide, full] = Array.from(
      control.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    );
    expect(wide?.getAttribute("aria-checked")).toBe("false");
    expect(standard?.getAttribute("aria-checked")).toBe("true");
    expect(
      document.documentElement.style.getPropertyValue(
        "--chat-column-max-width",
      ),
    ).toBe("");

    await act(async () => full?.click());

    expect(full?.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("vibegrid.chatWidth")).toBe("full");
    expect(
      document.documentElement.style.getPropertyValue(
        "--chat-column-max-width",
      ),
    ).toBe("100%");

    await act(async () => standard?.click());
    expect(
      document.documentElement.style.getPropertyValue(
        "--chat-column-max-width",
      ),
    ).toBe("46rem");
  });

  it("switches the interface face between system and Geist", async () => {
    await render("appearance");
    const control = container.querySelector<HTMLButtonElement>(
      '[role="switch"][aria-label="System UI font"]',
    )!;
    expect(control.getAttribute("aria-checked")).toBe("true");

    await act(async () => control.click());

    expect(control.getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem("vibegrid.uiFont")).toBe("geist");
    expect(
      document.documentElement.style.getPropertyValue("--font-sans"),
    ).toContain("Geist");

    await act(async () => control.click());
    expect(localStorage.getItem("vibegrid.uiFont")).toBe("system");
  });

  it("sets the conversation base font size", async () => {
    await render("appearance");
    const size = container.querySelector<HTMLInputElement>(
      'input[type="range"][aria-label="Base font size"]',
    )!;
    expect(size.value).toBe("13");

    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(size, "17");
      size.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(localStorage.getItem("vibegrid.baseFontSize")).toBe("17");
    const root = document.documentElement;
    expect(root.style.getPropertyValue("--base-font-size")).toBe("17px");
    expect(root.style.getPropertyValue("--base-line-height")).toBe("26px");
    expect(root.style.getPropertyValue("--markdown-font-size")).toBe("18px");
  });

  it("sets the terminal text size and family", async () => {
    await render("appearance");
    const size = container.querySelector<HTMLInputElement>(
      'input[type="range"][aria-label="Terminal font size"]',
    )!;
    expect(size.value).toBe("12");

    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(size, "16");
      size.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(localStorage.getItem("vibegrid.terminalFontSize")).toBe("16");

    const family = container.querySelector<HTMLInputElement>(
      'input[aria-label="Terminal font family"]',
    )!;
    expect(family.value).toBe("");

    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(family, "'Iosevka', monospace");
      family.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      family.focus();
      family.blur();
    });

    expect(localStorage.getItem("vibegrid.terminalFontFamily")).toBe(
      "'Iosevka', monospace",
    );

    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(family, "   ");
      family.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      family.focus();
      family.blur();
    });
    expect(localStorage.getItem("vibegrid.terminalFontFamily")).toBe("");
    expect(family.value).toBe("");
  });

  it("reports collapsed project rail changes to the app shell", async () => {
    const onCollapsedProjectRailModeChange = vi.fn();
    await render("appearance", {
      collapsedProjectRailMode: "compact",
      onCollapsedProjectRailModeChange,
    });
    const control = container.querySelector<HTMLElement>(
      '[role="radiogroup"][aria-label="Collapsed project rail"]',
    )!;
    const hidden =
      control.querySelectorAll<HTMLButtonElement>('[role="radio"]')[1];

    await act(async () => hidden?.click());

    expect(onCollapsedProjectRailModeChange).toHaveBeenCalledWith("hidden");
  });

  it("gives accounts their own page, away from the provider list", async () => {
    await render("accounts");
    expect(container.textContent).toContain("Every provider account this computer can run agents as");
    expect(container.querySelector('[data-setting-id="provider-accounts"]')).not.toBeNull();
    expect(
      container.querySelector('[data-setting-id="mask-emails"]'),
    ).not.toBeNull();

    await render("providers");
    expect(container.textContent).toContain("live on their own Accounts page");
    expect(container.querySelector('[data-setting-id="provider-accounts"]')).toBeNull();
    expect(container.querySelector('[data-setting-id="mask-emails"]')).toBeNull();
  });

  it.each(
    [...new Set(SETTINGS_INDEX.map((entry) => entry.section))].map(
      (section) => ({ section }),
    ),
  )(
    "renders every indexed setting on the $section page",
    async ({ section }) => {
          if (section === "appearance") localStorage.setItem("vibegrid.colorScheme", "dark");
      await render(section);
      const expected = SETTINGS_INDEX.filter(
        (entry) => entry.section === section,
      ).map((entry) => entry.id);
      await vi.waitFor(async () => {
        await act(async () => {});
        expect(renderedSettingIds().sort()).toEqual(expected.sort());
      });
    },
  );

  it("shows path details for every Agent CLI", async () => {
    await render("providers");
    expect(
      vi.mocked(invoke).mock.calls.some(([command]) => command === "harness_exec"),
    ).toBe(false);
    for (const harness of HARNESSES) {
      expect(
        container.querySelector(
          `[aria-label="Show ${HARNESS_TITLE[harness]} CLI details"]`,
        ),
      ).not.toBeNull();
    }
  });

  it("returns focus to the CLI trigger when the details popover closes", async () => {
    await render("providers");
    const trigger = container.querySelector<HTMLButtonElement>(
      '[aria-label="Show Codex CLI details"]',
    )!;
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await act(async () => trigger.click());
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps location failures separate from CLI check failures", async () => {
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "harness_resolve_codex") return { path: "/auto/codex" };
      if (command === "harness_exec") return "codex-cli 0.156.1";
      if (command === "reveal_path") throw new Error("File manager unavailable");
      return undefined;
    });
    await render("providers");
    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Show Codex CLI details"]',
        )!
        .click(),
    );
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>(
          '[aria-label="Open Codex CLI location"]',
        )!
        .click(),
    );
    expect(document.body.textContent).toContain(
      "Could not open the CLI location: File manager unavailable",
    );
  });

  it("renders content for every section, not just a header", async () => {
    for (const section of SETTINGS_SECTIONS.map((item) => item.id)) {
      await render(section);
      const body = document.body.textContent ?? "";
      expect(body.trim().length, `${section} rendered an empty page`).toBeGreaterThan(
        40,
      );
    }
  });

  it("only tags rows that search can find", async () => {
    for (const section of SETTINGS_SECTIONS.map((item) => item.id)) {
      if (section === "skills") continue;
      await render(section);
      for (const id of renderedSettingIds()) {
        expect(
          SETTINGS_INDEX.some((entry) => entry.id === id),
          `${section}: ${id}`,
        ).toBe(true);
      }
    }
  });

  it("renders a single page header and consistent group or surface structure on every section", async () => {
    const surfaceSections = new Set<SettingsSectionId>(["keybindings", "skills"]);
    for (const section of SETTINGS_SECTIONS.map((item) => item.id)) {
      await render(section);
      expect(
        container.querySelectorAll("h1"),
        `${section} should render exactly one PageHeader h1`,
      ).toHaveLength(1);
      if (surfaceSections.has(section)) {
        expect(
          container.querySelector(".settings-surface"),
          `${section} should render a themed .settings-surface`,
        ).not.toBeNull();
      } else if (section === "profile") {
        expect(container.querySelector(".usage-card")).not.toBeNull();
      } else {
        expect(
          container.querySelectorAll(".settings-group").length,
          `${section} should align inside .settings-group`,
        ).toBeGreaterThan(0);
      }
    }
  });
});

describe("settings search", () => {
  async function type(value: string) {
    const input = container.querySelector<HTMLInputElement>(
      '[aria-label="Search settings"]',
    )!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    return input;
  }

  function options(): HTMLButtonElement[] {
    return Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    );
  }

  it("finds a setting that lives on another page", async () => {
    await render("general");
    await type("prettier");
    expect(options().map((item) => item.textContent)).toEqual([
      "Format on saveChat",
    ]);

    await act(async () => options()[0]!.click());
    expect(onSelectSection).toHaveBeenCalledWith("chat");
  });

  it("finds and reveals project notifications separately from global notifications", async () => {
    await render("general");
    await type("project notifications");
    expect(options().map((item) => item.textContent)).toEqual([
      "Project notificationsInbox",
    ]);

    await act(async () => options()[0]!.click());
    expect(onSelectSection).toHaveBeenCalledWith("inbox");
    await render("inbox");
    const section = container.querySelector(
      '[data-setting-id="project-notifications"]',
    );
    expect(
      section?.querySelector('[aria-label="Project notifications"]'),
    ).not.toBeNull();
    expect(section?.querySelector(".border-accent\\/60")).not.toBeNull();
  });

  it("ranks a page against the settings that mention it", async () => {
    await render("general");
    await type("archive");
    expect(
      options().map((item) => item.querySelector("span")!.textContent),
    ).toEqual(["Archive", "Show archived in the sidebar"]);

    await type("notification");
    expect(
      options().map((item) => item.querySelector("span")!.textContent),
    ).toEqual([
      "Notifications",
      "Project notifications",
      "Claude Code hooks",
      "General",
      "Inbox",
    ]);
  });

  it("closes the results without touching the page when cleared", async () => {
    await render("general");
    const input = await type("sounds");
    expect(options().length).toBeGreaterThan(0);
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Clear settings search"]',
        )!
        .click();
    });
    expect(options()).toHaveLength(0);
    expect(input.value).toBe("");
    expect(onSelectSection).not.toHaveBeenCalled();
  });

  it("lists Escape stopping a session without a recorder", async () => {
    await render("keybindings");
    const row = [...container.querySelectorAll("span")].find(
      (span) => span.textContent === "Session: Stop",
    )?.parentElement;
    expect(row?.textContent).toContain("Esc");
    expect(
      container.querySelector('[aria-label="Change Session: Stop shortcut"]'),
    ).toBeNull();
  });

  it("records a custom keybinding from the key cell", async () => {
    await render("keybindings");
    const input = container.querySelector<HTMLInputElement>(
      '[aria-label="Change App: Search shortcut"]',
    )!;
    await act(async () => input.click());
    await act(async () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "KeyM",
          key: "m",
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );

    expect(localStorage.getItem("vibegrid.keybindingOverrides")).toBe(
      '{"App: Search":{"shortcut":"Control+Shift+KeyM"}}',
    );
    expect(input.value).toBe("Ctrl+Shift+M");
  });

  it("lets Tab leave the recorder and keeps Cmd+Delete recordable", async () => {
    await render("keybindings");
    const input = container.querySelector<HTMLInputElement>(
      '[aria-label="Change App: Search shortcut"]',
    )!;

    await act(async () => input.click());
    await act(async () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "Tab",
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(container.textContent).not.toContain("Del disables");

    await act(async () => input.click());
    await act(async () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "Delete",
          key: "Delete",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(localStorage.getItem("vibegrid.keybindingOverrides")).toBe(
      '{"App: Search":{"shortcut":"Command+Delete"}}',
    );
  });

  it("surfaces a storage failure instead of silently dropping the change", async () => {
    await render("keybindings");
    (
      localStorage as unknown as {
        setItem: (key: string, value: string) => void;
      }
    ).setItem = () => {
      throw new Error("quota exceeded");
    };
    const input = container.querySelector<HTMLInputElement>(
      '[aria-label="Change App: Search shortcut"]',
    )!;
    await act(async () => input.click());
    await act(async () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "KeyY",
          key: "y",
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );

    expect(container.textContent).toContain("Could not save shortcuts");
  });

  it("records an Alt shortcut on a keybinding row", async () => {
    await render("keybindings");
    const input = container.querySelector<HTMLInputElement>(
      '[aria-label="Change App: Search shortcut"]',
    )!;
    await act(async () => input.click());
    await act(async () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "KeyM",
          key: "m",
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );

    expect(localStorage.getItem("vibegrid.keybindingOverrides")).toBe(
      '{"App: Search":{"shortcut":"Option+KeyM"}}',
    );
    expect(input.value).toBe("Alt+M");
  });

  it("disables and restores an individual keybinding", async () => {
    await render("keybindings");
    const input = container.querySelector<HTMLInputElement>(
      '[aria-label="Change App: Search shortcut"]',
    )!;
    await act(async () => input.click());
    await act(async () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "Backspace",
          key: "Backspace",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );

    expect(localStorage.getItem("vibegrid.keybindingOverrides")).toBe(
      '{"App: Search":{"disabled":true}}',
    );
    expect(input.value).toBe("Disabled");

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Reset App: Search shortcut"]',
        )!
        .click(),
    );
    expect(localStorage.getItem("vibegrid.keybindingOverrides")).toBeNull();
  });

  it("rebinds, disables, and resets App: Ask About Screen via screen_ask_set_shortcut", async () => {
    await render("keybindings");
    const input = container.querySelector<HTMLInputElement>(
      '[aria-label="Change ask about screen shortcut"]',
    )!;
    expect(input).not.toBeNull();

    await act(async () => input.click());
    await act(async () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "KeyS",
          key: "s",
          altKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(invoke).toHaveBeenCalledWith("screen_ask_set_shortcut", {
      shortcut: "Option+Shift+KeyS",
    });
    expect(localStorage.getItem("vibegrid.screenAskShortcut")).toBe(
      "Option+Shift+KeyS",
    );

    await act(async () => input.click());
    await act(async () =>
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "Backspace",
          key: "Backspace",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    expect(invoke).toHaveBeenCalledWith("screen_ask_set_shortcut", {
      shortcut: null,
    });
    expect(input.value).toBe("Disabled");

    await act(async () =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Reset ask about screen shortcut"]',
        )!
        .click(),
    );
    expect(invoke).toHaveBeenCalledWith("screen_ask_set_shortcut", {
      shortcut: "Option+Shift+Space",
    });
    expect(localStorage.getItem("vibegrid.screenAskEnabled")).toBe("1");
  });

  it("reveals a setting on the current page", async () => {
    await render("general");
    await type("sounds");
    await act(async () => options()[0]!.click());
    expect(onSelectSection).not.toHaveBeenCalled();
    const row = container.querySelector('[data-setting-id="sounds"]')!;
    expect(row.className).toContain("bg-accent/10");
  });
});

describe("feedback", () => {
  it("offers a Share feedback row that opens the report dialog", async () => {
    const onOpenFeedback = vi.fn();
    await render("general", { onOpenFeedback } as never);

    const row = container.querySelector<HTMLElement>(
      '[data-setting-id="feedback"]',
    )!;
    expect(row.textContent).toContain("Send a bug report");

    const button = Array.from(row.querySelectorAll("button")).find(
      (node) => node.textContent?.trim() === "Share feedback",
    )!;
    await act(async () => button.click());

    expect(onOpenFeedback).toHaveBeenCalledTimes(1);
  });
});

describe("diagnostics", () => {
  beforeEach(() => {
    diagnosticsActions.pickExportFolder.mockReset().mockResolvedValue("/tmp/exports");
    diagnosticsActions.exportDiagnostics
      .mockReset()
      .mockResolvedValue("/tmp/exports/diagnostics-1700000000000");
    diagnosticsActions.recordDiagnostic.mockReset();
    clipboardActions.copyText.mockReset().mockResolvedValue(undefined);
  });

  function diagnosticsRow(): HTMLElement {
    return container.querySelector<HTMLElement>(
      '[data-setting-id="diagnostics"]',
    )!;
  }

  function rowButton(label: string): HTMLButtonElement | undefined {
    return Array.from(diagnosticsRow().querySelectorAll("button")).find(
      (node) => node.textContent?.trim() === label,
    );
  }

  it("writes a bundle to the picked folder and offers its path", async () => {
    localStorage.setItem("vibegrid.colorScheme", "dark");
    await render("general");

    await act(async () => rowButton("Export bundle")!.click());

    expect(diagnosticsActions.pickExportFolder).toHaveBeenCalledTimes(1);
    expect(diagnosticsActions.exportDiagnostics).toHaveBeenCalledWith(
      "/tmp/exports",
      { "vibegrid.colorScheme": "dark" },
    );
    expect(diagnosticsRow().textContent).toContain(
      "Exported to /tmp/exports/diagnostics-1700000000000",
    );

    await act(async () => rowButton("Copy path")!.click());
    expect(clipboardActions.copyText).toHaveBeenCalledWith(
      "/tmp/exports/diagnostics-1700000000000",
    );
  });

  it("does nothing when the folder picker is dismissed", async () => {
    diagnosticsActions.pickExportFolder.mockResolvedValueOnce(null);
    await render("general");

    await act(async () => rowButton("Export bundle")!.click());

    expect(diagnosticsActions.exportDiagnostics).not.toHaveBeenCalled();
    expect(diagnosticsRow().textContent).not.toContain("Exported to");
  });

  it("shows a failed export on the row", async () => {
    diagnosticsActions.exportDiagnostics.mockRejectedValueOnce(
      "Could not write to that folder.",
    );
    await render("general");

    await act(async () => rowButton("Export bundle")!.click());

    expect(diagnosticsRow().textContent).toContain(
      "Could not write to that folder.",
    );
    expect(rowButton("Copy path")).toBeUndefined();
  });
});

describe("general updates row", () => {
  it("renders Check for updates at the top of General settings and reports available updates", async () => {
    updaterPlugin.check.mockReset();
    updaterPlugin.check.mockResolvedValueOnce(null);
    await render("general");

    expect(renderedSettingIds()[0]).toBe("update");
    const updateRow = container.querySelector<HTMLElement>("#setting-update")!;
    expect(updateRow.textContent).toContain("Check for updates");

    const checkButton = () =>
      Array.from(updateRow.querySelectorAll<HTMLButtonElement>("button")).find(
        (button) => button.textContent?.includes("Check for updates"),
      );
    expect(checkButton()).toBeTruthy();

    await act(async () => {
      checkButton()!.click();
    });
    await vi.waitFor(() => {
      expect(updaterPlugin.check).toHaveBeenCalledTimes(1);
      expect(updateRow.textContent).toContain("You’re up to date.");
    });

    updaterPlugin.check.mockResolvedValueOnce({
      version: "0.17.9",
      body: "New release",
    });
    await act(async () => {
      checkButton()!.click();
    });
    await vi.waitFor(() => {
      expect(updaterPlugin.check).toHaveBeenCalledTimes(2);
      expect(updateRow.textContent).toContain("Version 0.17.9 is available.");
      expect(updateRow.textContent).toContain("Update to 0.17.9");
    });
  });
});

describe("providers scope inheritance", () => {
  async function selectScope(label: string) {
    const trigger = container.querySelector<HTMLButtonElement>(
      '[aria-label^="Provider defaults scope"]',
    )!;
    await act(async () => trigger.click());
    const option = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="option"]'),
    ).find((node) => node.textContent?.trim() === label);
    expect(option).toBeTruthy();
    await act(async () => option!.click());
  }

  it("inherits the global default provider and picker visibility in project scope", async () => {
    localStorage.setItem(
      "vibegrid.lastModel",
      JSON.stringify({ harness: "claude", model: "claude:opus-5" }),
    );
    localStorage.setItem(
      "vibegrid.hiddenPickerProviders",
      JSON.stringify(["cursor"]),
    );
    await render("providers");

    await selectScope("repo");

    const claudeRow = container
      .querySelector('[aria-label^="Claude Code model"]')!
      .closest(".settings-row")!;
    const claudeDefault = Array.from(
      claudeRow.querySelectorAll<HTMLButtonElement>("button"),
    ).find((node) => node.textContent?.trim() === "Default");
    expect(claudeDefault).toBeTruthy();

    expect(
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Show Claude Code in the model picker"]',
        )!
        .getAttribute("aria-checked"),
    ).toBe("true");
    const cursorToggle = container.querySelector<HTMLButtonElement>(
      '[aria-label="Show Cursor in the model picker"]',
    )!;
    expect(cursorToggle.getAttribute("aria-checked")).toBe("false");
    expect(cursorToggle.hasAttribute("disabled")).toBe(true);
    expect(cursorToggle.closest(".settings-row")?.textContent).toContain(
      "Hidden globally",
    );
  });
});
