// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { HooksPage } from "./HooksPage";
import { hookRuntime } from "../model/hookRuntime";
import { updateHookSettings } from "../model/hookSettings";
import { HOOK_SETTINGS_STORAGE_KEY } from "../model/hookConfig";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  hookRuntime.clearRecords();
  updateHookSettings({
    enabled: true,
    trustWorkspaceConfig: true,
    hooks: [],
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  localStorage.clear();
  hookRuntime.clearRecords();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mockBackend(options: {
  raw?: string | null;
  run?: () => unknown;
} = {}) {
  const saved: string[] = [];
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === "hooks_config_load") return options.raw ?? null;
    if (command === "hooks_config_save") {
      saved.push(String((args as { config?: string })?.config ?? ""));
      return undefined;
    }
    if (command === "hooks_run") {
      return (
        options.run?.() ?? {
          ok: true,
          exitCode: 0,
          stdout: "",
          stderr: "",
          timedOut: false,
          durationMs: 1,
        }
      );
    }
    return undefined;
  });
  return { saved };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function render(cwd = "/repo") {
  await act(async () => {
    root.render(createElement(HooksPage, { cwd }));
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("HooksPage", () => {
  it("lists, edits, enables, adds, and saves workspace hooks", async () => {
    const { saved } = mockBackend({
      raw: JSON.stringify({
        version: 1,
        hooks: [
          {
            id: "lint",
            event: "turn.after",
            command: "npm run lint",
            mode: "observe",
            enabled: true,
          },
        ],
      }),
    });
    await render();

    expect(container.textContent).toContain("/repo/.vibegrid/hooks.json");
    const command = container.querySelector<HTMLInputElement>(
      'input[aria-label="Hook command"]',
    )!;
    expect(command.value).toBe("npm run lint");

    await act(async () => setInputValue(command, "npm run lint -- --fix"));
    const enable = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Enable lint"]',
    )!;
    expect(enable.getAttribute("aria-checked")).toBe("true");
    await act(async () => enable.click());
    expect(enable.getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "Add hook")!
        .click();
    });
    const commands = container.querySelectorAll<HTMLInputElement>(
      'input[aria-label="Hook command"]',
    );
    expect(commands).toHaveLength(2);
    await act(async () => setInputValue(commands[1], "echo added"));

    const save = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Save",
    )!;
    await act(async () => save.click());
    await act(async () => {
      await Promise.resolve();
    });
    expect(saved).toHaveLength(1);
    const config = JSON.parse(saved[0]);
    expect(config).toEqual({
      version: 1,
      hooks: [
        {
          id: "lint",
          event: "turn.after",
          command: "npm run lint -- --fix",
          mode: "observe",
          enabled: false,
        },
        {
          id: "hook-2",
          event: "turn.after",
          command: "echo added",
          mode: "observe",
          enabled: true,
        },
      ],
    });
    expect(container.textContent).toContain("Saved workspace hooks.");
  });

  it("shows invalid config issues from the workspace file", async () => {
    mockBackend({
      raw: JSON.stringify({
        version: 1,
        hooks: [{ id: "broken", event: "turn.after", command: "" }],
      }),
    });
    await render();
    expect(
      container.querySelector('[aria-label="Hook config issues"]')?.textContent,
    ).toContain("hooks[0].command");
  });

  it("shows recent hook errors and clears them", async () => {
    mockBackend({
      raw: JSON.stringify({
        version: 1,
        hooks: [{ id: "lint", event: "turn.after", command: "npm run lint" }],
      }),
      run: () => ({
        ok: false,
        exitCode: 1,
        stdout: "",
        stderr: "lint exploded",
        timedOut: false,
        durationMs: 4,
      }),
    });
    updateHookSettings({
      enabled: true,
      trustWorkspaceConfig: true,
      hooks: [],
    });
    await act(async () => {
      await hookRuntime.dispatch("turn.after", { cwd: "/repo" });
    });
    await render();
    const list = container.querySelector('[aria-label="Hook errors"]');
    expect(list?.textContent).toContain("lint");
    expect(list?.textContent).toContain("lint exploded");
    expect(list?.textContent).toContain("failed");
    const clear = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Clear",
    )!;
    await act(async () => clear.click());
    expect(container.textContent).toContain("No hook errors recorded.");
  });

  it("persists the master and workspace trust switches", async () => {
    mockBackend();
    await render();
    const trust = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Trust workspace hooks file"]',
    )!;
    expect(trust.getAttribute("aria-checked")).toBe("true");
    await act(async () => trust.click());
    const stored = JSON.parse(
      localStorage.getItem(HOOK_SETTINGS_STORAGE_KEY) ?? "{}",
    );
    expect(stored.trustWorkspaceConfig).toBe(false);

    const master = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Enable hooks"]',
    )!;
    await act(async () => master.click());
    expect(master.getAttribute("aria-checked")).toBe("false");
    expect(
      JSON.parse(localStorage.getItem(HOOK_SETTINGS_STORAGE_KEY) ?? "{}")
        .enabled,
    ).toBe(false);
  });

  it("asks for a project when no cwd is open", async () => {
    mockBackend();
    await render("");
    expect(container.textContent).toContain(
      "Open a project to edit its workspace hooks.",
    );
  });
});
