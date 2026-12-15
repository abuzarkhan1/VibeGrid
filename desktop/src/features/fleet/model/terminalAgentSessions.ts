import { useSyncExternalStore } from "react";
import { HARNESSES, type HarnessId } from "../../sessions/model/session";

const PREFIX = "vibegrid.terminalAgentSession.";
const CHANGE_EVENT = "vibegrid:terminal-agent-sessions";
const EMPTY: readonly TerminalAgentSession[] = [];

export type TerminalAgentSession = {
  id: string;
  cwd: string;
  harnessId: HarnessId;
  title: string;
  autonomous: boolean;
  launchGroupId?: string;
  /** The provider's own saved conversation, when the CLI exposes a stable ID. */
  conversationId?: string;
};

export function isAntigravityConversationId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  );
}

/** Shell-safe identities created by VibeGrid for resumable terminal sessions. */
export function isTerminalConversationId(harness: HarnessId, value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (harness === "antigravity" || harness === "kimi") return isAntigravityConversationId(value);
  if (harness === "minimax") return /^mvs_[0-9a-f]{32}$/.test(value);
  if (harness === "commandcode") return /^vibegrid-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
  return false;
}

let cached: readonly TerminalAgentSession[] | undefined;

function readSessions(): readonly TerminalAgentSession[] {
  if (cached) return cached;
  const sessions: TerminalAgentSession[] = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(PREFIX)) continue;
      try {
        const entry = JSON.parse(localStorage.getItem(key) ?? "null");
        if (
          entry?.id === key.slice(PREFIX.length) &&
          typeof entry.cwd === "string" &&
          entry.cwd &&
          typeof entry.title === "string" &&
          entry.title &&
          typeof entry.autonomous === "boolean" &&
          HARNESSES.includes(entry.harnessId) &&
          (entry.conversationId === undefined ||
            isTerminalConversationId(entry.harnessId, entry.conversationId))
        ) {
          sessions.push(entry);
        }
      } catch {
        // Ignore a broken record without hiding the other sessions.
      }
    }
  } catch {
    return EMPTY;
  }
  cached = sessions.reverse();
  return cached;
}

function subscribe(onChange: () => void) {
  const invalidate = () => {
    cached = undefined;
    onChange();
  };
  const storage = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(PREFIX)) invalidate();
  };
  window.addEventListener(CHANGE_EVENT, invalidate);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, invalidate);
    window.removeEventListener("storage", storage);
    cached = undefined;
  };
}

export function useTerminalAgentSessions() {
  return useSyncExternalStore(subscribe, readSessions, () => EMPTY);
}

export function saveTerminalAgentSessions(
  sessions: TerminalAgentSession[],
): void {
  try {
    for (const session of sessions) {
      localStorage.setItem(PREFIX + session.id, JSON.stringify(session));
    }
  } finally {
    cached = undefined;
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }
}

export function forgetTerminalAgentSession(id: string): void {
  localStorage.removeItem(PREFIX + id);
  cached = undefined;
  window.dispatchEvent(new Event(CHANGE_EVENT));
}
