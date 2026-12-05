// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BrowserVaultPage } from "./BrowserVaultPage";
import type {
  CookieSourceEntry,
  VaultSnapshot,
} from "../../../platform/tauri/browserVault";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));

let container: HTMLDivElement;
let root: Root;

function snapshot(
  overrides: Partial<VaultSnapshot> = {},
): VaultSnapshot {
  return {
    protection: { configured: false, locked: false, osProtected: true },
    settings: { offerSave: false, autosave: false },
    logins: [
      {
        id: "login-1",
        origin: "https://github.com",
        username: "ada",
        label: "GitHub",
        createdAt: 1,
        updatedAt: 2,
      },
    ],
    ready: true,
    ...overrides,
  };
}

beforeEach(() => {
  const storage = new Map<string, string>([["vibegrid.sounds", "0"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  invoke.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  container.remove();
  vi.unstubAllGlobals();
});

async function renderPage() {
  await act(async () => root.render(createElement(BrowserVaultPage)));
}

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find(
    (candidate) =>
      candidate.textContent?.trim() === label ||
      candidate.getAttribute("aria-label") === label,
  );
  if (!found) throw new Error(`no button named ${label}`);
  return found;
}

function buttons(label: string): HTMLButtonElement[] {
  return [...container.querySelectorAll("button")].filter(
    (candidate) => candidate.textContent?.trim() === label,
  );
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function commandCalls(command: string): unknown[] {
  return invoke.mock.calls
    .filter(([name]) => name === command)
    .map(([, args]) => args);
}

describe("saved logins", () => {
  it("lists the site, username, and label", async () => {
    invoke.mockImplementation(async (command: string) =>
      command === "browser_vault_cookie_sources" ? [] : snapshot(),
    );
    await renderPage();

    expect(container.textContent).toContain("github.com");
    expect(container.textContent).toContain("ada");
    expect(container.textContent).toContain("GitHub");
  });

  it("reveals a password and drops it when the window ends", async () => {
    vi.useFakeTimers();
    invoke.mockImplementation(async (command: string) =>
      command === "browser_vault_status"
        ? snapshot()
        : command === "browser_vault_cookie_sources"
          ? []
          : { password: "correct-horse", expiresAt: Date.now() + 20_000 },
    );
    await renderPage();

    await act(async () => button("Show").click());
    expect(commandCalls("browser_vault_reveal")).toEqual([
      { id: "login-1", masterPassword: null },
    ]);
    expect(container.textContent).toContain("correct-horse");
    expect(container.textContent).toContain("20s");

    await act(async () => {
      vi.advanceTimersByTime(20_500);
    });
    expect(container.textContent).not.toContain("correct-horse");
    expect(button("Show")).toBeTruthy();
  });

  it("asks for the master password before revealing on a protected vault", async () => {
    invoke.mockImplementation(async (command: string) =>
      command === "browser_vault_status"
        ? snapshot({
            protection: { configured: true, locked: false, osProtected: true },
          })
        : command === "browser_vault_cookie_sources"
          ? []
          : { password: "correct-horse", expiresAt: Date.now() + 20_000 },
    );
    await renderPage();

    await act(async () => button("Show").click());
    expect(commandCalls("browser_vault_reveal")).toEqual([]);
    const master = container.querySelector<HTMLInputElement>(
      'input[aria-label="Master password"]',
    )!;
    expect(master).not.toBeNull();

    await act(async () => type(master, "twelve-chars-long-password"));
    await act(async () => button("Show password").click());
    expect(commandCalls("browser_vault_reveal")).toEqual([
      { id: "login-1", masterPassword: "twelve-chars-long-password" },
    ]);
    expect(container.textContent).toContain("correct-horse");
  });

  it("removes a login only after a second press", async () => {
    invoke.mockImplementation(async (command: string) =>
      command === "browser_vault_status"
        ? snapshot()
        : command === "browser_vault_cookie_sources"
          ? []
          : snapshot({ logins: [] }),
    );
    await renderPage();

    await act(async () => button("Remove").click());
    expect(commandCalls("browser_vault_remove_login")).toEqual([]);
    expect(container.textContent).toContain("Remove login?");

    await act(async () => button("Remove login").click());
    expect(commandCalls("browser_vault_remove_login")).toEqual([
      { id: "login-1" },
    ]);
    expect(container.textContent).toContain("No saved logins yet.");
  });

  it("locks the vault and hides the list", async () => {
    invoke.mockImplementation(async (command: string) =>
      command === "browser_vault_status"
        ? snapshot({
            protection: { configured: true, locked: false, osProtected: true },
          })
        : command === "browser_vault_cookie_sources"
          ? []
          : snapshot({
              protection: { configured: true, locked: true, osProtected: true },
              logins: [],
            }),
    );
    await renderPage();

    await act(async () => button("Lock now").click());
    expect(commandCalls("browser_vault_lock")).toEqual([undefined]);
    expect(container.textContent).toContain(
      "Unlock the vault to see saved logins.",
    );
    expect(
      container.querySelector('input[aria-label="Master password"]'),
    ).not.toBeNull();
  });
});

describe("save settings", () => {
  it("turns the offer on and keeps autosave subordinate to it", async () => {
    invoke.mockImplementation(async (command: string, args) =>
      command === "browser_vault_status"
        ? snapshot()
        : command === "browser_vault_cookie_sources"
          ? []
          : snapshot({ settings: (args as { settings: VaultSnapshot["settings"] }).settings }),
    );
    await renderPage();

    await act(async () => button("Offer to save logins").click());
    expect(commandCalls("browser_vault_configure")).toEqual([
      { settings: { offerSave: true, autosave: false } },
    ]);
    expect(button("Offer to save logins").getAttribute("aria-checked")).toBe(
      "true",
    );

    await act(async () => button("Save logins without asking").click());
    expect(commandCalls("browser_vault_configure")).toEqual([
      { settings: { offerSave: true, autosave: false } },
      { settings: { offerSave: true, autosave: true } },
    ]);
  });
});

describe("master password", () => {
  it("requires twelve characters and a matching confirmation", async () => {
    invoke.mockImplementation(async (command: string) =>
      command === "browser_vault_status"
        ? snapshot()
        : command === "browser_vault_cookie_sources"
          ? []
          : snapshot({
              protection: { configured: true, locked: false, osProtected: true },
            }),
    );
    await renderPage();

    await act(async () => button("Set master password").click());
    const inputs = [
      ...container.querySelectorAll<HTMLInputElement>(
        'input[aria-label="New master password"], input[aria-label="Confirm master password"]',
      ),
    ];
    expect(inputs).toHaveLength(2);

    await act(async () => type(inputs[0], "short"));
    await act(async () => type(inputs[1], "short"));
    expect(button("Save master password").disabled).toBe(true);

    await act(async () => type(inputs[0], "twelve-chars-long-password"));
    await act(async () => type(inputs[1], "twelve-chars-long-password"));
    expect(button("Save master password").disabled).toBe(false);
    await act(async () => button("Save master password").click());
    expect(commandCalls("browser_vault_setup_master")).toEqual([
      { password: "twelve-chars-long-password" },
    ]);
  });
});

describe("cookie import", () => {
  const sources: CookieSourceEntry[] = [
    {
      id: "chrome",
      label: "Chrome",
      profiles: [
        { id: "Default", name: "Default" },
        { id: "Profile 2", name: "Profile 2" },
      ],
    },
    {
      id: "safari",
      label: "Safari",
      profiles: [{ id: "safari", name: "Safari" }],
    },
  ];

  function host() {
    invoke.mockImplementation(async (command: string) => {
      if (command === "browser_vault_status") return snapshot();
      if (command === "browser_vault_cookie_sources") return sources;
      if (command === "browser_vault_import_cookies") {
        return {
          imported: 12,
          skippedExpired: 2,
          skippedUnreadable: 1,
          truncated: true,
        };
      }
      return undefined;
    });
  }

  function hostInput() {
    return container.querySelector<HTMLInputElement>('input[aria-label="Host"]');
  }

  it("reads only the named host for a site import", async () => {
    host();
    await renderPage();

    expect(hostInput()).not.toBeNull();
    expect(container.textContent).toContain("Profile 2");
    expect(button("Import cookies").disabled).toBe(true);

    await act(async () => type(hostInput()!, "github.com"));
    expect(button("Import cookies").disabled).toBe(false);

    await act(async () => button("Import cookies").click());
    expect(commandCalls("browser_vault_import_cookies")).toEqual([
      {
        source: "chrome",
        profileId: "Default",
        scope: "site",
        host: "github.com",
      },
    ]);
    expect(container.textContent).toContain(
      "Imported 12 cookies · 2 expired · 1 unreadable · only the first 5000 were kept",
    );
    expect(container.textContent).not.toContain("stay for this app session");
  });

  it("asks once before reading a whole profile and hides the host row", async () => {
    host();
    await renderPage();

    await act(async () => button("Whole profile").click());
    expect(hostInput()).toBeNull();
    expect(button("Import cookies").disabled).toBe(false);

    await act(async () => button("Import cookies").click());
    expect(commandCalls("browser_vault_import_cookies")).toEqual([]);
    expect(container.textContent).toContain(
      "Import every cookie saved in Default?",
    );

    await act(async () => button("Cancel").click());
    expect(container.textContent).not.toContain(
      "Import every cookie saved in Default?",
    );

    await act(async () => button("Import cookies").click());
    await act(async () => button("Import all cookies").click());
    expect(commandCalls("browser_vault_import_cookies")).toEqual([
      {
        source: "chrome",
        profileId: "Default",
        scope: "profile",
        host: null,
      },
    ]);
    expect(container.textContent).toContain("Imported 12 cookies");
  });

  it("follows the chosen browser and profile", async () => {
    host();
    await renderPage();

    await act(async () => button("Safari").click());
    expect(container.textContent).not.toContain("Profile 2");

    await act(async () => type(hostInput()!, "apple.com"));
    await act(async () => button("Import cookies").click());
    expect(commandCalls("browser_vault_import_cookies").at(-1)).toEqual({
      source: "safari",
      profileId: "safari",
      scope: "site",
      host: "apple.com",
    });

    await act(async () => button("Chrome").click());
    await act(async () => button("Profile 2").click());
    await act(async () => button("Import cookies").click());
    expect(commandCalls("browser_vault_import_cookies").at(-1)).toEqual({
      source: "chrome",
      profileId: "Profile 2",
      scope: "site",
      host: "apple.com",
    });
  });

  it("warns that a whole-profile import joins the shared browser store", async () => {
    host();
    await renderPage();

    await act(async () => button("Whole profile").click());
    await act(async () => button("Import cookies").click());
    expect(container.textContent).toContain(
      "Import every cookie saved in Default?",
    );
    expect(container.textContent).toContain("shared browser store");
  });

  it("reports cookies it could not decrypt as unsupported", async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === "browser_vault_status") return snapshot();
      if (command === "browser_vault_cookie_sources") return sources;
      if (command === "browser_vault_import_cookies") {
        return {
          imported: 3,
          skippedExpired: 0,
          skippedUnreadable: 0,
          skippedUnsupported: 4,
          truncated: false,
        };
      }
      return undefined;
    });
    await renderPage();

    await act(async () => type(hostInput()!, "github.com"));
    await act(async () => button("Import cookies").click());
    expect(container.textContent).toContain("4 unsupported");
  });
});

describe("add login", () => {
  function readyHost() {
    invoke.mockImplementation(async (command: string, args) => {
      if (command === "browser_vault_status") return snapshot();
      if (command === "browser_vault_cookie_sources") return [];
      if (command === "browser_vault_save_login") {
        const saved = args as {
          origin: string;
          username: string;
          label: string | null;
        };
        return snapshot({
          logins: [
            ...snapshot().logins,
            {
              id: "login-2",
              origin: saved.origin,
              username: saved.username,
              label: saved.label,
              createdAt: 3,
              updatedAt: 3,
            },
          ],
        });
      }
      return undefined;
    });
  }

  function field(label: string): HTMLInputElement {
    const found = container.querySelector<HTMLInputElement>(
      `input[aria-label="${label}"]`,
    );
    if (!found) throw new Error(`no input named ${label}`);
    return found;
  }

  it("saves a login through the add form", async () => {
    readyHost();
    await renderPage();

    await act(async () => button("Add login").click());
    await act(async () => type(field("Site"), "https://gitlab.com"));
    await act(async () => type(field("Username"), "grace"));
    await act(async () => type(field("Password"), "hunter2-secret"));
    expect(button("Save login").disabled).toBe(false);
    await act(async () => button("Save login").click());

    expect(commandCalls("browser_vault_save_login")).toEqual([
      {
        origin: "https://gitlab.com",
        username: "grace",
        password: "hunter2-secret",
        label: null,
      },
    ]);
    expect(container.textContent).toContain("gitlab.com");
    expect(container.textContent).not.toContain("hunter2-secret");
  });

  it("assumes https when the site is typed as a bare host", async () => {
    readyHost();
    await renderPage();

    await act(async () => button("Add login").click());
    await act(async () => type(field("Site"), "gitlab.com"));
    await act(async () => type(field("Username"), "grace"));
    await act(async () => type(field("Password"), "hunter2-secret"));
    await act(async () => button("Save login").click());

    expect(commandCalls("browser_vault_save_login")).toEqual([
      {
        origin: "https://gitlab.com",
        username: "grace",
        password: "hunter2-secret",
        label: null,
      },
    ]);
  });

  it("carries an optional label and keeps the password out of the page text", async () => {
    readyHost();
    await renderPage();

    await act(async () => button("Add login").click());
    await act(async () => type(field("Site"), "https://gitlab.com"));
    await act(async () => type(field("Username"), "grace"));
    await act(async () => type(field("Password"), "hunter2-secret"));
    await act(async () => type(field("Label"), "Work"));
    await act(async () => button("Save login").click());

    expect(commandCalls("browser_vault_save_login")).toEqual([
      {
        origin: "https://gitlab.com",
        username: "grace",
        password: "hunter2-secret",
        label: "Work",
      },
    ]);
    expect(container.textContent).not.toContain("hunter2-secret");
  });

  it("will not save until site, username and password are present", async () => {
    readyHost();
    await renderPage();

    await act(async () => button("Add login").click());
    expect(button("Save login").disabled).toBe(true);
    await act(async () => type(field("Site"), "https://gitlab.com"));
    await act(async () => type(field("Username"), "grace"));
    expect(button("Save login").disabled).toBe(true);
    await act(async () => type(field("Password"), "hunter2-secret"));
    expect(button("Save login").disabled).toBe(false);
  });

  it("does not offer the add form while the vault is locked", async () => {
    invoke.mockImplementation(async (command: string) =>
      command === "browser_vault_status"
        ? snapshot({
            protection: { configured: true, locked: true, osProtected: true },
            ready: false,
            logins: [],
          })
        : command === "browser_vault_cookie_sources"
          ? []
          : undefined,
    );
    await renderPage();

    expect(
      [...container.querySelectorAll("button")].some(
        (candidate) => candidate.textContent?.trim() === "Add login",
      ),
    ).toBe(false);
  });
});

describe("change master password", () => {
  function configuredHost() {
    invoke.mockImplementation(async (command: string) =>
      command === "browser_vault_status"
        ? snapshot({
            protection: { configured: true, locked: false, osProtected: true },
          })
        : command === "browser_vault_cookie_sources"
          ? []
          : snapshot({
              protection: { configured: true, locked: false, osProtected: true },
            }),
    );
  }

  function field(label: string): HTMLInputElement {
    const found = container.querySelector<HTMLInputElement>(
      `input[aria-label="${label}"]`,
    );
    if (!found) throw new Error(`no input named ${label}`);
    return found;
  }

  it("rotates the master password through the change form", async () => {
    configuredHost();
    await renderPage();

    await act(async () => button("Change master password").click());
    await act(async () => type(field("Current master password"), "old-twelve-chars"));
    await act(async () => type(field("New master password"), "new-twelve-chars"));
    await act(async () => type(field("Confirm new master password"), "new-twelve-chars"));
    expect(button("Save new master password").disabled).toBe(false);
    await act(async () => button("Save new master password").click());

    expect(commandCalls("browser_vault_change_master")).toEqual([
      { current: "old-twelve-chars", new: "new-twelve-chars" },
    ]);
  });

  it("requires twelve characters and a matching confirmation", async () => {
    configuredHost();
    await renderPage();

    await act(async () => button("Change master password").click());
    await act(async () => type(field("Current master password"), "old-twelve-chars"));
    await act(async () => type(field("New master password"), "short"));
    await act(async () => type(field("Confirm new master password"), "short"));
    expect(button("Save new master password").disabled).toBe(true);

    await act(async () => type(field("New master password"), "new-twelve-chars"));
    await act(async () => type(field("Confirm new master password"), "different-twelve"));
    expect(button("Save new master password").disabled).toBe(true);
  });

  it("is hidden until a master password exists", async () => {
    invoke.mockImplementation(async (command: string) =>
      command === "browser_vault_status"
        ? snapshot()
        : command === "browser_vault_cookie_sources"
          ? []
          : undefined,
    );
    await renderPage();

    expect(
      [...container.querySelectorAll("button")].some(
        (candidate) => candidate.textContent?.trim() === "Change master password",
      ),
    ).toBe(false);
  });
});
