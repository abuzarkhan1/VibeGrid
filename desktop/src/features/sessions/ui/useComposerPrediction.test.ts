// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const textPrompt = vi.hoisted(() => vi.fn());
const canRunTextPrompt = vi.hoisted(() => vi.fn((_harness: string) => true));
const pickTextHarness = vi.hoisted(() => vi.fn((harness: string) => harness));

vi.mock("../../../integrations/harness", () => ({
  canRunHarnessTextPrompt: canRunTextPrompt,
  pickTextHarness,
  runHarnessTextPrompt: textPrompt,
}));

import {
  composerPredictionStore,
  resetComposerPredictionStore,
  type ComposerPredictionTarget,
} from "../model/composerPrediction";
import {
  resolveComposerPredictionHarness,
  useComposerPrediction,
  type ComposerPredictionRequest,
  type UseComposerPredictionResult,
} from "./useComposerPrediction";

type HookInput = Parameters<typeof useComposerPrediction>[0];

let latest: UseComposerPredictionResult | null = null;

function Probe({ input }: { input: HookInput }) {
  latest = useComposerPrediction(input);
  return null;
}

const target: ComposerPredictionTarget = {
  key: '["s1","claude","claude-sonnet","u1"]',
  sessionId: "s1",
  turnId: "u1",
  conversation: "User: Fix it\n\nAssistant: Done. Want me to commit?",
};

const request: ComposerPredictionRequest = {
  harness: "claude",
  cwd: "/repo",
  providerAccountId: "acct-2",
  model: "claude-sonnet",
};

describe("useComposerPrediction", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    resetComposerPredictionStore();
    textPrompt.mockReset();
    canRunTextPrompt.mockReset().mockImplementation(() => true);
    pickTextHarness.mockReset().mockImplementation((harness: string) => harness);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function render(input: HookInput) {
    await act(async () => root.render(createElement(Probe, { input })));
  }

  async function advance(ms: number) {
    await act(async () => {
      vi.advanceTimersByTime(ms);
    });
  }

  it("waits one second before spawning, then stores the ready suggestion", async () => {
    textPrompt.mockResolvedValue('{"suggestion":"Commit it and open a PR."}');
    await render({ target, canShow: true, request });

    await advance(999);
    expect(textPrompt).not.toHaveBeenCalled();
    await advance(1);

    expect(textPrompt).toHaveBeenCalledTimes(1);
    const call = textPrompt.mock.calls[0]![0] as {
      prompt: string;
      timeoutMs: number;
      ephemeral: boolean;
      harness: string;
      model?: string;
      modelSettings?: Record<string, string>;
      cwd: string;
    };
    expect(call.prompt).toContain("User: Fix it");
    expect(call.timeoutMs).toBe(20_000);
    expect(call.ephemeral).toBe(true);
    expect(call.harness).toBe("claude");
    expect(call.providerAccountId).toBe("acct-2");
    // The chat's own model would bill the user for a throwaway suggestion.
    expect(call.model).toBe("claude-haiku-4-5");
    expect(call.modelSettings).toEqual({ effort: "low" });
    expect(call.cwd).toBe("/repo");
    expect(latest?.suggestion).toBe("Commit it and open a PR.");
    expect(latest?.readEntry(target.key)?.status).toBe("ready");
  });

  it("retries failures on the parity schedule and then stops", async () => {
    textPrompt.mockRejectedValue(new Error("provider failed"));
    await render({ target, canShow: true, request });
    await advance(1_000);
    expect(textPrompt).toHaveBeenCalledTimes(1);

    await advance(3_000);
    expect(textPrompt).toHaveBeenCalledTimes(2);
    await advance(6_000);
    expect(textPrompt).toHaveBeenCalledTimes(3);
    await advance(16_000);
    expect(textPrompt).toHaveBeenCalledTimes(4);
    await advance(60_000);
    expect(textPrompt).toHaveBeenCalledTimes(4);
    expect(latest?.readEntry(target.key)?.status).toBe("unavailable");
  });

  it("does not request while the composer cannot show the ghost", async () => {
    textPrompt.mockResolvedValue('{"suggestion":"Commit it."}');
    await render({ target, canShow: false, request });
    await advance(5_000);
    expect(textPrompt).not.toHaveBeenCalled();

    await render({ target, canShow: true, request });
    await advance(1_000);
    expect(textPrompt).toHaveBeenCalledTimes(1);
    expect(latest?.suggestion).toBe("Commit it.");
  });

  it("accepting settles the turn and hides the suggestion", async () => {
    textPrompt.mockResolvedValue('{"suggestion":"Commit it."}');
    await render({ target, canShow: true, request });
    await advance(1_000);
    expect(latest?.suggestion).toBe("Commit it.");

    await act(async () => {
      latest?.accept({ key: target.key, suggestion: "Commit it." });
    });
    expect(latest?.suggestion).toBeNull();
    expect(latest?.readEntry(target.key)?.status).toBe("done");
  });

  it("dismissing settles the turn like accepting and never asks again", async () => {
    textPrompt.mockResolvedValue('{"suggestion":"Commit it."}');
    await render({ target, canShow: true, request });
    await advance(1_000);
    expect(latest?.suggestion).toBe("Commit it.");

    await act(async () => {
      latest?.dismiss({ key: target.key, suggestion: "Commit it." });
    });
    expect(latest?.suggestion).toBeNull();
    expect(latest?.readEntry(target.key)?.status).toBe("done");
    expect(composerPredictionStore.getSnapshot().settledKeys.has(target.key)).toBe(true);

    await render({ target, canShow: true, request });
    await advance(60_000);
    expect(textPrompt).toHaveBeenCalledTimes(1);
  });

  it("drops an answer that arrives after the turn moved on", async () => {
    const resolvers: Array<(value: string) => void> = [];
    textPrompt.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const nextTarget: ComposerPredictionTarget = {
      ...target,
      key: '["s1","claude","claude-sonnet","u2"]',
      turnId: "u2",
      conversation: "User: Next\n\nAssistant: On it.",
    };

    await render({ target, canShow: true, request });
    await advance(1_000);
    expect(resolvers).toHaveLength(1);

    await render({ target: nextTarget, canShow: true, request });
    await advance(1_000);
    expect(resolvers).toHaveLength(2);

    await act(async () => {
      resolvers[0]!("Stale answer.");
    });
    expect(latest?.readEntry(target.key)).toBeUndefined();

    await act(async () => {
      resolvers[1]!('{"suggestion":"Ship it."}');
    });
    expect(latest?.suggestion).toBe("Ship it.");
  });

  it("never requests without a target", async () => {
    await render({ target: null, canShow: true, request });
    await advance(10_000);
    expect(textPrompt).not.toHaveBeenCalled();
  });

  it("runs on another live text provider when the chat harness has no text runner", async () => {
    canRunTextPrompt.mockImplementation((harness: string) => harness === "codex");
    pickTextHarness.mockReturnValue("codex");
    textPrompt.mockResolvedValue('{"suggestion":"Run the tests."}');
    const fallbackRequest: ComposerPredictionRequest = {
      harness: "fx",
      cwd: "/repo",
      providerAccountId: "acct-fx",
      model: "fx:model-x",
      modelSettings: { effort: "high" },
    };

    await render({ target, canShow: true, request: fallbackRequest });
    await advance(1_000);

    expect(textPrompt).toHaveBeenCalledTimes(1);
    const call = textPrompt.mock.calls[0]![0] as {
      harness: string;
      providerAccountId?: string;
      model?: string;
      modelSettings?: Record<string, string>;
    };
    expect(call.harness).toBe("codex");
    // The fallback uses its own login, catalog model, and low-effort settings.
    expect(call.providerAccountId).toBeUndefined();
    expect(call.model).not.toBe("fx:model-x");
    expect(call.modelSettings).not.toEqual({ effort: "high" });
    expect(latest?.suggestion).toBe("Run the tests.");
  });

  it("starts no request when no provider can run a text prompt", async () => {
    canRunTextPrompt.mockReturnValue(false);
    pickTextHarness.mockReturnValue("claude");
    await render({ target, canShow: true, request });

    await advance(10_000);
    expect(textPrompt).not.toHaveBeenCalled();
    expect(latest?.suggestion).toBeNull();
  });

  it("resolves the chat provider first, then any live text-capable fallback", () => {
    canRunTextPrompt.mockImplementation((harness: string) => harness === "claude");
    pickTextHarness.mockReturnValue("codex");
    expect(resolveComposerPredictionHarness("claude")).toBe("claude");
    expect(pickTextHarness).not.toHaveBeenCalled();

    canRunTextPrompt.mockImplementation((harness: string) => harness === "codex");
    pickTextHarness.mockReturnValue("codex");
    expect(resolveComposerPredictionHarness("fx")).toBe("codex");

    canRunTextPrompt.mockReturnValue(false);
    pickTextHarness.mockReturnValue("claude");
    expect(resolveComposerPredictionHarness("fx")).toBeNull();
  });
});
