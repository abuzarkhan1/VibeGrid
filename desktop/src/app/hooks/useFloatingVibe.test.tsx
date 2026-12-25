// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newSession, type Session } from "../../features/sessions/model/session";
import type { TeammateProfile } from "../../features/teammates/model/types";
import {
  DEFAULT_TEAMMATE_SETTINGS,
  resetTeammatesStoreForTests,
  syncLegacyRosterProjection,
  updateTeammatesState,
} from "../../features/teammates/model/teammatesStore";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
  takeRequests: [] as unknown[],
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: native.invoke,
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ listen: native.listen }),
}));
vi.mock("../../platform/tauri/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../platform/tauri/platform")>()),
  IS_MAC: true,
}));

import { combinedFloatingRoster, useFloatingMono } from "./useFloatingVibe";

function profile(): TeammateProfile {
  return {
    id: "tm-1",
    kind: "specialist",
    name: "Backend",
    role: "API",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "codex", model: "codex:test" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: false,
    sessionId: "s-crew",
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
  };
}

let container: HTMLDivElement;
let root: Root;
let currentSession: Session;

function Harness({ openCrew }: { openCrew: (p: TeammateProfile) => Promise<Session | undefined> }) {
  useFloatingMono([currentSession], "r1", false, {
    open: async () => undefined,
    openCrew,
    reveal: async () => undefined,
    submit: () => true,
    stop: () => {},
    approval: () => {},
    question: () => {},
    questionInteraction: () => {},
    openFile: () => {},
    resume: () => {},
    create: () => "new-vibe",
  });
  return null;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetTeammatesStoreForTests();
  localStorage.clear();
  currentSession = {
    ...newSession("codex", "/repo", "codex:test"),
    id: "s-crew",
    title: "Backend chat",
  };
  updateTeammatesState((state) => ({
    ...state,
    profiles: [profile()],
    settings: { ...DEFAULT_TEAMMATE_SETTINGS, floatingTrayEnabled: true },
  }));
  native.takeRequests.length = 0;
  native.invoke.mockReset().mockImplementation(async (cmd: string) => {
    if (cmd === "vibe_chat_take") return native.takeRequests.splice(0);
    if (cmd === "vibe_chat_accept") return true;
    return undefined;
  });
  native.listen.mockReset().mockImplementation(async () => () => {});
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  resetTeammatesStoreForTests();
  vi.unstubAllGlobals();
});

describe("useFloatingMono Crew integration", () => {
  it("includes Crew in roster, publishes Crew sessions via openCrew, and hides tray when floatingTrayEnabled turns off", async () => {
    native.takeRequests.push({
      id: 1,
      monoId: "tm-1",
      action: { kind: "open" },
    });
    const openCrew = vi.fn(async () => currentSession);

    await act(async () => {
      root.render(createElement(Harness, { openCrew }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(native.invoke).toHaveBeenCalledWith("vibe_menu_bar_set_visible", { visible: true });
    expect(openCrew).toHaveBeenCalled();
    expect(native.invoke).toHaveBeenCalledWith(
      "vibe_chat_publish",
      expect.objectContaining({
        monoId: "tm-1",
        session: expect.objectContaining({ id: "s-crew" }),
      }),
    );
    const syncCalls = native.invoke.mock.calls.filter(([cmd]) => cmd === "vibe_chat_sync");
    const lastSync = syncCalls[syncCalls.length - 1]?.[1] as { monos: Array<{ id: string; mascot?: unknown }> };
    expect(lastSync.monos.map((m) => m.id)).toContain("tm-1");
    expect(lastSync.monos.find((m) => m.id === "tm-1")?.mascot).toBeTruthy();

    await act(async () => {
      updateTeammatesState((state) => ({
        ...state,
        settings: { ...state.settings, floatingTrayEnabled: false },
      }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(native.invoke).toHaveBeenCalledWith("vibe_menu_bar_set_visible", { visible: false });
    const afterSyncCalls = native.invoke.mock.calls.filter(([cmd]) => cmd === "vibe_chat_sync");
    const lastAfter = afterSyncCalls[afterSyncCalls.length - 1]?.[1] as { monos: Array<{ id: string }> };
    expect(lastAfter.monos.map((m) => m.id)).not.toContain("tm-1");
  });

  it("deduplicates projected Crew profiles from the legacy Vibe roster in combinedFloatingRoster", () => {
    const p = profile();
    syncLegacyRosterProjection([p]);
    const combined = combinedFloatingRoster(true, [currentSession], {
      profiles: [p],
      tasks: [],
      delegations: [],
      settings: { ...DEFAULT_TEAMMATE_SETTINGS, floatingTrayEnabled: true },
    });
    expect(combined.filter((entry) => entry.id === p.id)).toHaveLength(1);
    expect(combined.find((entry) => entry.id === p.id)?.mascot).toEqual(p.mascot);

    const hiddenCrew = combinedFloatingRoster(true, [currentSession], {
      profiles: [p],
      tasks: [],
      delegations: [],
      settings: { ...DEFAULT_TEAMMATE_SETTINGS, floatingTrayEnabled: false },
    });
    expect(hiddenCrew.some((entry) => entry.id === p.id)).toBe(false);
  });
});
