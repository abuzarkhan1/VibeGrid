// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { createInitialTeammatesState } from "./teammatesStore";
import {
  onProjectCreated,
  PROJECT_SUGGESTIONS_STORAGE_KEY,
} from "./projectSuggestions";
import type { ScannedTeammateProject } from "./teammatesActions";
import type { TeammateCard, TeammateProfile } from "./types";

function leadProfile(): TeammateProfile {
  return {
    id: "lead",
    kind: "main",
    name: "Lead",
    role: "Lead",
    mascot: { shape: "vibegrid", color: "#2b2a30" },
    scope: { projects: "all", paths: [] },
    chatModelSelection: { harness: "codex", model: "codex:test" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "lead-session",
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
  };
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    raw: map,
  };
}

function scanned(path: string): ScannedTeammateProject {
  return {
    path,
    projectId: path,
    projectName: "Acme",
    isGitRepo: true,
    checkoutRoot: path,
    scan: {
      drafts: [{ name: "Frontend", role: "web", mascot: { shape: "circle", color: "#1a80fa" }, scope: { projects: [path], paths: ["web/**"] } }],
      found: ["web"],
      message: "Acme has web. Set up teammates for them?",
    },
  };
}

describe("onProjectCreated", () => {
  it("scans a newly added project and posts mate-suggestions in Lead's chat with persistent dedup", async () => {
    const state = { ...createInitialTeammatesState(), loaded: true, profiles: [leadProfile()] };
    const storage = memoryStorage();
    const upsertCard = vi.fn(async (c: TeammateCard) => c);
    const scanProject = vi.fn(async (p: string) => scanned(p));

    const card = await onProjectCreated("/work/acme", {
      getState: () => state,
      scanProject,
      upsertCard,
      storage,
      runtimeCheck: () => true,
      now: () => 12345,
    });
    expect(card).not.toBeNull();
    expect(upsertCard).toHaveBeenCalledTimes(1);
    const posted = upsertCard.mock.calls[0]?.[0] as TeammateCard;
    expect(posted).toMatchObject({
      kind: "mate-suggestions",
      sessionId: "lead-session",
      teammateId: "lead",
    });
    expect(posted.payload).toMatchObject({ projectId: "/work/acme", found: ["web"] });
    expect(Object.keys(JSON.parse(storage.getItem(PROJECT_SUGGESTIONS_STORAGE_KEY) ?? "{}"))).toHaveLength(1);

    const second = await onProjectCreated("/work/acme", {
      getState: () => state,
      scanProject,
      upsertCard,
      storage,
      runtimeCheck: () => true,
    });
    expect(second).toBeNull();
    expect(scanProject).toHaveBeenCalledTimes(1);
    expect(upsertCard).toHaveBeenCalledTimes(1);
  });

  it("skips when Crew Lead is missing, runtime is not Tauri, or an unresolved card already exists", async () => {
    const noLead = { ...createInitialTeammatesState(), loaded: true, profiles: [] };
    const scanProject = vi.fn(async (p: string) => scanned(p));
    const upsertCard = vi.fn(async (c: TeammateCard) => c);

    expect(
      await onProjectCreated("/work/a", {
        getState: () => noLead,
        scanProject,
        upsertCard,
        storage: null,
        runtimeCheck: () => true,
      }),
    ).toBeNull();

    expect(
      await onProjectCreated("/work/a", {
        scanProject,
        upsertCard,
        storage: null,
        runtimeCheck: () => false,
      }),
    ).toBeNull();

    const state = {
      ...createInitialTeammatesState(),
      loaded: true,
      profiles: [leadProfile()],
      cards: [
        {
          cardId: "existing-card",
          sessionId: "lead-session",
          kind: "mate-suggestions",
          payload: { projectId: "/work/a" },
          createdAt: 1,
          updatedAt: 1,
        } as TeammateCard,
      ],
    };
    expect(
      await onProjectCreated("/work/a", {
        getState: () => state,
        scanProject,
        upsertCard,
        storage: null,
        runtimeCheck: () => true,
      }),
    ).toBeNull();
    expect(upsertCard).not.toHaveBeenCalled();
  });

  it("survives scan failures without throwing", async () => {
    const state = { ...createInitialTeammatesState(), loaded: true, profiles: [leadProfile()] };
    await expect(
      onProjectCreated("/work/broken", {
        getState: () => state,
        scanProject: vi.fn(async () => {
          throw new Error("Folder does not exist");
        }),
        upsertCard: vi.fn(),
        storage: null,
        runtimeCheck: () => true,
      }),
    ).resolves.toBeNull();
  });
});
