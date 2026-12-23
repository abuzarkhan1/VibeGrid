import { describe, expect, it } from "vitest";
import * as kimi from "../kimi/kimiProtocol";
import * as commandcode from "../commandcode/commandcodeProtocol";
import * as minimax from "../minimax/minimaxProtocol";
import * as alysis from "../alysis/alysisProtocol";

const providers = [
  { id: "kimi", protocol: kimi, mode: kimi.kimiModeId, planMode: "plan" },
  { id: "commandcode", protocol: commandcode, mode: commandcode.commandcodeModeId, planMode: "plan" },
  { id: "minimax", protocol: minimax, mode: minimax.minimaxModeId, planMode: "plan" },
  { id: "alysis", protocol: alysis, mode: alysis.alysisModeId, planMode: "read_only" },
] as const;

describe.each(providers)("$id ACP integration", ({ id, protocol, mode, planMode }) => {
  it("defaults to supervised mode and only chooses advertised modes", () => {
    expect(mode("supervised", false, ["default", "bypass"])).toBe("default");
    expect(mode("auto-accept-edits", false, ["default", "auto-accept"])).toBe("default");
    expect(mode("auto-accept-edits", false, ["default"])).toBe("default");
    expect(mode("supervised", true, ["default", planMode])).toBe(planMode);
  });

  it("does not auto-approve supervised actions and respects opaque option IDs", () => {
    const request = protocol.permissionRequestFromAcp({ toolCall: { kind: "execute", title: "Run command" }, options: [
      { optionId: "opaque-yes", kind: "allow_once" }, { optionId: "opaque-no", kind: "reject_once" },
    ] });
    expect(protocol.autoPermissionOption("supervised", request.kind, request.optionIds, request.optionKinds)).toBeNull();
    expect(protocol.autoPermissionOption("auto-accept-edits", request.kind, request.optionIds, request.optionKinds)).toBeNull();
    expect(protocol.permissionOptionId("allow", request.optionIds, request.optionKinds)).toBe("opaque-yes");
    expect(protocol.permissionOptionId("deny", request.optionIds, request.optionKinds)).toBe("opaque-no");
  });

  it("discovers provider models and parses streaming updates", () => {
    const models = protocol.modelsFromSessionNew({ configOptions: [{ id: "model", category: "model", options: [{ value: "m1", name: "Model one" }] }] });
    expect(models).toMatchObject([{ id: `${id}:m1`, harness: id, nativeId: "m1" }]);
    expect(protocol.eventsFromAcpUpdate({ update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hello" } } })).toEqual([{ type: "message.delta", text: "Hello" }]);
  });
});
