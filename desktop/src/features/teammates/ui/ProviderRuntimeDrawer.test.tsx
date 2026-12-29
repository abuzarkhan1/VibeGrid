// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CREW_LOCALE_OPTIONS, saveCrewLocale, translateCrew } from "../model/crewI18n";

const invokeMock = vi.fn();
const listenMock = vi.fn();
let tauriEnabled = true;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  isTauri: () => tauriEnabled,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

import {
  ProviderRuntimeDrawer,
  type ProviderRuntimeProgressEvent,
  type ProviderRuntimeStatus,
} from "./ProviderRuntimeDrawer";

let activeRoots: Array<{ root: Root; host: HTMLDivElement }> = [];

function mount(el: ReactElement): HTMLDivElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(el);
  });
  activeRoots.push({ root, host });
  return host;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  tauriEnabled = true;
  invokeMock.mockReset();
  listenMock.mockReset();
  localStorage.clear();
  saveCrewLocale("en");
});

afterEach(() => {
  for (const item of activeRoots) {
    act(() => {
      item.root.unmount();
    });
    item.host.remove();
  }
  activeRoots = [];
  document.body.innerHTML = "";
  localStorage.clear();
  saveCrewLocale("en");
  vi.unstubAllGlobals();
});

describe("ProviderRuntimeDrawer", () => {
  it("renders detected Ollama models and Ready, Install, Update available, Unavailable, and error states", () => {
    const runtimes: ProviderRuntimeStatus[] = [
      {
        providerId: "claude",
        label: "Claude Code",
        binary: "claude",
        installed: true,
        version: "2.1.352",
        managedPath: "/app-data/runtimes/claude",
        status: "ready",
        installMode: "binary",
        installReason: null,
        sourceUrl: "https://claude.com/product/claude-code",
        latestVersion: "2.1.352",
        updateAvailable: false,
        error: null,
      },
      {
        providerId: "codex",
        label: "Codex",
        binary: "codex",
        installed: true,
        version: "0.175.0",
        managedPath: "/app-data/runtimes/codex",
        status: "update-available",
        installMode: "binary",
        installReason: null,
        sourceUrl: "https://github.com/openai/codex/releases/tag/rust-v0.180.0",
        latestVersion: "0.180.0",
        updateAvailable: true,
        error: null,
      },
      {
        providerId: "opencode",
        label: "OpenCode",
        binary: "opencode",
        installed: false,
        version: null,
        managedPath: null,
        status: "not-installed",
        installMode: "binary",
        installReason: null,
        sourceUrl: "https://github.com/anomalyco/opencode/releases/tag/v2.6.7",
        latestVersion: "2.6.7",
        updateAvailable: false,
        error: null,
      },
      {
        providerId: "pi",
        label: "Pi",
        binary: "pi",
        installed: false,
        version: null,
        managedPath: null,
        status: "unavailable",
        installMode: "unavailable",
        installReason: "Pi CLI is distributed as an npm package rather than a standalone binary.",
        sourceUrl: "https://www.npmjs.com/package/@earendil-works/pi-coding-agent",
        installCommand: "npm i -g @earendil-works/pi-coding-agent",
        latestVersion: null,
        updateAvailable: false,
        error: null,
      },
      {
        providerId: "grok",
        label: "Grok Build",
        binary: "grok",
        installed: false,
        version: null,
        managedPath: null,
        status: "unavailable",
        installMode: "unavailable",
        installReason: "Installer script only.",
        sourceUrl: "https://x.ai/cli",
        latestVersion: null,
        updateAvailable: false,
        error: "Probe failed: Bearer [REDACTED]",
      },
    ];

    const host = mount(
      createElement(ProviderRuntimeDrawer, {
        initialRuntimes: runtimes,
        initialLocalServers: [
          {
            id: "ollama",
            label: "Ollama (localhost:11434)",
            baseUrl: "http://127.0.0.1:11434/v1",
            reachable: true,
            models: ["qwen2.5-coder:7b", "llama3.2:latest"],
          },
        ],
      }),
    );

    expect(host.textContent).toContain("qwen2.5-coder:7b");
    expect(host.textContent).toContain("llama3.2:latest");
    expect(host.textContent).toContain("Ready");
    expect(host.textContent).toContain("Update available");
    expect(host.textContent).toContain("Install");
    expect(host.textContent).toContain("Unavailable");
    expect(host.textContent).toContain(
      "Pi CLI is distributed as an npm package rather than a standalone binary.",
    );
    const piSourceLink = host.querySelector<HTMLAnchorElement>(
      'a[href="https://www.npmjs.com/package/@earendil-works/pi-coding-agent"]',
    );
    expect(piSourceLink).not.toBeNull();
    expect(host.textContent).toContain("Probe failed: Bearer [REDACTED]");
  });

  it("streams provider-runtime-progress events during install and updates status to Ready", async () => {
    let progressHandler: ((event: { payload: ProviderRuntimeProgressEvent }) => void) | null = null;
    const unlistenSpy = vi.fn();
    listenMock.mockImplementation(
      async (
        eventName: string,
        cb: (event: { payload: ProviderRuntimeProgressEvent }) => void,
      ) => {
        if (eventName === "provider-runtime-progress") {
          progressHandler = cb;
        }
        return unlistenSpy;
      },
    );

    let resolveInstall!: (status: ProviderRuntimeStatus) => void;
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "provider_runtime_install") {
        return new Promise<ProviderRuntimeStatus>((resolve) => {
          resolveInstall = resolve;
        });
      }
      return Promise.resolve([]);
    });

    const host = mount(
      createElement(ProviderRuntimeDrawer, {
        initialRuntimes: [
          {
            providerId: "opencode",
            label: "OpenCode",
            binary: "opencode",
            installed: false,
            version: null,
            managedPath: null,
            status: "not-installed",
            installMode: "binary",
            installReason: null,
            sourceUrl: "https://github.com/anomalyco/opencode/releases/tag/v2.6.7",
            latestVersion: "2.6.7",
            updateAvailable: false,
            error: null,
          },
        ],
        initialLocalServers: [],
      }),
    );

    const installBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Install",
    );
    expect(installBtn).toBeTruthy();

    await act(async () => {
      installBtn!.click();
      await Promise.resolve();
    });

    expect(listenMock).toHaveBeenCalledWith("provider-runtime-progress", expect.any(Function));
    expect(invokeMock).toHaveBeenCalledWith("provider_runtime_install", {
      providerId: "opencode",
    });

    act(() => {
      progressHandler?.({
        payload: { providerId: "opencode", phase: "downloading", progressPct: 42 },
      });
    });

    const bar = host.querySelector<HTMLElement>('[role="progressbar"]');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute("aria-valuenow")).toBe("42");
    expect(host.textContent).toContain("42%");

    act(() => {
      progressHandler?.({
        payload: { providerId: "opencode", phase: "verifying", progressPct: 75 },
      });
    });
    expect(bar?.getAttribute("aria-valuenow")).toBe("75");

    await act(async () => {
      resolveInstall({
        providerId: "opencode",
        label: "OpenCode",
        binary: "opencode",
        installed: true,
        version: "2.6.7",
        managedPath: "/app-data/runtimes/opencode",
        status: "ready",
        installMode: "binary",
        installReason: null,
        sourceUrl: "https://github.com/anomalyco/opencode/releases/tag/v2.6.7",
        latestVersion: "2.6.7",
        updateAvailable: false,
        error: null,
      });
      await Promise.resolve();
    });

    expect(host.textContent).toContain("Ready");
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);
  });

  it("checks updates via provider_runtime_check_updates and sanitizes install errors", async () => {
    listenMock.mockResolvedValue(vi.fn());
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "provider_runtime_check_updates") {
        return Promise.resolve([
          {
            providerId: "claude",
            label: "Claude Code",
            binary: "claude",
            installed: true,
            version: "2.0.0",
            managedPath: "/app-data/runtimes/claude",
            status: "update-available",
            installMode: "binary",
            installReason: null,
            sourceUrl: "https://claude.com/product/claude-code",
            latestVersion: "2.1.352",
            updateAvailable: true,
            error: null,
          },
        ]);
      }
      if (cmd === "provider_runtime_install") {
        return Promise.reject(
          new Error("HTTP 401 Authorization Bearer sk-ant-secret1234567890abcdef"),
        );
      }
      return Promise.resolve([]);
    });

    const host = mount(
      createElement(ProviderRuntimeDrawer, {
        initialRuntimes: [
          {
            providerId: "claude",
            label: "Claude Code",
            binary: "claude",
            installed: true,
            version: "2.0.0",
            managedPath: "/app-data/runtimes/claude",
            status: "ready",
            installMode: "binary",
            installReason: null,
            sourceUrl: "https://claude.com/product/claude-code",
            latestVersion: "2.0.0",
            updateAvailable: false,
            error: null,
          },
        ],
        initialLocalServers: [],
      }),
    );

    const checkBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Check updates",
    );
    expect(checkBtn).toBeTruthy();

    await act(async () => {
      checkBtn!.click();
      await Promise.resolve();
    });

    expect(invokeMock).toHaveBeenCalledWith("provider_runtime_check_updates");
    expect(host.textContent).toContain("Update available");

    const updateBtn = [...host.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent?.trim() === "Update",
    );
    expect(updateBtn).toBeTruthy();

    await act(async () => {
      updateBtn!.click();
      await Promise.resolve();
    });

    expect(host.textContent).not.toContain("sk-ant-secret1234567890abcdef");
    expect(host.textContent).toContain("[REDACTED]");
  });

  it("validates custom OpenAI-compatible endpoint URLs and vault-handle API keys", () => {
    const host = mount(
      createElement(ProviderRuntimeDrawer, {
        initialRuntimes: [],
        initialLocalServers: [],
      }),
    );

    const labelInput = host.querySelector<HTMLInputElement>(
      'input[data-custom-endpoint-field="label"]',
    )!;
    const urlInput = host.querySelector<HTMLInputElement>(
      'input[data-custom-endpoint-field="baseUrl"]',
    )!;
    const apiKeyInput = host.querySelector<HTMLInputElement>(
      'input[data-custom-endpoint-field="apiKeyVaultRef"]',
    )!;
    const saveBtn = host.querySelector<HTMLButtonElement>(
      'button[data-custom-endpoint-save]',
    )!;

    expect(labelInput).not.toBeNull();
    expect(urlInput).not.toBeNull();
    expect(apiKeyInput).not.toBeNull();

    act(() => {
      setInputValue(labelInput, "Remote Proxy");
      setInputValue(urlInput, "http://api.example.com/v1");
      setInputValue(apiKeyInput, "");
    });
    act(() => {
      saveBtn.click();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("HTTPS");
    expect(localStorage.getItem("vibegrid:crew-custom-openai-endpoint:v1")).toBeNull();

    act(() => {
      setInputValue(urlInput, "https://api.example.com/v1");
      setInputValue(apiKeyInput, "sk-proj-plaintext1234567890");
    });
    act(() => {
      saveBtn.click();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("op://");
    expect(localStorage.getItem("vibegrid:crew-custom-openai-endpoint:v1")).toBeNull();

    act(() => {
      setInputValue(urlInput, "http://[::1]:8080/v1");
      setInputValue(apiKeyInput, "op://Engineering/OpenAI/api_key");
    });
    act(() => {
      saveBtn.click();
    });
    expect(host.querySelector('[role="alert"]')).toBeNull();
    const saved = JSON.parse(
      localStorage.getItem("vibegrid:crew-custom-openai-endpoint:v1") ?? "null",
    );
    expect(saved).toEqual({
      label: "Remote Proxy",
      baseUrl: "http://[::1]:8080/v1",
      apiKeyVaultRef: "op://Engineering/OpenAI/api_key",
    });

    act(() => {
      setInputValue(urlInput, "http://localhost:8080/v1");
      setInputValue(apiKeyInput, "bw://OpenAI/api_key");
    });
    act(() => {
      saveBtn.click();
    });
    const savedBw = JSON.parse(
      localStorage.getItem("vibegrid:crew-custom-openai-endpoint:v1") ?? "null",
    );
    expect(savedBw).toEqual({
      label: "Remote Proxy",
      baseUrl: "http://localhost:8080/v1",
      apiKeyVaultRef: "bw://OpenAI/api_key",
    });
  });

  it("localizes runtime drawer strings across all 8 crew locales", () => {
    for (const option of CREW_LOCALE_OPTIONS) {
      expect(translateCrew("crew.runtime.title", undefined, option.value).length).toBeGreaterThan(
        0,
      );
      expect(
        translateCrew("crew.runtime.statusUnavailable", undefined, option.value).length,
      ).toBeGreaterThan(0);
    }
    saveCrewLocale("es");
    const host = mount(
      createElement(ProviderRuntimeDrawer, {
        initialRuntimes: [],
        initialLocalServers: [],
      }),
    );
    expect(host.textContent).toContain(translateCrew("crew.runtime.title", undefined, "es"));
  });
});
