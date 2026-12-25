import { describe, expect, it } from "vitest";
import {
  filterRailByQuery,
  reorderPinnedIds,
  sortByPinnedOrder,
} from "./railOrder";
import type { TeammateProfile } from "./types";

function entry(id: string, name: string, role = "", preview = "") {
  return {
    profile: {
      id,
      kind: id === "lead" ? ("main" as const) : ("specialist" as const),
      name,
      role,
      mascot: { shape: "circle" as const, color: "#1a80fa" },
      scope: { projects: "all" as const, paths: [] },
      chatModelSelection: { harness: "codex", model: "gpt-5" },
      autonomy: "auto" as const,
      pinnedSkills: [],
      pinned: true,
      sessionId: `s-${id}`,
      status: "idle" as const,
      revision: 1,
      createdAt: 0,
      updatedAt: 0,
      instructions: "",
      memory: "",
      rules: [],
    } satisfies TeammateProfile,
    preview,
  };
}

describe("railOrder", () => {
  it("reorders pinned IDs cleanly", () => {
    expect(reorderPinnedIds(["lead", "fe", "be", "qa"], "qa", "fe")).toEqual([
      "lead",
      "qa",
      "fe",
      "be",
    ]);
  });

  it("sorts entries according to persisted pinned order", () => {
    const items = [entry("lead", "Lead"), entry("fe", "Frontend"), entry("qa", "QA")];
    const sorted = sortByPinnedOrder(items, ["qa", "lead", "fe"]);
    expect(sorted.map((x) => x.profile.id)).toEqual(["qa", "lead", "fe"]);
  });

  it("filters rail entries by name, role, or preview", () => {
    const items = [
      entry("fe", "Frontend", "UI components", "Updated modal"),
      entry("be", "Backend", "Rust APIs", "Fixed SQLite"),
    ];
    expect(filterRailByQuery(items, "rust").map((x) => x.profile.id)).toEqual(["be"]);
    expect(filterRailByQuery(items, "modal").map((x) => x.profile.id)).toEqual(["fe"]);
  });
});
