import { describe, expect, it } from "vitest";
import {
  harnessSupportsAttachments,
  RUNTIME_MODES,
} from "../../../../features/sessions/model/session";
import { ATTACHMENT_ONLY_PROMPT } from "../../../../features/sessions/model/attachments";
import * as commandcode from "./commandcodeProtocol";

const COMMANDCODE_MODES = [
  "default",
  "auto-accept",
  "plan",
  "auto_edit",
  "yolo",
];

describe("commandcode ACP protocol", () => {
  it("owns its own model identity rather than inheriting another provider's", () => {
    // This module used to re-export kimi's protocol and rewrite the ids, so a
    // kimi change silently changed commandcode. It now parses independently.
    const models = commandcode.modelsFromSessionNew({
      configOptions: [
        {
          id: "model",
          category: "model",
          options: [{ value: "m1", name: "Model one" }],
        },
      ],
    });
    expect(models).toMatchObject([
      { id: "commandcode:m1", harness: "commandcode", nativeId: "m1" },
    ]);
    expect(models.every((model) => model.harness === "commandcode")).toBe(true);
    expect(models.some((model) => model.id.startsWith("kimi:"))).toBe(false);
  });

  it("returns no models when the session advertises none", () => {
    expect(commandcode.modelsFromSessionNew({})).toEqual([]);
    expect(commandcode.modelsFromSessionNew(null)).toEqual([]);
  });

  it("keeps the agent in default mode for every runtime mode", () => {
    expect(
      RUNTIME_MODES.map((runtimeMode) =>
        commandcode.commandcodeModeId(runtimeMode, false, COMMANDCODE_MODES),
      ),
    ).toEqual(RUNTIME_MODES.map(() => "default"));
  });

  it("selects plan only when planning and the server advertises it", () => {
    for (const runtimeMode of RUNTIME_MODES) {
      expect(
        commandcode.commandcodeModeId(runtimeMode, true, COMMANDCODE_MODES),
      ).toBe("plan");
    }
    expect(
      commandcode.commandcodeModeId("supervised", true, ["default"]),
    ).toBe("default");
    expect(commandcode.commandcodeModeId("full-access")).toBe("default");
  });

  it("reads advertised modes and ignores malformed entries", () => {
    expect(
      commandcode.availableModesFromSessionSetup({
        modes: {
          availableModes: [{ id: "default" }, { id: "plan" }, {}, { id: " " }],
        },
      }),
    ).toEqual(["default", "plan"]);
    expect(commandcode.availableModesFromSessionSetup(null)).toEqual([]);
  });

  it("starts ACP in the session workspace", () => {
    expect(
      commandcode.commandcodeSpawnCwd("/opt/homebrew/bin/commandcode", "/repo"),
    ).toBe("/repo");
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
    expect(harnessSupportsAttachments("commandcode")).toBe(true);
    expect(commandcode.commandcodePromptBlocks("", [image])).toEqual([
      { type: "text", text: ATTACHMENT_ONLY_PROMPT },
      { type: "image", mimeType: "image/png", data: "aGV5" },
    ]);
    expect(commandcode.commandcodePromptBlocks(" hi ")).toEqual([
      { type: "text", text: "hi" },
    ]);
  });

  it("extracts session IDs and rejects malformed IDs", () => {
    for (const key of ["sessionId", "session_id", "id"]) {
      expect(commandcode.sessionIdFromResult({ [key]: " S1 " })).toBe("S1");
    }
    for (const raw of [null, {}, { sessionId: " " }, { sessionId: 42 }]) {
      expect(commandcode.sessionIdFromResult(raw)).toBeUndefined();
    }
  });

  it("resolves config IDs by category without selecting the provider", () => {
    const options = commandcode.readConfigOptions([
      null,
      {},
      { id: "provider", category: "model" },
      { id: "model_picker", category: "model", currentValue: "m1" },
      { id: "thinking", category: "thought_level", currentValue: "high" },
    ]);
    expect(options).toHaveLength(3);
    expect(commandcode.extractModelConfigId(options)).toBe("model_picker");
    expect(commandcode.extractModelConfigId([])).toBe("model");
    expect(commandcode.resolveSettingConfigId(options, "effort")).toBe("thinking");
    expect(commandcode.resolveSettingConfigId(options, "missing")).toBeUndefined();
  });

  it("discovers live models and thinking levels under its own prefix", () => {
    const models = commandcode.modelsFromSessionNew({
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
          ],
        },
      ],
    });
    expect(models.map((model) => model.id)).toEqual([
      "commandcode:m1",
      "commandcode:m2",
    ]);
    expect(models[0]).toMatchObject({
      harness: "commandcode",
      name: "Model One",
      nativeId: "m1",
      settings: [{ id: "effort", value: "high" }],
    });
  });

  it("falls back to top-level ACP models without inventing reasoning controls", () => {
    expect(
      commandcode.modelsFromSessionNew({
        models: { availableModels: [{ modelId: "c1", name: "CommandCode One" }] },
      }),
    ).toEqual([
      {
        id: "commandcode:c1",
        harness: "commandcode",
        nativeId: "c1",
        name: "CommandCode One",
      },
    ]);
  });

  it("uses opaque permission IDs by semantic kind and never fabricates an ID", () => {
    const request = commandcode.permissionRequestFromAcp({
      toolCall: { toolCallId: "t1", title: "Write file", kind: "edit" },
      options: [
        { optionId: "yes-7", kind: "allow_once" },
        { optionId: "no-9", kind: "reject_once" },
      ],
    });
    expect(request).toMatchObject({ callId: "t1", kind: "edit" });
    expect(
      commandcode.permissionOptionId(
        "allow",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBe("yes-7");
    expect(
      commandcode.permissionOptionId(
        "deny",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBe("no-9");
    expect(commandcode.permissionOptionId("deny", ["allow_once"])).toBeNull();
    expect(commandcode.permissionOptionId("allow", [])).toBeNull();
    expect(
      commandcode.autoPermissionOption(
        "supervised",
        "edit",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBeNull();
    expect(
      commandcode.autoPermissionOption(
        "auto-accept-edits",
        "execute",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBeNull();
    expect(
      commandcode.autoPermissionOption(
        "auto-accept-edits",
        "edit",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBe("yes-7");
    expect(
      commandcode.autoPermissionOption(
        "full-access",
        "execute",
        request.optionIds,
        request.optionKinds,
      ),
    ).toBe("yes-7");
  });

  it("maps text, reasoning, tools and plans", () => {
    const parse = (update: unknown) =>
      commandcode.eventsFromAcpUpdate({ update });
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
  });

  it("drops a tool update that carries no call id", () => {
    expect(
      commandcode.eventsFromAcpUpdate({
        update: { sessionUpdate: "tool_call", title: "Read file" },
      }),
    ).toEqual([]);
  });

  it("reports context and token metrics from a usage update", () => {
    const events = commandcode.eventsFromAcpUpdate({
      update: {
        sessionUpdate: "usage",
        usage: { used: 1_000, window: 200_000, inputTokens: 800 },
      },
    });
    expect(events).toContainEqual({
      type: "context",
      used: 1_000,
      window: 200_000,
    });
    expect(events).toContainEqual(
      expect.objectContaining({ type: "turn.metrics", inputTokens: 800 }),
    );
  });
});
