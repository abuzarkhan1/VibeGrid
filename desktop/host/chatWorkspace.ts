import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export const CHATS_PROJECT_NAME = "Chats";

function safeId(sessionId: string): boolean {
  return (
    sessionId.length > 0 &&
    sessionId.length <= 128 &&
    /^[A-Za-z0-9._-]+$/.test(sessionId) &&
    !sessionId.startsWith(".")
  );
}

export function chatWorkspaceDir(dataDir: string, sessionId: string): string {
  if (!safeId(sessionId))
    throw new Error("A chat workspace needs a plain session id");
  return join(dataDir, "chats", sessionId);
}

export function ensureChatWorkspace(dataDir: string, sessionId: string): string {
  const dir = chatWorkspaceDir(dataDir, sessionId);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function removeChatWorkspace(dataDir: string, sessionId: string): void {
  rmSync(chatWorkspaceDir(dataDir, sessionId), {
    recursive: true,
    force: true,
  });
}
