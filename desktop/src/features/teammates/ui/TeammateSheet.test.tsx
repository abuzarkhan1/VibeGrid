// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TeammateRevisionConflict, updateTeammate } from "../model/teammatesActions";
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
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []), isTauri: () => false }));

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
});
