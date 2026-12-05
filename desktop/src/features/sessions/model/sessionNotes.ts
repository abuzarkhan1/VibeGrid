import { invoke } from "@tauri-apps/api/core";

export type SessionNote = {
  sessionId: string;
  body: string;
  updatedAt: number;
};

export const SESSION_NOTE_MAX_LENGTH = 100_000;

export async function loadSessionNote(
  sessionId: string,
): Promise<SessionNote | null> {
  return invoke<SessionNote | null>("session_notes_get", { sessionId });
}

export async function saveSessionNote(
  sessionId: string,
  body: string,
): Promise<SessionNote> {
  return invoke<SessionNote>("session_notes_set", { sessionId, body });
}
