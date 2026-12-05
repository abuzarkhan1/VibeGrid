import { beforeEach, describe, expect, test, vi } from "vitest";

import { invoke } from "@tauri-apps/api/core";
import {
  SESSION_NOTE_MAX_LENGTH,
  loadSessionNote,
  saveSessionNote,
} from "./sessionNotes";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const invokeMock = vi.mocked(invoke);

describe("session notes", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  test("loads the note for a session", async () => {
    const note = { sessionId: "session-1", body: "Scratch", updatedAt: 7 };
    invokeMock.mockResolvedValueOnce(note);

    await expect(loadSessionNote("session-1")).resolves.toEqual(note);
    expect(invokeMock).toHaveBeenCalledWith("session_notes_get", {
      sessionId: "session-1",
    });
  });

  test("loads null when the session has no note yet", async () => {
    invokeMock.mockResolvedValueOnce(null);

    await expect(loadSessionNote("session-2")).resolves.toBeNull();
  });

  test("saves the body for a session and returns the stored note", async () => {
    const saved = { sessionId: "session-1", body: "Updated", updatedAt: 9 };
    invokeMock.mockResolvedValueOnce(saved);

    await expect(saveSessionNote("session-1", "Updated")).resolves.toEqual(saved);
    expect(invokeMock).toHaveBeenCalledWith("session_notes_set", {
      sessionId: "session-1",
      body: "Updated",
    });
  });

  test("keeps the editor cap in step with the host", () => {
    expect(SESSION_NOTE_MAX_LENGTH).toBe(100_000);
  });
});
