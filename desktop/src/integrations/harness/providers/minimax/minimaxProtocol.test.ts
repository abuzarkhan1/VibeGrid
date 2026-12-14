import { describe, expect, it } from "vitest";
import {
  harnessSupportsAttachments,
  RUNTIME_MODES,
} from "../../../../features/sessions/model/session";
import { ATTACHMENT_ONLY_PROMPT } from "../../../../features/sessions/model/attachments";
import * as minimax from "./minimaxProtocol";

const MINIMAX_MODES = ["default", "plan"];

describe("minimax ACP protocol", () => {
  it("owns its own model identity", () => {
    const models = minimax.modelsFromSessionNew({
      configOptions: [
        {
          id: "model",
          category: "model",
          options: [{ value: "m1", name: "MiniMax M1" }],
        },
      ],
    });
    expect(models).toMatchObject([
      { id: "minimax:m1", harness: "minimax", nativeId: "m1" },
    ]);
    expect(models.every((model) => model.harness === "minimax")).toBe(true);
    expect(models.some((model) => model.id.startsWith("kimi:"))).toBe(false);
  });

  it("returns no models when the session advertises none", () => {
    expect(minimax.modelsFromSessionNew({})).toEqual([]);
    expect(minimax.modelsFromSessionNew(null)).toEqual([]);
  });

  it("keeps the agent in default mode for every runtime mode", () => {
    expect(
      RUNTIME_MODES.map((runtimeMode) =>
        minimax.minimaxModeId(runtimeMode, false, MINIMAX_MODES),
      ),
    ).toEqual(RUNTIME_MODES.map(() => "default"));
  });

  it("selects plan only when planning and the server advertises it", () => {
    for (const runtimeMode of RUNTIME_MODES) {
      expect(
        minimax.minimaxModeId(runtimeMode, true, MINIMAX_MODES),
      ).toBe("plan");
    }
    expect(minimax.minimaxModeId("supervised", true, ["default"])).toBe("default");
    expect(minimax.minimaxModeId("full-access")).toBe("default");
  });

  it("reads advertised modes and ignores malformed entries", () => {
    expect(
      minimax.availableModesFromSessionSetup({
        modes: {
          availableModes: [{ id: "default" }, { id: "plan" }, {}, { id: " " }],
        },
      }),
    ).toEqual(["default", "plan"]);
    expect(minimax.availableModesFromSessionSetup(null)).toEqual([]);
  });

  it("starts ACP in the session workspace", () => {
    expect(minimax.minimaxSpawnCwd("/opt/homebrew/bin/mcode", "/repo")).toBe(
      "/repo",
    );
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
    expect(harnessSupportsAttachments("minimax")).toBe(true);
    expect(minimax.minimaxPromptBlocks("", [image])).toEqual([
      { type: "text", text: ATTACHMENT_ONLY_PROMPT },
      { type: "image", mimeType: "image/png", data: "aGV5" },
    ]);
    expect(minimax.minimaxPromptBlocks(" hi ")).toEqual([
      { type: "text", text: "hi" },
    ]);
  });

  it("parses streaming updates through the shared ACP parser", () => {
    expect(
      minimax.eventsFromAcpUpdate({
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "Hello" },
        },
      }),
    ).toEqual([{ type: "message.delta", text: "Hello" }]);
  });

  it("does not auto-approve supervised actions and respects opaque option IDs", () => {
    const request = minimax.permissionRequestFromAcp({
      toolCall: { kind: "execute", title: "Run command" },
      options: [
        { optionId: "opaque-yes", kind: "allow_once" },
        { optionId: "opaque-no", kind: "reject_once" },
      ],
    });
    expect(
      minimax.autoPermissionOption(
        "supervised",
        request.kind,
        request.optionIds,
        request.optionKinds,
      ),
    ).toBeNull();
    expect(
      minimax.permissionOptionId("allow", request.optionIds, request.optionKinds),
    ).toBe("opaque-yes");
    expect(
      minimax.permissionOptionId("deny", request.optionIds, request.optionKinds),
    ).toBe("opaque-no");
  });
});
