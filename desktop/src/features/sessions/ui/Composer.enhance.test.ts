// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const textPrompt = vi.hoisted(() => vi.fn());
const canRunTextPrompt = vi.hoisted(() => vi.fn(() => true));
const pickTextHarnessMock = vi.hoisted(() => vi.fn((harness: string) => harness));
const pickAttachmentsMock = vi.hoisted(() => vi.fn());

vi.mock("../../../integrations/harness", async (original) => ({
  ...(await original<typeof import("../../../integrations/harness")>()),
  canRunHarnessTextPrompt: canRunTextPrompt,
  runHarnessTextPrompt: textPrompt,
  pickTextHarness: pickTextHarnessMock,
}));
vi.mock("../model/attachments", async (original) => ({
  ...(await original<typeof import("../model/attachments")>()),
  pickAttachments: pickAttachmentsMock,
}));
vi.mock("@tauri-apps/api/core", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@tauri-apps/api/core")>();
  return {
    ...original,
    invoke: (command: string, args?: unknown) =>
      command === "enhance_prompt_locally"
        ? Promise.resolve("Fix the login flow.")
        : command === "mcp_discover" || command === "claude_mcp_list"
          ? Promise.resolve([])
          : original.invoke(command, args),
  };
});
vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }),
}));
vi.mock("../../source-control/hooks/useProjectBranches", () => ({
  useProjectBranchesState: () => ({
    branches: {
      current: "main",
      detached: false,
      branches: [{ name: "main", remote: null, current: true }],
    },
    settled: true,
  }),
}));

import { Composer } from "./Composer";
import { PROMPT_ENHANCE_MAX_INPUT_CHARS } from "../model/promptEnhance";
import { savePromptEnhanceEnabled } from "../../settings/model/displayPrefs";
import { clearMcpSettingsCache } from "../../settings/model/mcpSettingsCache";
import {
  saveProviderAccount,
  selectProviderAccount,
} from "../../providers/model/providerAccounts";

describe("Composer prompt enhancement", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    clearMcpSettingsCache();
    pickAttachmentsMock.mockReset().mockResolvedValue([]);
    textPrompt.mockReset();
    canRunTextPrompt.mockReset().mockReturnValue(true);
    pickTextHarnessMock.mockReset().mockImplementation((harness: string) => harness);
    savePromptEnhanceEnabled(true);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    savePromptEnhanceEnabled(true);
    vi.unstubAllGlobals();
  });

  function composerProps(extra: Record<string, unknown> = {}) {
    return {
      focused: true,
      harness: "claude",
      model: "claude-sonnet",
      runtimeMode: "supervised",
      executionCwd: "/repo",
      hideProjectPicker: true,
      hideBranchPicker: true,
      onFocus: () => {},
      onCwdChange: () => {},
      onModelChange: () => {},
      onRuntimeModeChange: () => {},
      onSubmit: vi.fn(),
      ...extra,
    };
  }

  async function renderComposer(extra: Record<string, unknown> = {}) {
    await act(async () =>
      root.render(createElement(Composer, composerProps(extra))),
    );
  }

  function enhanceButton(): HTMLButtonElement | null {
    return container.querySelector<HTMLButtonElement>(
      'button[aria-label="Enhance prompt"]',
    );
  }

  async function typeInto(textarea: HTMLTextAreaElement, value: string) {
    await act(async () => {
      textarea.value = value;
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function flush() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it("routes /theme to the selected AI without submitting chat or clearing subsequent edits", async () => {
    const onSubmit = vi.fn();
    await renderComposer({ onSubmit });
    const field = container.querySelector("textarea")!;
    await typeInto(field, "/theme indigo rain");
    let finish!: (raw: string) => void;
    textPrompt.mockReturnValue(
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
    );
    vi.stubGlobal("isTauri", true);
    await act(async () => {
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(textPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        harness: "claude",
        model: "claude-sonnet",
        cwd: "/repo",
        ephemeral: true,
        prompt: expect.stringContaining("indigo rain"),
      }),
    );
    expect(
      container.querySelector("[data-inline-theme]")?.textContent,
    ).toContain("Generating");
    expect(onSubmit).not.toHaveBeenCalled();
    await typeInto(field, "a new draft");
    vi.stubGlobal("isTauri", false);
    const scene = { effect: "rain", speed: 30, density: 25, opacity: 15 };
    await act(async () =>
      finish(
        JSON.stringify({
          name: "Indigo",
          base: "#111122",
          accent: "#5566ff",
          secondary: "#33ffee",
          home: scene,
          chat: scene,
        }),
      ),
    );
    expect(field.value).toBe("a new draft");
    expect(
      container.querySelector("[data-inline-theme]")?.textContent,
    ).toContain("Indigo");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps a failed theme prompt editable and cancels a retry", async () => {
    const onSubmit = vi.fn();
    await renderComposer({ onSubmit });
    const field = container.querySelector("textarea")!;
    await typeInto(field, "/theme monsoon");
    vi.stubGlobal("isTauri", true);
    textPrompt.mockRejectedValueOnce(Error("Provider unavailable"));
    await act(async () => {
      field.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    const result = container.querySelector("[data-inline-theme]")!;
    expect(result.textContent).toContain("Provider unavailable");
    textPrompt.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => {
      result.querySelector<HTMLButtonElement>(".vg-btn")!.click();
    });
    const signal = textPrompt.mock.calls[1][0].signal;
    await act(async () => {
      result
        .querySelector<HTMLButtonElement>('[aria-label="Cancel generation"]')!
        .click();
    });
    expect(signal.aborted).toBe(true);
    expect(field.value).toBe("/theme monsoon");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("disables on an empty draft, then replaces the draft and offers restore", async () => {
    const onDraftChange = vi.fn();
    const onSubmit = vi.fn();
    await renderComposer({ onDraftChange, onSubmit });
    const button = enhanceButton();
    expect(button).not.toBeNull();
    expect(button!.disabled).toBe(true);

    const textarea = container.querySelector("textarea")!;
    await typeInto(textarea, "fix login");
    expect(enhanceButton()!.disabled).toBe(false);

    textPrompt.mockResolvedValue(
      "Fix the login flow: reproduce the failure, identify the root cause, apply the smallest fix, and verify it with the relevant tests.",
    );
    await act(async () => {
      enhanceButton()!.click();
    });
    await flush();

    expect(textPrompt).toHaveBeenCalledTimes(1);
    const call = textPrompt.mock.calls[0]![0] as {
      prompt: string;
      ephemeral: boolean;
      model?: string;
      modelSettings?: Record<string, string>;
      signal?: AbortSignal;
    };
    expect(call.prompt).toContain("<<<BEGIN DRAFT>>>\nfix login\n<<<END DRAFT>>>");
    expect(call.ephemeral).toBe(true);
    expect(call.model).toBe("claude-sonnet");
    expect(call.modelSettings).toEqual({ effort: "low" });

    const enhanced =
      "Fix the login flow: reproduce the failure, identify the root cause, apply the smallest fix, and verify it with the relevant tests.";
    expect(textarea.value).toBe(enhanced);
    expect(onDraftChange).toHaveBeenLastCalledWith(enhanced);
    expect(textarea.selectionStart).toBe(enhanced.length);
    expect(textarea.selectionEnd).toBe(enhanced.length);
    expect(document.activeElement).toBe(textarea);
    expect(onSubmit).not.toHaveBeenCalled();

    const restore = container.querySelector<HTMLButtonElement>(
      "[data-composer-restore-original]",
    );
    expect(restore).not.toBeNull();
    await act(async () => {
      restore!.click();
    });
    expect(textarea.value).toBe("fix login");
    expect(container.querySelector("[data-composer-restore-original]")).toBeNull();
  });

  it("syncs composer height and the highlight overlay with the rewritten draft", async () => {
    const onSubmit = vi.fn();
    await renderComposer({ onSubmit });
    const textarea = container.querySelector("textarea")!;
    let measuredHeight = 40;
    Object.defineProperty(textarea, "scrollHeight", {
      configurable: true,
      get: () => measuredHeight,
    });
    await typeInto(textarea, "fix login");
    expect(textarea.style.height).toBe("40px");
    measuredHeight = 120;
    textPrompt.mockResolvedValue("Fix the login flow and verify it.");
    await act(async () => {
      enhanceButton()!.click();
    });
    await flush();

    const enhanced = "Fix the login flow and verify it.";
    expect(textarea.value).toBe(enhanced);
    expect(textarea.style.height).toBe("120px");
    expect(
      container.querySelector(".composer-highlight")?.textContent,
    ).toBe(enhanced);
    expect(textarea.selectionStart).toBe(enhanced.length);
    expect(document.activeElement).toBe(textarea);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("keeps a leading mode command and rewrites only the prose", async () => {
    await renderComposer();
    const textarea = container.querySelector("textarea")!;
    await typeInto(textarea, "/plan fix login");
    textPrompt.mockResolvedValue("Fix the login flow and verify it.");
    await act(async () => {
      enhanceButton()!.click();
    });
    await flush();

    const call = textPrompt.mock.calls[0]![0] as { prompt: string };
    expect(call.prompt).toContain("<<<BEGIN DRAFT>>>\nfix login\n<<<END DRAFT>>>");
    expect(call.prompt).not.toContain("/plan");
    expect(textarea.value).toBe("/plan Fix the login flow and verify it.");
  });

  it("aborts and keeps the user's newer text when they type during enhancement", async () => {
    await renderComposer();
    const textarea = container.querySelector("textarea")!;
    await typeInto(textarea, "fix login");
    let resolvePrompt: (value: string) => void = () => {};
    let signal: AbortSignal | undefined;
    textPrompt.mockImplementation(
      (input: { signal?: AbortSignal }) =>
        new Promise<string>((resolve) => {
          signal = input.signal;
          resolvePrompt = resolve;
        }),
    );
    await act(async () => {
      enhanceButton()!.click();
    });
    expect(enhanceButton()!.getAttribute("aria-busy")).toBe("true");

    await typeInto(textarea, "fix login now");
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      resolvePrompt("Fix the login flow.");
    });
    await flush();
    expect(textarea.value).toBe("fix login now");
    expect(container.querySelector("[data-composer-restore-original]")).toBeNull();
  });

  it("labels a local quota fallback and lets the user restore the draft", async () => {
    await renderComposer();
    const textarea = container.querySelector("textarea")!;
    await typeInto(textarea, "fix login");
    textPrompt.mockRejectedValue(new Error("Free usage limit reached."));
    await act(async () => enhanceButton()!.click());
    await flush();
    expect(textarea.value).toBe("Fix the login flow.");
    expect(container.textContent).toContain("Enhanced on device");
    await act(async () => {
      container.querySelector<HTMLButtonElement>("[data-composer-restore-original]")!.click();
    });
    expect(textarea.value).toBe("fix login");
    expect(container.textContent).not.toContain("Enhanced on device");
  });

  it("shows an error and leaves the draft untouched when the provider fails", async () => {
    await renderComposer();
    const textarea = container.querySelector("textarea")!;
    await typeInto(textarea, "fix login");
    textPrompt.mockRejectedValue(new Error("provider offline"));
    await act(async () => {
      enhanceButton()!.click();
    });
    await flush();

    expect(textarea.value).toBe("fix login");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't enhance the prompt",
    );
    expect(container.querySelector("[data-composer-restore-original]")).toBeNull();

    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Dismiss prompt enhancement error"]',
        )!
        .click();
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it("leaves the draft alone when the rewrite is unchanged", async () => {
    await renderComposer();
    const textarea = container.querySelector("textarea")!;
    await typeInto(textarea, "fix login");
    textPrompt.mockResolvedValue("fix login");
    await act(async () => {
      enhanceButton()!.click();
    });
    await flush();
    expect(textarea.value).toBe("fix login");
    expect(container.querySelector("[data-composer-restore-original]")).toBeNull();
  });

  it("hides the button when the setting is off or no text runner is available", async () => {
    savePromptEnhanceEnabled(false);
    await renderComposer();
    expect(enhanceButton()).toBeNull();

    await act(async () => {
      savePromptEnhanceEnabled(true);
    });
    canRunTextPrompt.mockReturnValue(false);
    await renderComposer();
    expect(enhanceButton()).toBeNull();
  });

  it("falls back to the project's selected provider account", async () => {
    saveProviderAccount({
      id: "acct-work",
      provider: "claude",
      label: "Work",
    });
    selectProviderAccount("claude", "/repo", "acct-work");
    await renderComposer({ cwd: "/repo" });
    const textarea = container.querySelector("textarea")!;
    await typeInto(textarea, "fix login");
    textPrompt.mockResolvedValue("Fix the login flow and verify it.");
    await act(async () => {
      enhanceButton()!.click();
    });
    await flush();
    const call = textPrompt.mock.calls[0]![0] as {
      providerAccountId?: string;
    };
    expect(call.providerAccountId).toBe("acct-work");
  });

  it("cancels a late enhancement when a quote request changes the draft", async () => {
    const onQuoteRequestConsumed = vi.fn();
    await renderComposer({ onQuoteRequestConsumed });
    const textarea = container.querySelector("textarea")!;
    await typeInto(textarea, "fix login");
    let resolvePrompt: (value: string) => void = () => {};
    let signal: AbortSignal | undefined;
    textPrompt.mockImplementation(
      (input: { signal?: AbortSignal }) =>
        new Promise<string>((resolve) => {
          signal = input.signal;
          resolvePrompt = resolve;
        }),
    );
    await act(async () => {
      enhanceButton()!.click();
    });
    expect(enhanceButton()!.getAttribute("aria-busy")).toBe("true");

    await act(async () =>
      root.render(
        createElement(
          Composer,
          composerProps({
            onQuoteRequestConsumed,
            quoteRequest: { id: 1, text: "quoted text", mode: "plain" },
          }),
        ),
      ),
    );
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      resolvePrompt("Fix the login flow.");
    });
    await flush();
    expect(textarea.value).toContain("fix login");
    expect(textarea.value).toContain("quoted text");
    expect(textarea.value).not.toContain("Fix the login flow.");
    expect(container.querySelector("[data-composer-restore-original]")).toBeNull();
  });

  it("restore aborts an in-flight enhancement and clears a stale error", async () => {
    await renderComposer();
    const textarea = container.querySelector("textarea")!;
    await typeInto(textarea, "fix login");
    textPrompt.mockResolvedValueOnce("Fix the login flow and verify it.");
    await act(async () => {
      enhanceButton()!.click();
    });
    await flush();
    expect(textarea.value).toBe("Fix the login flow and verify it.");

    textPrompt.mockRejectedValueOnce(new Error("provider offline"));
    await act(async () => {
      enhanceButton()!.click();
    });
    await flush();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();

    let resolvePrompt: (value: string) => void = () => {};
    let signal: AbortSignal | undefined;
    textPrompt.mockImplementation(
      (input: { signal?: AbortSignal }) =>
        new Promise<string>((resolve) => {
          signal = input.signal;
          resolvePrompt = resolve;
        }),
    );
    await act(async () => {
      enhanceButton()!.click();
    });
    const restore = container.querySelector<HTMLButtonElement>(
      "[data-composer-restore-original]",
    )!;
    expect(restore).not.toBeNull();
    await act(async () => {
      restore.click();
    });
    expect(signal?.aborted).toBe(true);
    expect(textarea.value).toBe("fix login");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector("[data-composer-restore-original]")).toBeNull();
    await act(async () => {
      resolvePrompt("Late rewrite.");
    });
    await flush();
    expect(textarea.value).toBe("fix login");
  });

  it("checks the length limit against the body without a leading mode command", async () => {
    await renderComposer();
    const textarea = container.querySelector("textarea")!;
    const body = "a".repeat(PROMPT_ENHANCE_MAX_INPUT_CHARS);
    await typeInto(textarea, `/plan ${body}`);
    const button = enhanceButton()!;
    expect(button.disabled).toBe(false);
    textPrompt.mockResolvedValue("Fix the login flow and verify it.");
    await act(async () => {
      button.click();
    });
    await flush();
    const call = textPrompt.mock.calls[0]![0] as { prompt: string };
    expect(call.prompt).toContain(body);
  });
});
