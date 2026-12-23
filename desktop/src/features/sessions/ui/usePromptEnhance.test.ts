// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const localRewrite = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: localRewrite }));

const textPrompt = vi.hoisted(() => vi.fn());
const canRunTextPrompt = vi.hoisted(() => vi.fn(() => true));
const pickTextHarnessMock = vi.hoisted(() => vi.fn((harness: string) => harness));

vi.mock("../../../integrations/harness", () => ({
  canRunHarnessTextPrompt: canRunTextPrompt,
  runHarnessTextPrompt: textPrompt,
  pickTextHarness: pickTextHarnessMock,
}));

import {
  usePromptEnhance,
  type PromptEnhanceRequest,
  type UsePromptEnhanceResult,
} from "./usePromptEnhance";

let latest: UsePromptEnhanceResult | null = null;

function Probe({ request }: { request: PromptEnhanceRequest | null }) {
  latest = usePromptEnhance(request);
  return null;
}

const request: PromptEnhanceRequest = {
  harness: "claude",
  cwd: "/repo",
  model: "claude-sonnet",
  providerAccountId: "acct-1",
};

describe("usePromptEnhance", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    textPrompt.mockReset();
    localRewrite.mockReset().mockResolvedValue(null);
    canRunTextPrompt.mockReset().mockReturnValue(true);
    pickTextHarnessMock.mockReset().mockImplementation((harness: string) => harness);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function render(next: PromptEnhanceRequest | null) {
    await act(async () => root.render(createElement(Probe, { request: next })));
  }

  it("runs one ephemeral selected-model prompt and returns the sanitized rewrite", async () => {
    textPrompt.mockResolvedValue("Fix the login flow and verify it with tests.");
    await render(request);
    expect(latest?.canEnhance).toBe(true);

    let outcome: Awaited<ReturnType<UsePromptEnhanceResult["enhance"]>> | null = null;
    await act(async () => {
      outcome = await latest!.enhance("fix login");
    });

    expect(outcome).toEqual({
      kind: "enhanced",
      text: "Fix the login flow and verify it with tests.",
    });
    const call = textPrompt.mock.calls[0]![0] as {
      prompt: string;
      timeoutMs: number;
      ephemeral: boolean;
      harness: string;
      model?: string;
      modelSettings?: Record<string, string>;
      cwd: string;
      providerAccountId?: string;
    };
    expect(call.prompt).toContain("<<<BEGIN DRAFT>>>\nfix login\n<<<END DRAFT>>>");
    expect(call.timeoutMs).toBe(60_000);
    expect(call.ephemeral).toBe(true);
    expect(call.harness).toBe("claude");
    expect(call.model).toBe("claude-sonnet");
    expect(call.modelSettings).toEqual({ effort: "low" });
    expect(call.cwd).toBe("/repo");
    expect(call.providerAccountId).toBe("acct-1");
    expect(latest?.status).toBe("idle");
    expect(latest?.error).toBeNull();
  });

  it("returns unchanged when the model echoes the draft", async () => {
    textPrompt.mockResolvedValue("fix login");
    await render(request);
    let outcome: Awaited<ReturnType<UsePromptEnhanceResult["enhance"]>> | null = null;
    await act(async () => {
      outcome = await latest!.enhance("fix login");
    });
    expect(outcome).toEqual({ kind: "unchanged" });
  });

  it("cancels an in-flight request and ignores its late result", async () => {
    let resolvePrompt: (value: string) => void = () => {};
    let signal: AbortSignal | undefined;
    textPrompt.mockImplementation(
      (input: { signal?: AbortSignal }) =>
        new Promise<string>((resolve) => {
          signal = input.signal;
          resolvePrompt = resolve;
        }),
    );
    await render(request);
    let pending: Promise<unknown> | null = null;
    await act(async () => {
      pending = latest!.enhance("fix login");
    });
    expect(latest?.status).toBe("enhancing");
    await act(async () => {
      latest!.cancel();
    });
    expect(signal?.aborted).toBe(true);
    expect(latest?.status).toBe("idle");
    await act(async () => {
      resolvePrompt("Fix the login flow.");
      expect(await pending).toEqual({ kind: "cancelled" });
    });
  });

  it("reports a provider failure and keeps the error until dismissed", async () => {
    textPrompt.mockRejectedValue(new Error("network down"));
    await render(request);
    let outcome: Awaited<ReturnType<UsePromptEnhanceResult["enhance"]>> | null = null;
    await act(async () => {
      outcome = await latest!.enhance("fix login");
    });
    expect(outcome).toMatchObject({ kind: "failed" });
    expect(latest?.status).toBe("error");
    expect(latest?.error).toContain("Couldn't enhance the prompt");
    await act(async () => {
      latest!.clearError();
    });
    expect(latest?.status).toBe("idle");
    expect(latest?.error).toBeNull();
  });

  it("reports a timeout distinctly", async () => {
    textPrompt.mockRejectedValue(new Error("request timed out"));
    await render(request);
    await act(async () => {
      await latest!.enhance("fix login");
    });
    expect(latest?.error).toBe("Prompt enhancement timed out. Try again.");
  });

  it("uses only the on-device model after an OpenCode free limit", async () => {
    textPrompt.mockRejectedValue(
      Object.assign(new Error("Free usage limit reached."), { status: 503 }),
    );
    localRewrite.mockResolvedValue("Fix the login flow.");
    await render({ ...request, harness: "opencode", model: "opencode:opencode/big-pickle" });
    let outcome: unknown;
    await act(async () => {
      outcome = await latest!.enhance("fix login");
    });
    expect(textPrompt).toHaveBeenCalledTimes(1);
    expect(textPrompt).toHaveBeenCalledWith(expect.objectContaining({
      harness: "opencode",
      providerAccountId: "acct-1",
      model: "opencode/big-pickle",
      noTools: true,
    }));
    expect(localRewrite).toHaveBeenCalledWith("enhance_prompt_locally", { draft: "fix login" });
    expect(outcome).toEqual({ kind: "enhanced", text: "Fix the login flow.", local: true });
  });

  it("discards an on-device rewrite after cancellation", async () => {
    textPrompt.mockRejectedValue(Object.assign(new Error("Busy"), { status: 429 }));
    localRewrite.mockImplementation(async () => {
      latest!.cancel();
      return "Stale result";
    });
    await render(request);
    await act(async () => {
      expect(await latest!.enhance("fix login")).toEqual({ kind: "cancelled" });
    });
    expect(latest?.status).toBe("idle");
  });

  it("surfaces a provider HTTP refusal instead of blaming the connection", async () => {
    const refusal = Object.assign(
      new Error(
        "Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going.",
      ),
      { name: "OpenCodeHttpError", status: 503 },
    );
    textPrompt.mockRejectedValue(refusal);
    await render(request);
    let outcome: Awaited<ReturnType<UsePromptEnhanceResult["enhance"]>> | null =
      null;
    await act(async () => {
      outcome = await latest!.enhance("fix login");
    });
    expect(outcome).toMatchObject({ kind: "failed" });
    expect(latest?.error).toBe(
      "Couldn't enhance the prompt: Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going.",
    );
    expect(latest?.error).not.toContain("Check your provider connection");
  });

  it("keeps the connection hint for an HTTP error without a provider message", async () => {
    textPrompt.mockRejectedValue(
      Object.assign(new Error("OpenCode HTTP 503"), { status: 503 }),
    );
    await render(request);
    await act(async () => {
      await latest!.enhance("fix login");
    });
    expect(latest?.error).toBe(
      "Couldn't enhance the prompt. Check your provider connection and try again.",
    );
  });

  it("does not treat unrelated upstream cancellation wording as the user cancelling", async () => {
    textPrompt.mockRejectedValue(new Error("request canceled by upstream"));
    await render(request);
    await act(async () => {
      await latest!.enhance("fix login");
    });
    expect(latest?.error).toContain("Couldn't enhance the prompt");
  });

  it("maps an AbortError to the cancelled message", async () => {
    const abort = new Error("stopped");
    abort.name = "AbortError";
    textPrompt.mockRejectedValue(abort);
    await render(request);
    await act(async () => {
      await latest!.enhance("fix login");
    });
    expect(latest?.error).toBe("Prompt enhancement was cancelled.");
  });

  it("ignores empty drafts without calling the provider", async () => {
    await render(request);
    let outcome: unknown = null;
    await act(async () => {
      outcome = await latest!.enhance("   ");
    });
    expect(outcome).toEqual({ kind: "unchanged" });
    expect(textPrompt).not.toHaveBeenCalled();
  });

  it("falls back to another live text runner when the chat harness has none", async () => {
    canRunTextPrompt.mockImplementation((harness: string) => harness === "codex");
    pickTextHarnessMock.mockReturnValue("codex");
    textPrompt.mockResolvedValue("Fix the login flow.");
    await render({ harness: "grok", cwd: "/repo", model: "grok-4" });
    expect(latest?.canEnhance).toBe(true);
    await act(async () => {
      await latest!.enhance("fix login");
    });
    const call = textPrompt.mock.calls[0]![0] as {
      harness: string;
      providerAccountId?: string;
    };
    expect(call.harness).toBe("codex");
    expect(call.providerAccountId).toBeUndefined();
  });

  it("reports when no text runner is available", async () => {
    canRunTextPrompt.mockReturnValue(false);
    pickTextHarnessMock.mockReturnValue("claude");
    await render(request);
    expect(latest?.canEnhance).toBe(false);
    let outcome: unknown = null;
    await act(async () => {
      outcome = await latest!.enhance("fix login");
    });
    expect(outcome).toMatchObject({ kind: "failed" });
    expect(latest?.error).toContain("isn't available");
    expect(textPrompt).not.toHaveBeenCalled();
  });
});
