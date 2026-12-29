// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TeammateProfile } from "../model/types";
import {
  DEFAULT_TEAMMATE_SETTINGS,
  resetTeammatesStoreForTests,
  updateTeammatesState,
} from "../model/teammatesStore";
import { searchSettings, settingsSectionsByGroup } from "../../settings/model/settings";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  isTauri: () => true,
}));
vi.mock("./TeammateSheet", () => ({
  TeammateSheet: ({ profileId }: { profileId: string }) =>
    createElement("div", { "data-testid": "sheet", "data-profile-id": profileId }),
}));
vi.mock("./NewTeammateDialog", () => ({
  NewTeammateDialog: () => createElement("div", { "data-testid": "new-dialog" }),
}));

import {
  clampParallelTasks,
  TeammatesSettingsPage,
} from "./TeammatesSettingsPage";

function profile(overrides: Partial<TeammateProfile> = {}): TeammateProfile {
  return {
    id: "lead",
    kind: "main",
    name: "Lead",
    role: "Coordinator",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: [], paths: [] },
    chatModelSelection: { harness: "codex", model: "codex:test" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: false,
    sessionId: "s-lead",
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetTeammatesStoreForTests();
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (_cmd: string, args: { patch?: Record<string, unknown> }) => ({
    ...DEFAULT_TEAMMATE_SETTINGS,
    ...(args?.patch ?? {}),
  }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  resetTeammatesStoreForTests();
  vi.unstubAllGlobals();
});

describe("TeammatesSettingsPage", () => {
  it("registers the crew section and all six searchable settings entries", () => {
    const agents = settingsSectionsByGroup().find((group) => group.id === "agents");
    expect(agents?.sections.map((section) => section.id)).toContain("crew");
    for (const query of [
      "Recap",
      "Control chats without asking",
      "Merge proof",
      "Parallel tasks",
      "Menu bar floating chat",
    ]) {
      expect(searchSettings(query).some((hit) => hit.section === "crew")).toBe(true);
    }
  });

  it("renders roster cards and opens Edit and New dialogs", async () => {
    updateTeammatesState((state) => ({
      ...state,
      profiles: [
        profile(),
        profile({
          id: "back",
          kind: "specialist",
          name: "Backend",
          role: "API",
          sessionId: "s-back",
          status: "working",
        }),
      ],
    }));
    await act(async () => root.render(createElement(TeammatesSettingsPage, { recents: [] })));
    expect(container.querySelectorAll("[data-teammate-card]")).toHaveLength(2);

    const edit = container.querySelector<HTMLButtonElement>('button[aria-label="Edit Backend"]')!;
    await act(async () => edit.click());
    expect(container.querySelector('[data-testid="sheet"]')?.getAttribute("data-profile-id")).toBe("back");

    const newButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button"),
    ).find((button) => button.textContent === "New…")!;
    await act(async () => newButton.click());
    expect(container.querySelector('[data-testid="new-dialog"]')).not.toBeNull();
  });

  it("saves Recap mode, switches, and bounded Parallel tasks patches", async () => {
    await act(async () => root.render(createElement(TeammatesSettingsPage, { recents: [] })));

    const taskRecap = Array.from(
      container.querySelectorAll<HTMLElement>('[role="radio"]'),
    ).find((radio) => radio.textContent === "One line per task")!;
    await act(async () => taskRecap.click());
    expect(invokeMock).toHaveBeenCalledWith("teammates_update_settings", {
      patch: { recapMode: "task" },
    });
    expect(container.querySelector('[role="radiogroup"] [aria-checked="true"]')?.textContent).toBe(
      "One line per task",
    );

    invokeMock.mockClear();
    for (const label of [
      "Control chats without asking",
      "Merge proof",
      "Menu bar floating chat",
    ]) {
      const toggle = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
      const before = toggle.getAttribute("aria-checked");
      await act(async () => toggle.click());
      expect(invokeMock).toHaveBeenCalledTimes(1);
      invokeMock.mockClear();
      const next = toggle.getAttribute("aria-checked");
      expect(next).not.toBe(before);
      await act(async () => toggle.click());
      invokeMock.mockClear();
    }

    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Parallel tasks"]')!;
    expect(select.querySelectorAll("option")).toHaveLength(12);
    expect(select.querySelector('option[value="13"]')).toBeNull();
    await act(async () => {
      select.value = "12";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(invokeMock).toHaveBeenCalledWith("teammates_update_settings", {
      patch: { maxParallelTasks: 12 },
    });
    expect(clampParallelTasks(0)).toBe(1);
    expect(clampParallelTasks(99)).toBe(12);
  });

  it("surfaces save failures in an alert without crashing", async () => {
    invokeMock.mockRejectedValueOnce(new Error("disk full"));
    await act(async () => root.render(createElement(TeammatesSettingsPage, { recents: [] })));
    const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="Merge proof"]')!;
    await act(async () => toggle.click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("disk full");
  });

  it("shows the Screen Ask shortcut hint and keeps Launch Screen Ask enabled cross-platform", async () => {
    const originalPlatform = navigator.platform;
    Object.defineProperty(navigator, "platform", {
      value: "Win32",
      configurable: true,
    });
    try {
      await act(async () => root.render(createElement(TeammatesSettingsPage, { recents: [] })));
      const row = container.querySelector<HTMLElement>('[data-setting-id="crew-screen-ask"]')!;
      expect(row.textContent).toContain("Global shortcut:");
      expect(row.textContent).not.toContain("macOS only");
      const button = row.querySelector<HTMLButtonElement>("button")!;
      expect(button.disabled).toBe(false);
      expect(button.textContent).toContain("Launch Screen Ask");
    } finally {
      Object.defineProperty(navigator, "platform", {
        value: originalPlatform,
        configurable: true,
      });
    }
  });
});
