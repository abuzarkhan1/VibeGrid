import { beforeEach, describe, expect, it } from "vitest";

import {
  resetHarnessModelOverlays,
  setHarnessModels,
  setHarnessModelsForAccount,
  type AgentModel,
} from "./models";
import {
  defaultTextModelId,
  fastTextModelRequest,
  isFastHelperModel,
} from "./textModelRequest";

function model(
  harness: AgentModel["harness"],
  nativeId: string,
  extra: Partial<AgentModel> = {},
): AgentModel {
  return {
    id: `${harness}:${nativeId}`,
    harness,
    name: nativeId,
    nativeId,
    ...extra,
  };
}

beforeEach(() => {
  resetHarnessModelOverlays();
});

describe("isFastHelperModel", () => {
  it("recognizes small/fast model families without matching unrelated names", () => {
    expect(isFastHelperModel(model("claude", "claude-haiku-4-5"))).toBe(true);
    expect(isFastHelperModel(model("codex", "gpt-5.6-luna"))).toBe(true);
    expect(isFastHelperModel(model("opencode", "deepseek/deepseek-v4-flash"))).toBe(
      true,
    );
    expect(isFastHelperModel(model("fx", "zai/glm-5.2-fast"))).toBe(true);
    expect(isFastHelperModel(model("opencode", "minimax-m2.5"))).toBe(false);
    expect(isFastHelperModel(model("grok", "grok-4.6"))).toBe(false);
  });
});

describe("fastTextModelRequest", () => {
  it("uses the selected provider's fast model at low effort", () => {
    setHarnessModels("claude", [
      model("claude", "claude-opus-5", {
        name: "Claude Opus 5",
        settings: [
          {
            id: "effort",
            label: "Reasoning",
            kind: "select",
            value: "high",
            options: [
              { value: "low", label: "Low" },
              { value: "high", label: "High" },
            ],
          },
        ],
      }),
      model("claude", "claude-haiku-4-5", { name: "Haiku 4.5" }),
    ]);
    expect(
      fastTextModelRequest({
        harness: "claude",
        model: "claude:claude-opus-5",
        modelSettings: { effort: "high", fast: "true", thinking: "true" },
      }),
    ).toEqual({ model: "claude-haiku-4-5", modelSettings: { effort: "low" } });
  });

  it("prefers a same-provider fast sibling, then family, then provider", () => {
    setHarnessModels("opencode", [
      model("opencode", "deepseek/deepseek-v4-flash", {
        provider: { id: "openrouter", name: "OpenRouter" },
        name: "DeepSeek V4 Flash",
      }),
      model("opencode", "anthropic/claude-sonnet-4.6", {
        provider: { id: "openrouter", name: "OpenRouter" },
        name: "Claude Sonnet 4.6",
      }),
      model("opencode", "anthropic/claude-haiku-4.5", {
        provider: { id: "anthropic", name: "Anthropic" },
        name: "Claude Haiku 4.5",
      }),
      model("opencode", "openrouter/claude-haiku-4.5", {
        provider: { id: "openrouter", name: "OpenRouter" },
        name: "Claude Haiku 4.5",
      }),
    ]);
    // Same provider + same family beats both a same-provider model of another
    // family and a same-family model from another provider.
    expect(
      fastTextModelRequest({
        harness: "opencode",
        model: "opencode:anthropic/claude-sonnet-4.6",
      }),
    ).toEqual({ model: "openrouter/claude-haiku-4.5" });
  });

  it("prefers a same-family sibling over a same-provider model of another family", () => {
    setHarnessModels("opencode", [
      model("opencode", "deepseek/deepseek-v4-flash", {
        provider: { id: "openrouter", name: "OpenRouter" },
        name: "DeepSeek V4 Flash",
      }),
      model("opencode", "anthropic/claude-sonnet-4.6", {
        provider: { id: "openrouter", name: "OpenRouter" },
        name: "Claude Sonnet 4.6",
      }),
      model("opencode", "anthropic/claude-haiku-4.5", {
        provider: { id: "anthropic", name: "Anthropic" },
        name: "Claude Haiku 4.5",
      }),
    ]);
    expect(
      fastTextModelRequest({
        harness: "opencode",
        model: "opencode:anthropic/claude-sonnet-4.6",
      }),
    ).toEqual({ model: "anthropic/claude-haiku-4.5" });
  });

  it("uses the lowest advertised effort level, including minimal/off", () => {
    setHarnessModels("opencode", [
      model("opencode", "anthropic/claude-opus-4.6", {
        name: "Claude Opus 4.6",
        settings: [
          {
            id: "variant",
            label: "Variant",
            kind: "select",
            value: "high",
            options: [
              { value: "high", label: "High" },
              { value: "minimal", label: "Minimal" },
              { value: "low", label: "Low" },
            ],
          },
        ],
      }),
    ]);
    expect(
      fastTextModelRequest({
        harness: "opencode",
        model: "opencode:anthropic/claude-opus-4.6",
        modelSettings: { variant: "high" },
      }),
    ).toEqual({
      model: "anthropic/claude-opus-4.6",
      modelSettings: { variant: "minimal" },
    });
  });

  it("omits an advertised effort setting that has no options", () => {
    setHarnessModels("claude", [
      model("claude", "claude-sonnet-4.6", {
        name: "Claude Sonnet 4.6",
        settings: [
          {
            id: "effort",
            label: "Reasoning",
            kind: "select",
            value: "high",
            options: [],
          },
        ],
      }),
    ]);
    expect(
      fastTextModelRequest({
        harness: "claude",
        model: "claude:claude-sonnet-4.6",
      }),
    ).toEqual({ model: "claude-sonnet-4.6" });
  });

  it("prefers a fast sibling of the selected model family", () => {
    setHarnessModels("opencode", [
      model("opencode", "deepseek/deepseek-v4-flash", {
        provider: { id: "deepseek", name: "DeepSeek" },
        name: "DeepSeek V4 Flash",
      }),
      model("opencode", "anthropic/claude-sonnet-4.6", {
        provider: { id: "anthropic", name: "Anthropic" },
        name: "Claude Sonnet 4.6",
      }),
      model("opencode", "anthropic/claude-haiku-4.5", {
        provider: { id: "anthropic", name: "Anthropic" },
        name: "Claude Haiku 4.5",
        settings: [
          {
            id: "variant",
            label: "Variant",
            kind: "select",
            value: "high",
            options: [
              { value: "minimal", label: "Minimal" },
              { value: "low", label: "Low" },
              { value: "high", label: "High" },
            ],
          },
        ],
      }),
    ]);
    expect(
      fastTextModelRequest({
        harness: "opencode",
        model: "opencode:anthropic/claude-sonnet-4.6",
        modelSettings: { variant: "high" },
      }),
    ).toEqual({
      model: "anthropic/claude-haiku-4.5",
      modelSettings: { variant: "minimal" },
    });
  });

  it("falls back to the chat model at its lowest supported effort", () => {
    expect(
      fastTextModelRequest({
        harness: "grok",
        model: "grok:grok-4.6",
        modelSettings: { effort: "xhigh" },
      }),
    ).toEqual({ model: "grok-4.6", modelSettings: { effort: "low" } });
    expect(
      fastTextModelRequest({
        harness: "cursor",
        model: "cursor:composer-2.5",
        modelSettings: { effort: "high" },
      }),
    ).toEqual({ model: "composer-2.5", modelSettings: { effort: "low" } });
  });

  it("keeps an unknown chat model's native id with the provider's low effort", () => {
    expect(
      fastTextModelRequest({ harness: "codex", model: "gpt-5" }),
    ).toEqual({
      model: "gpt-5",
      modelSettings: { reasoningEffort: "low" },
    });
  });

  it("uses a fallback runner's fast model when no chat model is known", () => {
    setHarnessModels("codex", [
      model("codex", "gpt-5.6-sol", { name: "GPT-5.6 Sol" }),
      model("codex", "gpt-5.6-luna", { name: "GPT-5.6 Luna" }),
    ]);
    expect(fastTextModelRequest({ harness: "codex" })).toEqual({
      model: "gpt-5.6-luna",
      modelSettings: { reasoningEffort: "low" },
    });
  });

  it("reads the selected provider account's catalog", () => {
    setHarnessModels("codex", [model("codex", "gpt-5.6-sol")]);
    setHarnessModelsForAccount("codex", "work", [
      model("codex", "gpt-5.6-sol"),
      model("codex", "gpt-5.6-luna"),
    ]);
    expect(
      fastTextModelRequest({
        harness: "codex",
        model: "codex:gpt-5.6-sol",
        providerAccountId: "work",
      }),
    ).toEqual({
      model: "gpt-5.6-luna",
      modelSettings: { reasoningEffort: "low" },
    });
    expect(
      fastTextModelRequest({
        harness: "codex",
        model: "codex:gpt-5.6-sol",
      }),
    ).toEqual({
      model: "gpt-5.6-sol",
      modelSettings: { reasoningEffort: "low" },
    });
  });

  it("uses the pi thinking setting at its lowest level", () => {
    setHarnessModels("pi", [
      model("pi", "anthropic/claude-sonnet-4.6", { name: "Claude Sonnet 4.6" }),
      model("pi", "openai/gpt-5.6-luna", { name: "GPT-5.6 Luna" }),
    ]);
    expect(
      fastTextModelRequest({ harness: "pi", model: "pi:default" }),
    ).toEqual({
      model: "openai/gpt-5.6-luna",
      modelSettings: { thinking: "low" },
    });
  });
});

describe("defaultTextModelId", () => {
  it("prefers a provider's fast model, else its catalog default", () => {
    expect(defaultTextModelId("claude")).toBe("claude-haiku-4-5");
    expect(defaultTextModelId("cursor")).toBe("composer-2.5");
    expect(defaultTextModelId("grok")).toBe("grok-4.6");
    expect(defaultTextModelId("opencode")).toBe("deepseek-v4-flash");
    expect(defaultTextModelId("codex")).toBeUndefined();
    expect(defaultTextModelId("pi")).toBeUndefined();
  });

  it("reads the account-scoped catalog", () => {
    setHarnessModelsForAccount("codex", "work", [
      model("codex", "gpt-5.6-sol"),
      model("codex", "gpt-5.6-luna"),
    ]);
    expect(defaultTextModelId("codex", "work")).toBe("gpt-5.6-luna");
    expect(defaultTextModelId("codex")).toBeUndefined();
  });
});
