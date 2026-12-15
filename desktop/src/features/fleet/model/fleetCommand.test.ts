import { describe, expect, it } from "vitest";
import { fleetTerminalInput } from "./fleetCommand";
import { isTerminalConversationId } from "./terminalAgentSessions";

const uuid = "a40b653b-7af4-4316-9cf6-a8006846ad13";
const minimaxSession = "mvs_a40b653b7af443169cf6a8006846ad13";
describe("resumable terminal provider sessions", () => {
  it("creates and restores each provider with its documented flag", () => {
    expect(fleetTerminalInput("/bin/kimi", "kimi", false, false, uuid, true)).toContain(`--session ${uuid}`);
    expect(fleetTerminalInput("/bin/kimi", "kimi", false, false, uuid)).toContain(`--session ${uuid}`);
    expect(fleetTerminalInput("/bin/mcode", "minimax", false, false, minimaxSession, true)).toContain(`--session ${minimaxSession}`);
    expect(fleetTerminalInput("/bin/mcode", "minimax", false, false, minimaxSession)).toContain(`--session ${minimaxSession}`);
    expect(fleetTerminalInput("/bin/commandcode", "commandcode", false, false, `vibegrid-${uuid}`, true)).toContain(`--name vibegrid-${uuid}`);
    expect(fleetTerminalInput("/bin/commandcode", "commandcode", false, false, `vibegrid-${uuid}`)).toContain(`--resume vibegrid-${uuid}`);
  });
  it("rejects arbitrary shell input in conversation IDs", () => {
    const bad = `${uuid};touch /tmp/no`;
    expect(isTerminalConversationId("kimi", bad)).toBe(false);
    expect(fleetTerminalInput("/bin/kimi", "kimi", false, false, bad)).not.toContain(bad);
    expect(isTerminalConversationId("minimax", `mvs_${uuid}`)).toBe(false);
    expect(isTerminalConversationId("minimax", `${minimaxSession};touch /tmp/no`)).toBe(false);
    expect(fleetTerminalInput("/bin/mcode", "minimax", false, false, `${minimaxSession};touch /tmp/no`)).not.toContain("touch /tmp/no");
    expect(isTerminalConversationId("commandcode", `vibegrid-${bad}`)).toBe(false);
  });
});
