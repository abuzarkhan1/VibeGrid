import { invoke } from "@tauri-apps/api/core";
import { slash } from "../../../shared/lib/paths";
import { isRemoteSessionId } from "../../connections/model/connections";

export function needsChatWorkspace(cwd: string | null | undefined): boolean {
  const value = (cwd ?? "").trim();
  return value === "" || value === "~";
}

export function isOwnChatWorkspace(cwd: string, sessionId: string): boolean {
  const parts = slash(cwd).split("/").filter(Boolean);
  return (
    parts.length >= 2 &&
    parts[parts.length - 2] === "chats" &&
    parts[parts.length - 1] === sessionId
  );
}

const resolved = new Map<string, Promise<string | null>>();

export function chatWorkspaceCwd(sessionId: string): Promise<string | null> {
  const cached = resolved.get(sessionId);
  if (cached) return cached;
  if (isRemoteSessionId(sessionId)) {
    const none = Promise.resolve(null);
    resolved.set(sessionId, none);
    return none;
  }
  const request = invoke<string>("chat_workspace", { sessionId })
    .then((dir) => (dir && !needsChatWorkspace(dir) ? dir : null))
    .catch(() => null)
    .then((dir) => {
      if (dir === null) resolved.delete(sessionId);
      return dir;
    });
  resolved.set(sessionId, request);
  return request;
}

export function adoptChatWorkspace(
  sessionId: string,
  update: (sessionId: string, cwd: string) => void,
): void {
  void chatWorkspaceCwd(sessionId).then((cwd) => {
    if (cwd) update(sessionId, cwd);
  });
}
