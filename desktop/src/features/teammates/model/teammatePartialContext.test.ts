// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { activeDelegationFor } from "./teammateContextBuilder";
import { renderTeammateContextSection } from "./teammatePrompts";
import { syncLegacyRosterProjection } from "./teammatesStore";
import { listVibes } from "../../vibes/model/vibe";
import type { TeammateDelegation, TeammateProfile } from "./types";
import type { Vibe } from "../../vibes/model/vibe";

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
    scope: { projects: ["/repo/web"], paths: [] },
    chatModelSelection: { harness: "claude", model: "claude-sonnet" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "sess-1",
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "Always write Playwright tests for forms.",
    memory: "",
    rules: [],
    ...overrides,
  };
}

function delegation(overrides: Partial<TeammateDelegation> = {}): TeammateDelegation {
  const now = Date.now();
  return {
    delegationId: "d-1",
    requestId: "r-1",
    rootId: "d-1",
    depth: 2,
    chain: ["main", "tm-2", "tm-1"],
    fromTeammateId: "tm-2",
    fromSessionId: "sess-from",
    toTeammateId: "tm-1",
    toSessionId: "sess-child",
    messageId: "m-1",
    brief: "Subtask",
    sourceMessages: [],
    humanRooted: true,
    state: "working",
    taskIds: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("partial context injection completion", () => {
  it("activeDelegationFor only inherits delegations bound to the given session", () => {
    const d = delegation();
    const otherNewer = delegation({
      delegationId: "d-other",
      fromTeammateId: "main",
      fromSessionId: "sess-other-from",
      toSessionId: "sess-other-to",
      toTeammateId: "tm-1",
      updatedAt: d.updatedAt + 10_000,
    });
    const state = { delegations: [d, otherNewer] } as never;

    expect(activeDelegationFor(state, "tm-1", "sess-child")?.delegationId).toBe("d-1");
    expect(activeDelegationFor(state, "tm-1", "sess-from")?.delegationId).toBe("d-1");
    expect(activeDelegationFor(state, "tm-1", "sess-side-chat")).toBeUndefined();
    expect(activeDelegationFor(state, "tm-1")?.delegationId).toBe("d-other");
  });

  it("renderTeammateContextSection includes standing instructions and omits blank ones", () => {
    const out = renderTeammateContextSection({
      mate: {
        id: "tm-1",
        kind: "specialist",
        name: "Frontend",
        role: "UI",
        instructions: profile().instructions,
        scope: { projects: "all", paths: [] },
        scopeProjectNames: [],
        pinnedSkills: [],
      },
      roster: [],
      delegation: { chainNames: [], depth: 0, humanRooted: true },
      controlWithoutAsking: true,
    });
    expect(out).toContain("Standing role instructions from the user");
    expect(out).toContain("Always write Playwright tests for forms.");

    const without = renderTeammateContextSection({
      mate: {
        id: "tm-1",
        kind: "specialist",
        name: "Frontend",
        role: "UI",
        instructions: "   ",
        scope: { projects: "all", paths: [] },
        scopeProjectNames: [],
        pinnedSkills: [],
      },
      roster: [],
      delegation: { chainNames: [], depth: 0, humanRooted: true },
      controlWithoutAsking: true,
    });
    expect(without).not.toContain("Standing role instructions");
  });
});

describe("syncLegacyRosterProjection persisted cleanup across reloads", () => {
  let storage: Map<string, string>;
  beforeEach(() => {
    storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, String(value)),
      removeItem: (key: string) => storage.delete(key),
      clear: () => storage.clear(),
    });
  });

  const storedIds = () =>
    (JSON.parse(storage.get("vibegrid:vibe-roster") ?? "[]") as Vibe[]).map((v) => v.id).sort();

  it("removes stale projected teammate vibes after simulated reload while preserving legacy vibes", () => {
    const legacyVibe = {
      id: "legacy-vibe-1",
      name: "Legacy",
      color: "#123456",
      sessionIds: ["sess-legacy"],
    };
    storage.set("vibegrid:vibe-roster", JSON.stringify([legacyVibe]));

    const p1 = profile({ id: "tm-a", sessionId: "sess-a", name: "Alpha" });
    const p2 = profile({ id: "tm-b", sessionId: "sess-b", name: "Beta" });
    syncLegacyRosterProjection([p1, p2]);
    const projectedIds = JSON.parse(storage.get("vibegrid:teammate-projected-ids")!) as string[];
    expect(projectedIds).toHaveLength(2);
    expect(storedIds()).toContain("legacy-vibe-1");
    expect(storedIds()).toHaveLength(3);

    vi.resetModules();
    return import("./teammatesStore").then(async (freshStore) => {
      vi.stubGlobal("localStorage", {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, String(value)),
        removeItem: (key: string) => storage.delete(key),
        clear: () => storage.clear(),
      });
      freshStore.syncLegacyRosterProjection([profile({ id: "tm-a", sessionId: "sess-a", name: "Alpha" })]);
      const vibes = JSON.parse(storage.get("vibegrid:vibe-roster")!) as Array<{ id: string }>;
      const ids = vibes.map((v) => v.id);
      expect(ids).toContain("legacy-vibe-1");
      expect(ids.some((id) => id.startsWith("vibe-tm-b") || id === p2.sessionId || id === p2.id)).toBe(false);
      expect(ids.length).toBe(2);
      void listVibes;
    });
  });
});
