// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import { defaultModelId } from "../../sessions/model/models";
import { ensureTeammateSession, type TeammateSessionHost } from "./teammatesActions";
import type { TeammateProfile } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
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
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "claude", model: "" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "sess-tm-1",
    status: "idle",
    revision: 0,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
    ...overrides,
  };
}

function makeHost(loaded: Session | null = null, baseHarness: "codex" | "claude" = "codex") {
  const added: Session[] = [];
  const createdCwds: string[] = [];
  const host: TeammateSessionHost = {
    load: vi.fn(async () => loaded),
    create: (cwd) => {
      createdCwds.push(cwd);
      return newSession(baseHarness, cwd);
    },
    add: (s) => {
      added.push(s);
    },
    home: async () => "/home/user",
  };
  return { host, added, createdCwds };
}

describe("ensureTeammateSession", () => {
  it("reuses an already loaded session without creating another", async () => {
    const existing = newSession("claude", "/repo");
    existing.id = "sess-tm-1";
    const { host, added, createdCwds } = makeHost(existing);
    const result = await ensureTeammateSession(profile(), host);
    expect(result).toBe(existing);
    expect(added).toHaveLength(0);
    expect(createdCwds).toHaveLength(0);
  });

  it("creates a session with the profile session id and a model valid for its harness", async () => {
    const { host, added } = makeHost(null, "codex");
    const result = await ensureTeammateSession(
      profile({ chatModelSelection: { harness: "claude", model: "" } }),
      host,
    );
    expect(result.id).toBe("sess-tm-1");
    expect(result.harness).toBe("claude");
    expect(result.model).toBe(defaultModelId("claude"));
    expect(result.model).not.toBe(defaultModelId("codex"));
    expect(result.title).toBe("Frontend");
    expect(result.cwd).toBe("/repo");
    expect(result.runtimeMode).toBe("auto");
    expect(added).toHaveLength(1);
  });

  it("prefers explicit profile model and falls back to home for all-project scope", async () => {
    const { host } = makeHost(null, "claude");
    const result = await ensureTeammateSession(
      profile({
        scope: { projects: "all", paths: [] },
        chatModelSelection: {
          harness: "codex",
          model: "gpt-5-codex",
          modelSettings: { reasoningEffort: "high" },
        },
      }),
      host,
    );
    expect(result.cwd).toBe("/home/user");
    expect(result.harness).toBe("codex");
    expect(result.model).toBe("gpt-5-codex");
    expect(result.modelSettings).toEqual({ reasoningEffort: "high" });
  });
});
