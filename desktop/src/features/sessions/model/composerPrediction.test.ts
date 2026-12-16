// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";

import {
  resetHarnessModelOverlays,
  setHarnessModels,
} from "./models";

import {
  COMPOSER_PREDICTION_RETRY_DELAYS_MS,
  COMPOSER_PREDICTION_SETTLED_LIMIT,
  COMPOSER_PREDICTION_STORE_LIMIT,
  composerPredictionEntryForResult,
  composerPredictionKey,
  composerPredictionMessages,
  composerPredictionStore,
  composerPredictionTextRequest,
  buildComposerPredictionConversation,
  fitComposerPredictionText,
  nextComposerPredictionRequest,
  resetComposerPredictionStore,
  resolveComposerPredictionTarget,
  shouldAcceptComposerPrediction,
  shouldDismissComposerPrediction,
  canShowComposerPrediction,
  type ComposerPredictionEntry,
  type ComposerPredictionMessage,
} from "./composerPrediction";

function user(id: string, text: string): ComposerPredictionMessage {
  return { id, role: "user", text };
}

function assistant(
  id: string,
  text: string,
  streaming = false,
): ComposerPredictionMessage {
  return { id, role: "assistant", text, streaming };
}

beforeEach(() => {
  resetComposerPredictionStore();
  resetHarnessModelOverlays();
  sessionStorage.clear();
});

describe("composerPredictionKey", () => {
  it("separates sessions, harnesses, models, and turns", () => {
    const base = {
      sessionId: "s1",
      harness: "claude" as const,
      model: "opus",
      turnId: "u1",
    };
    const key = composerPredictionKey(base);
    expect(composerPredictionKey({ ...base, sessionId: "s2" })).not.toBe(key);
    expect(composerPredictionKey({ ...base, harness: "codex" as const })).not.toBe(key);
    expect(composerPredictionKey({ ...base, model: "sonnet" })).not.toBe(key);
    expect(composerPredictionKey({ ...base, providerAccountId: "work" })).not.toBe(key);
    expect(composerPredictionKey({ ...base, turnId: "u2" })).not.toBe(key);
    expect(composerPredictionKey(base)).toBe(key);
  });
});

describe("composerPredictionTextRequest", () => {
  it("asks Claude with the small text model at the lowest effort", () => {
    expect(
      composerPredictionTextRequest({
        harness: "claude",
        model: "claude:opus-5-5",
        modelSettings: { effort: "xhigh", fast: "true", thinking: "true", context: "1m" },
      }),
    ).toEqual({
      model: "claude-haiku-4-5",
      modelSettings: { effort: "low" },
    });
  });

  it("asks Codex with the fast text model when its catalog offers one", () => {
    setHarnessModels("codex", [
      {
        id: "codex:gpt-5.6-sol",
        harness: "codex",
        name: "GPT-5.6 Sol",
        nativeId: "gpt-5.6-sol",
      },
      {
        id: "codex:gpt-5.6-luna",
        harness: "codex",
        name: "GPT-5.6 Luna",
        nativeId: "gpt-5.6-luna",
      },
    ]);
    expect(
      composerPredictionTextRequest({
        harness: "codex",
        model: "codex:gpt-5.6-sol",
        modelSettings: { reasoningEffort: "high", serviceTier: "priority" },
      }),
    ).toEqual({
      model: "gpt-5.6-luna",
      modelSettings: { reasoningEffort: "low" },
    });
  });

  it("falls back to the chat model at low effort without a fast model", () => {
    const settings = { effort: "high" };
    expect(
      composerPredictionTextRequest({
        harness: "cursor",
        model: "cursor:composer-2.5",
        modelSettings: settings,
      }),
    ).toEqual({
      model: "composer-2.5",
      modelSettings: { effort: "low" },
    });
  });
});

describe("composerPredictionMessages", () => {
  it("keeps only visible user and assistant text", () => {
    const messages = composerPredictionMessages([
      { id: "u1", role: "user", text: "Fix the build" },
      { id: "r1", role: "reasoning", text: "thinking" },
      { id: "t1", role: "tool", text: "output" },
      { id: "a1", role: "assistant", text: "Fixed it." },
      { id: "s1", role: "system", text: "notice" },
    ]);
    expect(messages).toEqual([
      { id: "u1", role: "user", text: "Fix the build", streaming: false },
      { id: "a1", role: "assistant", text: "Fixed it.", streaming: false },
    ]);
  });

  it("drops unsent drafts and internal blocks", () => {
    const messages = composerPredictionMessages([
      { id: "u1", role: "user", text: "Looks good to me", draft: true },
      { id: "i1", role: "user", text: "hidden", internal: true },
      { id: "u2", role: "user", text: "Send it" },
      { id: "a1", role: "assistant", text: "Sent." },
    ]);
    expect(messages.map((message) => message.id)).toEqual(["u2", "a1"]);
  });
});

describe("buildComposerPredictionConversation", () => {
  it("labels user and assistant text, oldest first", () => {
    const messages = [
      user("u1", "Fix it"),
      assistant("a1", "Done. Want me to commit?"),
      user("u2", "Commit it"),
      assistant("a2", "Committed."),
    ];
    expect(
      buildComposerPredictionConversation({
        messages,
        finalReplyMessageId: "a2",
      }),
    ).toBe(
      "User: Fix it\n\nAssistant: Done. Want me to commit?\n\nUser: Commit it\n\nAssistant: Committed.",
    );
  });

  it("groups messages the user wrote before the reply into one exchange", () => {
    const messages = [user("u1", "First"), user("u2", "Second"), assistant("a1", "Ok.")];
    expect(
      buildComposerPredictionConversation({ messages, finalReplyMessageId: "a1" }),
    ).toBe("User: First\n\nUser: Second\n\nAssistant: Ok.");
  });

  it("returns null when the user already wrote after the final reply", () => {
    const messages = [user("u1", "Fix it"), assistant("a1", "Done."), user("u2", "Next")];
    expect(
      buildComposerPredictionConversation({ messages, finalReplyMessageId: "a1" }),
    ).toBeNull();
  });

  it("returns null for a streaming, empty, or missing final reply", () => {
    const settled = [user("u1", "Fix it"), assistant("a1", "Done.")];
    expect(
      buildComposerPredictionConversation({
        messages: [user("u1", "Fix it"), assistant("a1", "Done.", true)],
        finalReplyMessageId: "a1",
      }),
    ).toBeNull();
    expect(
      buildComposerPredictionConversation({
        messages: [user("u1", "Fix it"), assistant("a1", "   ")],
        finalReplyMessageId: "a1",
      }),
    ).toBeNull();
    expect(
      buildComposerPredictionConversation({ messages: settled, finalReplyMessageId: "missing" }),
    ).toBeNull();
  });

  it("keeps the newest exchanges and drops whole older ones", () => {
    const messages: ComposerPredictionMessage[] = [];
    for (let index = 0; index < 6; index += 1) {
      messages.push(user(`u${index}`, `question ${index}`));
      messages.push(assistant(`a${index}`, `answer ${index}`));
    }
    const conversation = buildComposerPredictionConversation({
      messages,
      finalReplyMessageId: "a5",
    });
    expect(conversation).not.toBeNull();
    expect(conversation).toContain("question 2");
    expect(conversation).toContain("question 5");
    expect(conversation).not.toContain("question 1");
    expect(conversation).not.toContain("question 0");
  });

  it("keeps an oversized final reply's tail inside the budget", () => {
    const reply = `${"start ".repeat(1500)}${"end ".repeat(1500)}`.trim();
    const conversation = buildComposerPredictionConversation({
      messages: [user("u1", "Summarize it"), assistant("a1", reply)],
      finalReplyMessageId: "a1",
    });
    expect(conversation).not.toBeNull();
    expect(conversation!.length).toBeLessThanOrEqual(12_000);
    expect(conversation).toContain("[...]");
    expect(conversation!.endsWith("end end end")).toBe(true);
  });

  it("keeps the head and tail of an oversized latest request", () => {
    const request = `head ${"middle ".repeat(1000)} tail`;
    const conversation = buildComposerPredictionConversation({
      messages: [user("u1", request), assistant("a1", "Ok.")],
      finalReplyMessageId: "a1",
    });
    expect(conversation).not.toBeNull();
    expect(conversation!.length).toBeLessThanOrEqual(12_000);
    expect(conversation!.startsWith("User: head")).toBe(true);
    expect(conversation).toContain("[...]");
    expect(conversation).toContain("tail");
  });
});

describe("resolveComposerPredictionTarget", () => {
  const settled = [user("u1", "Fix the build"), assistant("a1", "Fixed. Want a commit?")];

  function resolve(overrides: Record<string, unknown> = {}) {
    return resolveComposerPredictionTarget({
      enabled: true,
      sessionId: "s1",
      harness: "claude",
      model: "opus",
      canGenerate: true,
      busy: false,
      hasPendingUserInput: false,
      messages: settled,
      ...overrides,
    });
  }

  it("targets the last settled turn", () => {
    const target = resolve();
    expect(target).not.toBeNull();
    expect(target!.key).toBe(
      composerPredictionKey({
        sessionId: "s1",
        harness: "claude",
        model: "opus",
        turnId: "u1",
      }),
    );
    expect(target!.conversation).toContain("User: Fix the build");
    expect(target!.conversation).toContain("Assistant: Fixed. Want a commit?");
  });

  it.each([
    ["disabled", { enabled: false }],
    ["busy", { busy: true }],
    ["no text generation", { canGenerate: false }],
    ["pending user input", { hasPendingUserInput: true }],
    ["no session", { sessionId: null }],
    ["no harness", { harness: null }],
  ])("returns null when %s", (_label, overrides) => {
    expect(resolve(overrides)).toBeNull();
  });

  it("returns null until the assistant replies", () => {
    expect(resolve({ messages: [user("u1", "Fix it")] })).toBeNull();
    expect(resolve({ messages: [] })).toBeNull();
  });

  it("uses the newest user turn as the key anchor", () => {
    const target = resolve({
      messages: [
        user("u1", "One"),
        assistant("a1", "Done one."),
        user("u2", "Two"),
        assistant("a2", "Done two."),
      ],
    });
    expect(target!.key.endsWith('"u2"]')).toBe(true);
    expect(target!.conversation).toContain("User: Two");
    expect(target!.conversation.endsWith("Assistant: Done two.")).toBe(true);
  });
});

describe("canShowComposerPrediction", () => {
  const visible = {
    prompt: "",
    hasAttachments: false,
    menuOpen: false,
    hasLiveTurn: false,
    hasQueuedTurns: false,
    hasPendingUserInput: false,
    isApprovalState: false,
    isReadOnly: false,
  };

  it("shows only in an empty, idle, writable composer", () => {
    expect(canShowComposerPrediction(visible)).toBe(true);
    for (const key of Object.keys(visible) as Array<keyof typeof visible>) {
      const flipped =
        key === "prompt" ? { ...visible, prompt: "typing" } : { ...visible, [key]: true };
      expect(canShowComposerPrediction(flipped)).toBe(false);
    }
  });
});

describe("shouldAcceptComposerPrediction", () => {
  const entry: ComposerPredictionEntry = { status: "ready", suggestion: "Commit it." };
  const prediction = { key: "k1", suggestion: "Commit it." };
  const event = {
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 9,
  };

  function accept(overrides: Record<string, unknown> = {}) {
    return shouldAcceptComposerPrediction({
      event,
      editorFocused: true,
      value: "",
      attachmentCount: 0,
      prediction,
      entry,
      ...overrides,
    });
  }

  it("accepts a ready suggestion into a focused empty composer", () => {
    expect(accept()).toBe(true);
  });

  it.each([
    ["a modifier is held", { event: { ...event, metaKey: true } }],
    ["the IME is composing", { event: { ...event, isComposing: true } }],
    ["the editor is not focused", { editorFocused: false }],
    ["the composer has text", { value: "hi" }],
    ["the composer has attachments", { attachmentCount: 1 }],
    ["there is no prediction", { prediction: null }],
    ["the entry is not ready", { entry: { status: "pending" } }],
    ["the suggestion changed", { prediction: { key: "k1", suggestion: "Other." } }],
  ])("refuses when %s", (_label, overrides) => {
    expect(accept(overrides as Record<string, unknown>)).toBe(false);
  });
});

describe("shouldDismissComposerPrediction", () => {
  const entry: ComposerPredictionEntry = { status: "ready", suggestion: "Commit it." };
  const prediction = { key: "k1", suggestion: "Commit it." };
  const escape = {
    key: "Escape",
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 27,
  };

  function dismiss(overrides: Record<string, unknown> = {}) {
    return shouldDismissComposerPrediction({
      event: escape,
      editorFocused: true,
      value: "",
      attachmentCount: 0,
      prediction,
      entry,
      ...overrides,
    });
  }

  it("dismisses a ready suggestion with plain Escape in a focused empty composer", () => {
    expect(dismiss()).toBe(true);
  });

  it.each([
    ["the key is not Escape", { event: { ...escape, key: "Tab" } }],
    ["a modifier is held", { event: { ...escape, metaKey: true } }],
    ["the IME is composing", { event: { ...escape, isComposing: true } }],
    ["the editor is not focused", { editorFocused: false }],
    ["the composer has text", { value: "hi" }],
    ["the composer has attachments", { attachmentCount: 1 }],
    ["there is no prediction", { prediction: null }],
    ["the suggestion is empty", { prediction: { key: "k1", suggestion: "" } }],
    ["the entry is not ready", { entry: { status: "done" } }],
    ["the suggestion changed", { prediction: { key: "k1", suggestion: "Other." } }],
  ])("refuses when %s", (_label, overrides) => {
    expect(dismiss(overrides as Record<string, unknown>)).toBe(false);
  });
});

describe("nextComposerPredictionRequest", () => {
  it("starts a first request at once and backs off after failures", () => {
    expect(nextComposerPredictionRequest({ entry: undefined, settled: false })).toEqual({
      attempt: 1,
      delayMs: 0,
    });
    expect(
      nextComposerPredictionRequest({
        entry: { status: "unavailable", attempts: 1 },
        settled: false,
      }),
    ).toEqual({ attempt: 2, delayMs: COMPOSER_PREDICTION_RETRY_DELAYS_MS[0] });
    expect(
      nextComposerPredictionRequest({
        entry: { status: "unavailable", attempts: 2 },
        settled: false,
      }),
    ).toEqual({ attempt: 3, delayMs: COMPOSER_PREDICTION_RETRY_DELAYS_MS[1] });
    expect(
      nextComposerPredictionRequest({
        entry: { status: "unavailable", attempts: 3 },
        settled: false,
      }),
    ).toEqual({ attempt: 4, delayMs: COMPOSER_PREDICTION_RETRY_DELAYS_MS[2] });
  });

  it("stops after the schedule, once retries are limited, or when settled", () => {
    expect(
      nextComposerPredictionRequest({
        entry: { status: "unavailable", attempts: 4 },
        settled: false,
      }),
    ).toBeNull();
    expect(
      nextComposerPredictionRequest({
        entry: { status: "unavailable", attempts: 2, limitRetries: true },
        settled: false,
      }),
    ).toBeNull();
    expect(nextComposerPredictionRequest({ entry: undefined, settled: true })).toBeNull();
    expect(
      nextComposerPredictionRequest({
        entry: { status: "ready", suggestion: "Hi" },
        settled: false,
      }),
    ).toBeNull();
  });
});

describe("composerPredictionEntryForResult", () => {
  it("maps a suggestion, the model's none, and failures", () => {
    expect(
      composerPredictionEntryForResult({ outcome: "suggested", suggestion: "Go on." }, 1),
    ).toEqual({ status: "ready", suggestion: "Go on." });
    expect(composerPredictionEntryForResult({ outcome: "none" }, 1)).toEqual({ status: "done" });
    expect(
      composerPredictionEntryForResult({ outcome: "failed", providersMayHaveRun: false }, 2),
    ).toEqual({ status: "unavailable", attempts: 2 });
    expect(
      composerPredictionEntryForResult({ outcome: "failed", providersMayHaveRun: true }, 2),
    ).toEqual({ status: "unavailable", attempts: 2, limitRetries: true });
  });
});

describe("composerPredictionStore", () => {
  it("keeps one entry per key and deletes on request", () => {
    composerPredictionStore.setEntry("k1", { status: "ready", suggestion: "Hi" });
    expect(composerPredictionStore.getSnapshot().entries.get("k1")).toEqual({
      status: "ready",
      suggestion: "Hi",
    });
    composerPredictionStore.deleteEntry("k1");
    expect(composerPredictionStore.getSnapshot().entries.has("k1")).toBe(false);
  });

  it("remembers settled keys and persists only those to session storage", () => {
    composerPredictionStore.setEntry("k1", { status: "done" });
    expect(composerPredictionStore.getSnapshot().settledKeys.has("k1")).toBe(true);
    const stored = JSON.parse(
      sessionStorage.getItem("vibegrid:composer-prediction-settled:v1") ?? "[]",
    ) as unknown[];
    expect(stored).toEqual(["k1"]);
    expect(sessionStorage.getItem("vibegrid:composer-prediction-settled:v1")).not.toContain(
      "suggestion",
    );
  });

  it("evicts the oldest entries past the store limit", () => {
    for (let index = 0; index < COMPOSER_PREDICTION_STORE_LIMIT + 1; index += 1) {
      composerPredictionStore.setEntry(`k${index}`, { status: "ready", suggestion: `s${index}` });
    }
    const { entries } = composerPredictionStore.getSnapshot();
    expect(entries.size).toBe(COMPOSER_PREDICTION_STORE_LIMIT);
    expect(entries.has("k0")).toBe(false);
    expect(entries.has(`k${COMPOSER_PREDICTION_STORE_LIMIT}`)).toBe(true);
  });

  it("caps settled keys at the settled limit", () => {
    for (let index = 0; index < COMPOSER_PREDICTION_SETTLED_LIMIT + 1; index += 1) {
      composerPredictionStore.setEntry(`k${index}`, { status: "done" });
    }
    expect(composerPredictionStore.getSnapshot().settledKeys.size).toBe(
      COMPOSER_PREDICTION_SETTLED_LIMIT,
    );
  });
});

describe("fitComposerPredictionText", () => {
  it("keeps text that fits unchanged", () => {
    expect(fitComposerPredictionText("Short one", (text) => text.length <= 20)).toBe("Short one");
  });

  it("cuts at a word boundary with an ellipsis", () => {
    expect(
      fitComposerPredictionText(
        "Please commit the fix and then open the pull request",
        (text) => text.length <= 20,
      ),
    ).toBe("Please commit the\u2026");
  });

  it("strips trailing punctuation before the ellipsis", () => {
    expect(fitComposerPredictionText("Please, commit, the fix", (text) => text.length <= 8)).toBe(
      "Please\u2026",
    );
  });

  it("cuts inside a single overlong word when nothing else fits", () => {
    expect(
      fitComposerPredictionText("Supercalifragilistic", (text) => text.length <= 8),
    ).toBe("Superca\u2026");
  });
});
