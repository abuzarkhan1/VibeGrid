import { autonomyArgs } from "../../../integrations/harness/core/launchFlags";
import { IS_WIN } from "../../../platform/tauri/platform";
import { isTerminalConversationId } from "./terminalAgentSessions";
import type { HarnessId } from "../../sessions/model/session";

/** Resolver arguments describe the managed protocol, so only use the path. */
export function fleetTerminalInput(
  path: string,
  harnessId: HarnessId,
  autonomous: boolean,
  windows = IS_WIN,
  conversationId?: string,
  creating = false,
): string {
  const validId = isTerminalConversationId(harnessId, conversationId);
  const resume = !validId ? "" : harnessId === "antigravity" ? `--conversation ${conversationId}`
    : harnessId === "kimi" || harnessId === "minimax" ? `--session ${conversationId}`
    : harnessId === "commandcode" ? `${creating ? "--name" : "--resume"} ${conversationId}` : "";
  const args = [autonomyArgs(harnessId, autonomous), resume]
    .filter(Boolean)
    .join(" ");
  if (windows) {
    // EncodedCommand works from both cmd.exe and PowerShell, including paths
    // containing shell metacharacters or non-ASCII characters.
    const literal = path.replace(/'/g, "''");
    const script = `Clear-Host; & '${literal}'${args ? ` ${args}` : ""}`;
    const bytes = Array.from({ length: script.length }, (_, index) => {
      const unit = script.charCodeAt(index);
      return String.fromCharCode(unit & 0xff, unit >> 8);
    }).join("");
    return `powershell.exe -NoProfile -EncodedCommand ${btoa(bytes)}\r`;
  }

  const literal = "'" + path.replace(/'/g, "'\\''") + "'";
  return `clear; ${resume ? "exec " : ""}${literal}${args ? ` ${args}` : ""}\r`;
}
