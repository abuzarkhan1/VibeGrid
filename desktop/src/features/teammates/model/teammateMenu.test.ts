import { describe, expect, it } from "vitest";
import type { TeammateProfile } from "./types";
import {
  computeCrewMenuTarget,
  decideCrewMenuToggle,
  isCrewToggleShortcut,
} from "./teammateMenu";

function profile(id: string, kind: "main" | "specialist", name: string): TeammateProfile {
  return {
    id,
    kind,
    name,
    role: "Role",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: [], paths: [] },
    chatModelSelection: { harness: "codex", model: "codex:test" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: false,
    sessionId: `s-${id}`,
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
  };
}

describe("Crew menu model", () => {
  const profiles = [profile("lead", "main", "Atlas"), profile("be", "specialist", "Backend")];

  it("labels Open <Name> with active, last-open, or main teammate fallback", () => {
    expect(computeCrewMenuTarget([], null)).toEqual({
      openLabel: "Open Crew",
      newLabel: "New Teammate…",
      targetTeammateId: null,
    });
    expect(computeCrewMenuTarget(profiles, null).targetTeammateId).toBe("lead");
    expect(computeCrewMenuTarget(profiles, "be").openLabel).toBe("Open Backend");
    expect(computeCrewMenuTarget(profiles, "missing", "be").openLabel).toBe("Open Backend");
  });

  it("toggles Crew view closed when already open on target and opens otherwise", () => {
    expect(
      decideCrewMenuToggle({ teammatesOpen: false, activeTeammateId: "lead", targetTeammateId: "lead" }),
    ).toEqual({ action: "open", teammateId: "lead" });
    expect(
      decideCrewMenuToggle({ teammatesOpen: true, activeTeammateId: "lead", targetTeammateId: "lead" }),
    ).toEqual({ action: "close" });
    expect(
      decideCrewMenuToggle({ teammatesOpen: true, activeTeammateId: "be", targetTeammateId: "lead" }),
    ).toEqual({ action: "open", teammateId: "lead" });
  });

  it("recognizes ⌥⌘B and rejects stray modifier combinations", () => {
    expect(isCrewToggleShortcut({ altKey: true, metaKey: true, ctrlKey: false, shiftKey: false, code: "KeyB", key: "b" })).toBe(true);
    expect(isCrewToggleShortcut({ altKey: true, metaKey: true, ctrlKey: false, shiftKey: true, code: "KeyB", key: "B" })).toBe(false);
    expect(isCrewToggleShortcut({ altKey: true, metaKey: false, ctrlKey: false, shiftKey: false, code: "KeyB", key: "b" })).toBe(false);
    expect(isCrewToggleShortcut({ altKey: true, metaKey: true, ctrlKey: false, shiftKey: false, code: "KeyC", key: "c" })).toBe(false);
  });
});
