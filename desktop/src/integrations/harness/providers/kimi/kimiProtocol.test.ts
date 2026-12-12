import { describe, expect, it } from "vitest";
import {
  harnessSupportsAttachments,
  RUNTIME_MODES,
} from "../../../../features/sessions/model/session";
import { ATTACHMENT_ONLY_PROMPT } from "../../../../features/sessions/model/attachments";
import * as kimi from "./kimiProtocol";

const KIMI_MODES = ["default", "auto-accept", "plan", "auto_edit", "yolo"];

describe("kimi ACP protocol", () => {
  it("keeps the agent in default mode for every runtime mode", () => {
    // Kimi would otherwise grant the server filesystem and command rights the
    // approval prompt is supposed to gate, so no runtime mode escalates it.
    expect(
      RUNTIME_MODES.map((runtimeMode) =>
        kimi.kimiModeId(runtimeMode, false, KIMI_MODES),
      ),
    ).toEqual(RUNTIME_MODES.map(() => "default"));
  });

  it("selects plan only when planning and the server advertises it", () => {
    for (const runtimeMode of RUNTIME_MODES) {
      expect(kimi.kimiModeId(runtimeMode, true, KIMI_MODES)).toBe("plan");
    }
    expect(kimi.kimiModeId("supervised", true, ["default", "auto_edit"])).toBe(
      "default",
    );
    expect(kimi.kimiModeId("supervised", true)).toBe("default");
    expect(kimi.kimiModeId("full-access")).toBe("default");
  });

  it("reads advertised modes and ignores malformed entries", () => {
    expect(
      kimi.availableModesFromSessionSetup({
        modes: {
          availableModes: [{ id: "default" }, { id: "plan" }, {}, { id: " " }],
        },
      }),
    ).toEqual(["default", "plan"]);
    expect(kimi.availableModesFromSessionSetup(null)).toEqual([]);
    expect(kimi.availableModesFromSessionSetup({ modes: {} })).toEqual([]);
  });

  it("starts ACP in the session workspace", () => {
    expect(kimi.kimiSpawnCwd("/opt/homebrew/bin/kimi", "/repo")).toBe("/repo");
    expect(kimi.kimiSpawnCwd("kimi", "/repo")).toBe("/repo");
  });

  it("delivers image-only prompts and leaves attachments enabled", () => {
    const image = {
      id: "image",
      name: "image.png",
      kind: "image",
      mimeType: "image/png",
      size: 4,
      data: "aGV5",
    } as const;
    expect(harnessSupportsAttachments("kimi")).toBe(true);
    expect(kimi.kimiPromptBlocks("", [image])).toEqual([
      { type: "text", text: ATTACHMENT_ONLY_PROMPT },
      { type: "image", mimeType: "image/png", data: "aGV5" },
    ]);
    expect(kimi.kimiPromptBlocks(" hi ")).toEqual([{ type: "text", text: "hi" }]);
    expect(kimi.kimiPromptBlocks("  ")).toEqual([]);
  });

  it("extracts session IDs and rejects malformed IDs", () => {
    for (const key of ["sessionId", "session_id", "id"]) {
      expect(kimi.sessionIdFromResult({ [key]: " S1 " })).toBe("S1");
    }
    for (const raw of [null, {}, { sessionId: " " }, { sessionId: 42 }]) {
      expect(kimi.sessionIdFromResult(raw)).toBeUndefined();
    }
  });

  it("resolves config IDs by category without selecting the provider", () => {
    const options = kimi.readConfigOptions([
      null,
      {},
      { id: "provider", category: "model" },
      { id: "model_picker", category: "model", currentValue: "m1" },
      { id: "thinking", category: "thought_level", currentValue: "high" },
    ]);
    expect(options).toHaveLength(3);
    expect(kimi.extractModelConfigId(options)).toBe("model_picker");
    expect(kimi.extractModelConfigId([])).toBe("model");
    expect(kimi.resolveSettingConfigId(options, "effort")).toBe("thinking");
    expect(kimi.resolveSettingConfigId(options, "reasoning")).toBe("thinking");
    expect(kimi.resolveSettingConfigId(options, "THINKING")).toBe("thinking");
    expect(kimi.resolveSettingConfigId(options, "missing")).toBeUndefined();
  });

  it("never picks a boolean option as the model selector", () => {
    // A boolean typed "model" would coerce any model id to false in
    // set_config_option, so it must not win over a real selector.
    const options = kimi.readConfigOptions([
      { id: "model", type: "boolean", currentValue: true },
      { id: "model_select", category: "model", currentValue: "m1" },
    ]);
    expect(kimi.extractModelConfigId(options)).toBe("model_select");
  });

  it("discovers live models and thinking levels, including grouped choices", () => {
    const models = kimi.modelsFromSessionNew({
      configOptions: [
        {
          id: "model",
          category: "model",
          options: [
            {
              group: "provider",
              options: [
                { value: "m1", name: "Model One" },
                { value: "m2", name: "Model Two" },
              ],
            },
          ],
        },
        {
          id: "thinking",
          category: "thought_level",
          currentValue: "high",
          options: [
            { value: "low", name: "Low" },
            { value: "high", name: "High" },
            { value: "max", name: "Max" },
          ],
        },
      ],
    });
    expect(models.map((model) => model.id)).toEqual(["kimi:m1", "kimi:m2"]);
    expect(models[0]).toMatchObject({
      harness: "kimi",
      name: "Model One",
      nativeId: "m1",
      settings: [
        {
          id: "effort",
          value: "high",
          options: [
            { value: "low", label: "Low" },
            { value: "high", label: "High" },
            { value: "max", label: "Max" },
          ],
        },
      ],
    });
    expect(kimi.modelsFromSessionNew(null)).toEqual([]);
  });

  it("falls back to top-level ACP models without inventing reasoning controls", () => {
    expect(
      kimi.modelsFromSessionNew({
        models: {
          availableModels: [{ modelId: "k2", name: "Kimi K2" }],
        },
      }),
    ).toEqual([
      {
        id: "kimi:k2",
        harness: "kimi",
        nativeId: "k2",
        name: "Kimi K2",
      },
    ]);
  });

  it("keeps one entry per model id, letting the last label win", () => {
    // A server that repeats an id is describing the same model twice; the
    // dedupe keys on the id so the catalog never lists it twice.
    const models = kimi.modelsFromSessionNew({
      configOptions: [
        {
          id: "model",
          category: "model",
          options: [
            { value: "m1", name: "Model One" },
            { value: "m1", name: "Model One again" },
          ],
        },
      ],
    });
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({ id: "kimi:m1", nativeId: "m1" });
  });

  it("uses opaque permission IDs by semantic kind and never fabricates an ID", () => {
    const request = kimi.permissionRequestFromAcp({
      toolCall: { toolCallId: "t1", title: "Write file", kind: "edit" },
      options: [
        { optionId: "yes-7", kind: "allow_once" },
        { optionId: "no-9", kind: "reject_once" },
      ],
    });
    expect(request).toMatchObject({ callId: "t1", kind: "edit" });
    expect(
      kimi.permissionOptionId("allow", request.optionIds, request.optionKinds),
    ).toBe("yes-7");
    expect(
      kimi.permissionOptionId("deny", request.optionIds, request.optionKinds),
    ).toBe("no-9");
    expect(kimi.permissionOptionId("deny", ["allow_once"])).toBeNull();
    expect(kimi.permissionOptionId("allow", [])).toBeNull();
    expect(
      kimi.autoPermissionOption(
        "supervised",
        "edit",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBeNull();
    expect(
      kimi.autoPermissionOption(
        "auto",
        "execute",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBeNull();
    expect(
      kimi.autoPermissionOption(
        "auto-accept-edits",
        "execute",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBeNull();
    expect(
      kimi.autoPermissionOption(
        "auto-accept-edits",
        "edit",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBe("yes-7");
    expect(
      kimi.autoPermissionOption(
        "full-access",
        "execute",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBe("yes-7");
  });

  it("reads snake_case permission payloads", () => {
    const request = kimi.permissionRequestFromAcp({
      tool_call: { tool_call_id: "t2", kind: "execute" },
      options: [{ option_id: "allow", kind: "allow_once" }],
    });
    expect(request.callId).toBe("t2");
    expect(request.kind).toBe("execute");
    expect(request.optionIds).toEqual(["allow"]);
    expect(request.optionKinds).toEqual({ allow: "allow_once" });
  });

  it("titles an execute request without a command as a shell row", () => {
    // An execute tool with no extractable command has nothing to show but the
    // fact that it is a shell call, so the server's own title is not trusted.
    expect(
      kimi.permissionRequestFromAcp({
        tool_call: { tool_call_id: "t3", kind: "execute" },
        title: "Run command",
      }).title,
    ).toBe("Shell");
  });

  it("falls back to a generic title when the request says nothing", () => {
    expect(kimi.permissionRequestFromAcp({}).title).toBe("Permission");
    expect(kimi.permissionRequestFromAcp(null).optionIds).toEqual([]);
  });

  it("maps text, reasoning, tools and plans", () => {
    const parse = (update: unknown) => kimi.eventsFromAcpUpdate({ update });
    expect(
      parse({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "hi" },
      }),
    ).toEqual([{ type: "message.delta", text: "hi" }]);
    expect(
      parse({ sessionUpdate: "agent_thought_chunk", content: { text: "think" } }),
    ).toEqual([{ type: "reasoning.delta", text: "think" }]);
    expect(
      parse({
        sessionUpdate: "tool_call",
        toolCallId: "t",
        title: "Read file",
        kind: "read",
        status: "completed",
      }),
    ).toMatchObject([
      { type: "tool.updated", callId: "t", kind: "read", status: "completed" },
    ]);
    expect(
      parse({
        sessionUpdate: "plan",
        entries: [{ content: "Check code", status: "pending" }],
      }),
    ).toMatchObject([{ type: "tasks.updated", items: [{ text: "Check code" }] }]);
    expect(
      parse({ sessionUpdate: "available_commands_update", availableCommands: [] }),
    ).toEqual([]);
  });

  it("drops a tool update that carries no call id", () => {
    // Without a call id there is nothing to merge the update into, so emitting
    // it would create a second tool row for the same call.
    expect(
      kimi.eventsFromAcpUpdate({
        update: { sessionUpdate: "tool_call", title: "Read file" },
      }),
    ).toEqual([]);
  });

  it("reports context and token metrics from a usage update", () => {
    const events = kimi.eventsFromAcpUpdate({
      update: {
        sessionUpdate: "usage",
        usage: {
          used: 1_000,
          window: 200_000,
          inputTokens: 800,
          outputTokens: 200,
          cacheReadTokens: 400,
        },
      },
    });
    expect(events).toContainEqual({ type: "context", used: 1_000, window: 200_000 });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "turn.metrics",
        inputTokens: 800,
        outputTokens: 200,
        cacheReadTokens: 400,
      }),
    );
  });

  it("sums split input and output tokens when no total is reported", () => {
    const events = kimi.eventsFromAcpUpdate({
      update: { sessionUpdate: "usage", inputTokens: 600, outputTokens: 400 },
    });
    expect(events).toContainEqual({ type: "context", used: 1_000 });
  });

  it("ignores an update with no usage fields at all", () => {
    expect(
      kimi.eventsFromAcpUpdate({ update: { sessionUpdate: "something_else" } }),
    ).toEqual([]);
  });
});
