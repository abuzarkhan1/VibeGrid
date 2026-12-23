import { describe, expect, it } from "vitest";
import {
  alysisModeId,
  eventsFromAcpUpdate,
  isAlysisBroadWorkspaceError,
  isDegradedAlysisPlanCatalog,
  modelsFromSessionNew,
  permissionOptionId,
  permissionRequestFromAcp,
} from "./alysisProtocol";

describe("Alysis Code ACP protocol", () => {
  it("maps planning to read_only and full access to auto, never escalating planning to auto", () => {
    const modes = ["default", "auto", "read_only"];
    expect(alysisModeId("supervised", false, modes)).toBe("default");
    expect(alysisModeId("supervised", true, modes)).toBe("read_only");
    expect(alysisModeId("full-access", true, modes)).toBe("read_only");
    expect(alysisModeId("full-access", false, modes)).toBe("auto");
    expect(alysisModeId("auto", false, modes)).toBe("default");
    expect(alysisModeId("full-access", false, ["default"])).toBe("default");
    expect(alysisModeId("supervised", true, ["default"])).toBe("default");
    expect(alysisModeId("full-access", true, ["default", "auto"])).toBe("default");
    expect(alysisModeId("supervised", true, ["default", "plan"])).toBe("default");
  });

  it("recognizes both Alysis broad-workspace rejection errors", () => {
    expect(isAlysisBroadWorkspaceError("home directory is a broad workspace")).toBe(true);
    expect(
      isAlysisBroadWorkspaceError("plain directory has many top-level entries"),
    ).toBe(true);
    expect(isAlysisBroadWorkspaceError("Authentication required")).toBe(false);
  });

  it("discovers models from session/new configOptions", () => {
    const models = modelsFromSessionNew({
      configOptions: [
        { id: "mode", category: "mode", options: [{ value: "default", name: "Ask" }] },
        {
          id: "model",
          category: "model",
          options: [{ value: "auto", name: "Auto" }, { value: "maxi", name: "Maxi" }],
        },
      ],
    });
    expect(models).toMatchObject([
      { id: "alysis:auto", harness: "alysis", nativeId: "auto" },
      { id: "alysis:maxi", harness: "alysis", nativeId: "maxi" },
    ]);
  });

  it("parses grouped aiSources catalogs and flags offline plan-only stubs", () => {
    const singlePlanRaw = {
      configOptions: [
        {
          id: "model",
          category: "model",
          currentValue: "auto",
          options: [
            {
              group: "alysis",
              name: "Alysis",
              _meta: { alysis: { kind: "plan" } },
              options: [
                { value: "auto", name: "Auto" },
                { value: "deepseek-flash", name: "DeepSeek V4.1 Flash" },
                { value: "claude-haiku-5-5", name: "Claude Haiku 5.5" },
              ],
            },
          ],
        },
      ],
    };
    const singlePlanModels = modelsFromSessionNew(singlePlanRaw);
    expect(singlePlanModels).toEqual([
      { id: "alysis:auto", harness: "alysis", name: "Auto", nativeId: "auto" },
      {
        id: "alysis:deepseek-flash",
        harness: "alysis",
        name: "DeepSeek V4.1 Flash",
        nativeId: "deepseek-flash",
      },
      {
        id: "alysis:claude-haiku-5-5",
        harness: "alysis",
        name: "Claude Haiku 5.5",
        nativeId: "claude-haiku-5-5",
      },
    ]);
    expect(isDegradedAlysisPlanCatalog(singlePlanRaw, singlePlanModels)).toBe(false);

    const multiSourceRaw = {
      configOptions: [
        {
          id: "model",
          category: "model",
          currentValue: "auto",
          options: [
            {
              group: "alysis",
              name: "Alysis",
              _meta: { alysis: { kind: "plan" } },
              options: [
                { value: "auto", name: "Auto" },
                { value: "deepseek-flash", name: "DeepSeek V4.1 Flash" },
              ],
            },
            {
              group: "openai",
              name: "OpenAI",
              _meta: { alysis: { kind: "key" } },
              options: [{ value: "openai::gpt-5.4", name: "GPT-5.4" }],
            },
          ],
        },
      ],
    };
    expect(modelsFromSessionNew(multiSourceRaw)).toEqual([
      {
        id: "alysis:auto",
        harness: "alysis",
        name: "Auto",
        nativeId: "auto",
        provider: { id: "alysis", name: "Alysis" },
      },
      {
        id: "alysis:deepseek-flash",
        harness: "alysis",
        name: "DeepSeek V4.1 Flash",
        nativeId: "deepseek-flash",
        provider: { id: "alysis", name: "Alysis" },
      },
      {
        id: "alysis:openai::gpt-5.4",
        harness: "alysis",
        name: "GPT-5.4",
        nativeId: "openai::gpt-5.4",
        provider: { id: "openai", name: "OpenAI" },
      },
    ]);

    const degradedRaw = {
      configOptions: [
        {
          id: "model",
          category: "model",
          currentValue: "auto",
          options: [
            {
              group: "alysis",
              name: "Alysis",
              _meta: { alysis: { kind: "plan" } },
              options: [{ value: "auto", name: "Auto" }],
            },
          ],
        },
      ],
    };
    const degradedModels = modelsFromSessionNew(degradedRaw);
    expect(isDegradedAlysisPlanCatalog(degradedRaw, degradedModels)).toBe(true);
  });

  it("parses streaming updates and permission options", () => {
    expect(
      eventsFromAcpUpdate({
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Hello" },
        },
      }),
    ).toEqual([{ type: "message.delta", text: "Hello" }]);

    const request = permissionRequestFromAcp({
      toolCall: { kind: "execute", title: "Run command" },
      options: [
        { optionId: "opaque-yes", kind: "allow_once" },
        { optionId: "opaque-no", kind: "reject_once" },
      ],
    });
    expect(permissionOptionId("allow", request.optionIds, request.optionKinds)).toBe("opaque-yes");
    expect(permissionOptionId("deny", request.optionIds, request.optionKinds)).toBe("opaque-no");
  });

  it("handles configId, mixed flat and grouped options, and blank or non-string labels", () => {
    const raw = {
      configOptions: [
        {
          configId: "model",
          category: "model",
          currentValue: "auto",
          options: [
            { value: "auto", name: "   ", label: "Auto Choice" },
            {
              group: "openai",
              name: "OpenAI",
              options: [
                { value: "openai::gpt-5", name: {} },
                { value: "openai::gpt-5-mini", name: "" },
              ],
            },
          ],
        },
        {
          configId: "thought_level",
          category: "thought_level",
          currentValue: "medium",
          options: [
            { value: "low", name: "Low" },
            { value: "medium", name: "Medium" },
          ],
        },
      ],
    };

    const models = modelsFromSessionNew(raw);
    expect(models.map((m) => [m.nativeId, m.name, m.provider?.name])).toEqual([
      ["auto", "Auto Choice", "Alysis"],
      ["openai::gpt-5", "openai::gpt-5", "OpenAI"],
      ["openai::gpt-5-mini", "openai::gpt-5-mini", "OpenAI"],
    ]);
    expect(models[0]?.settings?.map((s) => s.id)).toEqual(["effort"]);
  });
});
