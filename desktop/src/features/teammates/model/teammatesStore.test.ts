// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyTeammateEvent,
  createInitialTeammatesState,
  deriveTeammateStatus,
  syncLegacyRosterProjection,
} from "./teammatesStore";
import { listVibes, vibeForSession } from "../../vibes/model/vibe";
import { mascotForIndex, TEAMMATE_TEMPLATES } from "./templates";
import type { TeammateProfile } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  isTauri: () => false,
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

function profile(overrides: Partial<TeammateProfile> = {}): TeammateProfile {
  return {
    id: "tm-1",
    kind: "specialist",
    name: "Frontend",
    role: "UI",
    mascot: { shape: "clover", color: "#2fb36b" },
    scope: { projects: ["/repo/web"], paths: ["web/**"] },
    chatModelSelection: { harness: "claude", model: "claude-sonnet" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "sess-1",
    status: "idle",
    revision: 0,
    createdAt: 100,
    updatedAt: 100,
    instructions: "Own UI",
    memory: "",
    rules: [],
    ...overrides,
  };
}

describe("teammatesStore", () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, String(value)),
      removeItem: (key: string) => stored.delete(key),
    });
  });

  it("applies profile, status, reaction, rule and read-mark events", () => {
    let state = createInitialTeammatesState();
    const p = profile();
    state = applyTeammateEvent(state, { kind: "profile-upserted", profile: p });
    expect(state.profiles).toHaveLength(1);

    state = applyTeammateEvent(state, {
      kind: "status-changed",
      id: p.id,
      status: "working",
    });
    expect(state.profiles[0]!.status).toBe("working");

    state = applyTeammateEvent(state, {
      kind: "reactions-changed",
      sessionId: "sess-1",
      messageId: "m1",
      reactions: [
        { sessionId: "sess-1", messageId: "m1", emoji: "👍", actor: "user", createdAt: 1 },
      ],
    });
    expect(state.reactions).toHaveLength(1);

    state = applyTeammateEvent(state, {
      kind: "reactions-changed",
      sessionId: "sess-1",
      messageId: "m1",
      reactions: [],
    });
    expect(state.reactions).toHaveLength(0);

    state = applyTeammateEvent(state, {
      kind: "rules-changed",
      teammateId: p.id,
      rules: [{ command: "cargo test", createdAt: 1 }],
    });
    expect(state.profiles[0]!.rules[0]!.command).toBe("cargo test");

    state = applyTeammateEvent(state, {
      kind: "read-mark-changed",
      teammateId: p.id,
      readAt: 500,
      markedUnread: true,
    });
    expect(state.profiles[0]!.markedUnread).toBe(true);

    state = applyTeammateEvent(state, { kind: "profile-removed", id: p.id });
    expect(state.profiles).toHaveLength(0);
  });

  it("syncs Vibe roster projection losslessly for isVibeSession and vibeForSession", () => {
    localStorage.setItem(
      "vibegrid:vibe-roster",
      JSON.stringify([
        {
          id: "tm-1",
          sessionId: "sess-1",
          name: "Old Name",
          color: "hsl(211 92% 62%)",
          projects: ["/legacy"],
          legacyProject: "/legacy",
        },
      ]),
    );
    syncLegacyRosterProjection([profile()]);
    const vibes = listVibes();
    expect(vibes.some((v) => v.id === "tm-1")).toBe(true);
    const bySession = vibeForSession("sess-1");
    expect(bySession?.id).toBe("tm-1");
    expect(bySession?.color).toBe("hsl(211 92% 62%)");
    expect(bySession?.legacyProject).toBe("/legacy");
    expect(bySession?.projects).toEqual(["/repo/web"]);
  });

  it("derives live teammate status from approvals, tasks and busy sessions", () => {
    const p = profile();
    expect(deriveTeammateStatus(p, {})).toBe("idle");
    expect(deriveTeammateStatus(p, { sessionBusy: true })).toBe("working");
    expect(deriveTeammateStatus(p, { sessionBusy: true, pendingApproval: true })).toBe("waiting");
    expect(deriveTeammateStatus(p, { activeTaskCount: 2 })).toBe("working");
    expect(deriveTeammateStatus(p, { awaitingStartCount: 1 })).toBe("waiting");
    expect(deriveTeammateStatus(p, { paused: true })).toBe("paused");
  });

  it("exposes built-in presets and deterministic mascot palette", () => {
    expect(TEAMMATE_TEMPLATES.map((t) => t.name)).toEqual([
      "Frontend",
      "Backend",
      "QA",
      "Docs",
      "iOS",
      "Security",
      "UI Polish",
      "DevOps",
      "Debugger",
      "Architect",
      "Researcher",
    ]);
    expect(mascotForIndex(0)).toEqual({ shape: "circle", color: "#1a80fa" });
  });
});
