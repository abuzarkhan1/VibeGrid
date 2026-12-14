import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as acp from "./acpProtocol";

const harnessRoot = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(harnessRoot, rel), "utf8");

/**
 * ACP providers must build on the shared parser in core/acpProtocol rather than
 * copying JSON-RPC/update parsing per provider, and must not reach across into
 * another provider's protocol module for generic helpers.
 */
const ACP_PROTOCOLS: Record<string, string> = {
  antigravity: "providers/antigravity/antigravityProtocol.ts",
  commandcode: "providers/commandcode/commandcodeProtocol.ts",
  devin: "providers/devin/devinProtocol.ts",
  fx: "providers/fx/fxProtocol.ts",
  grok: "providers/grok/grokProtocol.ts",
  kimi: "providers/kimi/kimiProtocol.ts",
  minimax: "providers/minimax/minimaxProtocol.ts",
};

const SHARED_EXPORTS = [
  "acpModelsFromSessionNew",
  "acpModeId",
  "acpPromptBlocks",
  "acpToolLabel",
  "asRecord",
  "autoPermissionOption",
  "availableModesFromSessionSetup",
  "eventsFromAcpUpdate",
  "extractModelConfigId",
  "permissionOptionId",
  "permissionRequestFromAcp",
  "pickAcpOption",
  "readConfigOptions",
  "resolveSettingConfigId",
  "sessionIdFromResult",
  "stringField",
] as const;

describe("shared ACP protocol module", () => {
  it("exports the generic ACP parsing surface", () => {
    for (const name of SHARED_EXPORTS) {
      expect(typeof (acp as Record<string, unknown>)[name], name).not.toBe("undefined");
    }
  });

  it.each(Object.entries(ACP_PROTOCOLS))(
    "%s protocol builds on core/acpProtocol",
    (_provider, rel) => {
      const source = read(rel);
      expect(source).toContain("core/acpProtocol");
    },
  );

  it.each(Object.entries(ACP_PROTOCOLS))(
    "%s provider does not import generic helpers from another provider",
    (provider, rel) => {
      const source = read(rel);
      const imports = source.match(/from "\.\.\/[a-z-]+\/[a-z]+Protocol"/g) ?? [];
      expect(imports, `${provider} cross-provider protocol imports`).toEqual([]);
    },
  );

  it("provider protocol modules do not re-implement session update dispatch", () => {
    for (const [provider, rel] of Object.entries(ACP_PROTOCOLS)) {
      const source = read(rel);
      // The generic `sessionUpdate` switch belongs in core/acpProtocol only.
      const switches = source.match(/case "tool_call_update"/g) ?? [];
      expect(switches, `${provider} duplicates tool_call_update handling`).toEqual([]);
    }
  });
});
