// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TeammateRevisionConflict, updateTeammate } from "../model/teammatesActions";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { resetTeammatesStoreForTests, updateTeammatesState } from "../model/teammatesStore";
import type { TeammateProfile } from "../model/types";
import { TeammateSheet } from "./TeammateSheet";

vi.mock("../model/teammatesActions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../model/teammatesActions")>();
  return { ...actual, updateTeammate: vi.fn() };
});
vi.mock("../../sessions/ui/ModelPicker", () => ({
  ModelPicker: () => null,
  ModelSettingRows: () => null,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []), isTauri: vi.fn(() => false) }));

function profile(revision: number): TeammateProfile {
  return {
    id: "tm-front",
    kind: "specialist",
    name: "Frontend",
    role: "UI engineer",
    mascot: { shape: "square", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "claude", model: "" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "s-front",
    status: "idle",
    revision,
    createdAt: 1,
    updatedAt: 1,
    instructions: "Keep UI clean",
    memory: "",
    rules: [],
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  resetTeammatesStoreForTests();
  vi.mocked(updateTeammate).mockReset();
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue([]);
  vi.mocked(isTauri).mockReturnValue(false);
  updateTeammatesState((s) => ({ ...s, loaded: true, profiles: [profile(2)] }));
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetTeammatesStoreForTests();
  vi.unstubAllGlobals();
});

describe("TeammateSheet conflict rebase", () => {
  it("rebases local edits onto currentRevision and saves on next attempt", async () => {
    const onClose = vi.fn();
    vi.mocked(updateTeammate)
      .mockRejectedValueOnce(new TeammateRevisionConflict(5, profile(5)))
      .mockResolvedValueOnce(profile(6));

    act(() => {
      root.render(createElement(TeammateSheet, { profileId: "tm-front", recents: [], cwd: "/repo", onClose }));
    });

    const saveButton = () =>
      Array.from(document.body.querySelectorAll("button")).find((b) => b.textContent === "Save changes")!;

    await act(async () => {
      saveButton().click();
    });
    expect(updateTeammate).toHaveBeenNthCalledWith(1, "tm-front", expect.any(Object), 2);
    expect(document.body.textContent).toContain("This teammate changed elsewhere.");
    expect(document.body.textContent).toContain("revision 5");

    const rebase = Array.from(document.body.querySelectorAll("button")).find(
      (b) => b.textContent === "Rebase my edits",
    )!;
    act(() => rebase.click());
    expect(document.body.textContent).not.toContain("This teammate changed elsewhere.");
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      saveButton().click();
    });
    expect(updateTeammate).toHaveBeenNthCalledWith(2, "tm-front", expect.any(Object), 5);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("displays MCP enforcement badge per harness in Guardrails tab", () => {
    act(() => {
      root.render(
        createElement(TeammateSheet, {
          profileId: "tm-front",
          initialTab: "guardrails",
          recents: [],
          cwd: "/repo",
          onClose: vi.fn(),
        }),
      );
    });
    const mcpRow = document.body.querySelector('[data-setting-row="mcp-access"]');
    expect(mcpRow).not.toBeNull();
    expect(mcpRow?.querySelector('[data-mcp-enforcement-badge="native"]')).not.toBeNull();

    const blockedProfile: TeammateProfile = {
      ...profile(3),
      id: "tm-omp",
      name: "OmpHelper",
      chatModelSelection: { harness: "omp", model: "" },
    };
    act(() => {
      updateTeammatesState((s) => ({ ...s, profiles: [profile(2), blockedProfile] }));
      root.render(
        createElement(TeammateSheet, {
          profileId: "tm-omp",
          initialTab: "guardrails",
          recents: [],
          cwd: "/repo",
          onClose: vi.fn(),
        }),
      );
    });
    const blockedRow = document.body.querySelector('[data-setting-row="mcp-access"]');
    expect(blockedRow?.querySelector('[data-mcp-enforcement-badge="blocked"]')).not.toBeNull();
  });

  it("loads live teammates_mcp_enforcement_info and warns when blocked harness has denied MCP servers", async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "teammates_mcp_enforcement_info") {
        return [
          { provider: "claude", mode: "native", mechanism: "--disallowedTools" },
          { provider: "omp", mode: "blocked", mechanism: "Fail-closed" },
        ];
      }
      if (cmd === "teammates_mcp_acl_list") {
        return [
          { serverKey: "github", accountId: null, allowedTeammateIds: ["tm-other"] },
        ];
      }
      return [];
    });

    const blockedProfile: TeammateProfile = {
      ...profile(4),
      id: "tm-omp",
      name: "OmpHelper",
      chatModelSelection: { harness: "omp", model: "" },
    };
    updateTeammatesState((s) => ({ ...s, profiles: [blockedProfile] }));

    await act(async () => {
      root.render(
        createElement(TeammateSheet, {
          profileId: "tm-omp",
          initialTab: "guardrails",
          recents: [],
          cwd: "/repo",
          onClose: vi.fn(),
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(invoke).toHaveBeenCalledWith("teammates_mcp_enforcement_info");
    const mcpRow = document.body.querySelector('[data-setting-row="mcp-access"]');
    expect(mcpRow?.querySelector('[data-mcp-enforcement-badge="blocked"]')).not.toBeNull();
    const note = mcpRow?.querySelector('[role="note"]');
    expect(note).not.toBeNull();
    expect(note?.textContent).toContain("omp");
    expect(note?.textContent).toContain("claude");
  });
});
