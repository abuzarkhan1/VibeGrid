// FILE: chatWorkspace.ts
// Purpose: Give a chat that belongs to no project a folder of its own under the
//          app's data directory, so the agent never writes into the user's home.
// Layer: Sessions model (one host call, cached per session)
// Exports: needsChatWorkspace, chatWorkspaceCwd, adoptChatWorkspace

import { invoke } from "@tauri-apps/api/core";
import { slash } from "../../../shared/lib/paths";
import { isRemoteSessionId } from "../../connections/model/connections";

/** A cwd that means "no project": empty, or the home sentinel the shell uses. */
export function needsChatWorkspace(cwd: string | null | undefined): boolean {
  const value = (cwd ?? "").trim();
  return value === "" || value === "~";
}

/** A host-allocated chat folder is the working directory, not a project. */
export function isOwnChatWorkspace(cwd: string, sessionId: string): boolean {
  const parts = slash(cwd).split("/").filter(Boolean);
  return (
    parts.length >= 2 &&
    parts[parts.length - 2] === "chats" &&
    parts[parts.length - 1] === sessionId
  );
}

const resolved = new Map<string, Promise<string | null>>();

/**
 * The folder this chat runs in. Resolved once per session and reused, because the
 * host creates the directory on first resolution.
 */
export function chatWorkspaceCwd(sessionId: string): Promise<string | null> {
  const cached = resolved.get(sessionId);
  if (cached) return cached;
  // A chat on another computer runs in that machine's own folder. Creating one
  // here would point a remote session at a local path nothing on the host can
  // read, so the answer is "no folder from this computer".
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

/**
 * Point a projectless session at its own folder. Sessions that already have a
 * project, or that the host could not place, are left alone.
 */
export function adoptChatWorkspace(
  sessionId: string,
  update: (sessionId: string, cwd: string) => void,
): void {
  void chatWorkspaceCwd(sessionId).then((cwd) => {
    if (cwd) update(sessionId, cwd);
  });
}
