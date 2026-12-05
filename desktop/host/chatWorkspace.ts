import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

/**
 * A remote chat with no project still needs somewhere private to write. The
 * host keeps one folder per session under its own data directory, the same
 * shape the app uses locally, so the agent never runs in the host's home and a
 * deleted chat leaves no folder behind.
 */

export const CHATS_PROJECT_NAME = "Chats";

function safeId(sessionId: string): boolean {
  return (
    sessionId.length > 0 &&
    sessionId.length <= 128 &&
    /^[A-Za-z0-9._-]+$/.test(sessionId) &&
    !sessionId.startsWith(".")
  );
}

/** The folder this chat runs in: `<data>/chats/<session id>`. */
export function chatWorkspaceDir(dataDir: string, sessionId: string): string {
  if (!safeId(sessionId))
    throw new Error("A chat workspace needs a plain session id");
  return join(dataDir, "chats", sessionId);
}

/** Create the chat's own folder, returning it. */
export function ensureChatWorkspace(dataDir: string, sessionId: string): string {
  const dir = chatWorkspaceDir(dataDir, sessionId);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Remove a deleted chat's folder; one that is already gone is not an error. */
export function removeChatWorkspace(dataDir: string, sessionId: string): void {
  rmSync(chatWorkspaceDir(dataDir, sessionId), {
    recursive: true,
    force: true,
  });
}
