import { describe, expect, it } from "vitest";
import { crewRailGroups, crewRailActivity } from "./crewRail";
import { deriveListEntry } from "./unread.logic";
import type { TeammateProfile, TeammateTask } from "./types";

function entry(id: string, pinned = false, markedUnread = false) {
  return deriveListEntry(
    {
      id,
      sessionId: id,
      name: id,
      role: "Designer",
      status: "idle",
      createdAt: 100,
      updatedAt: 100,
      kind: id === "lead" ? "main" : "specialist",
      pinned,
      markedUnread,
    } as TeammateProfile,
    { tasks: [], delegations: [] },
  );
}

describe("Crew rail visibility", () => {
  const entries = [
    entry("lead"),
    entry("design", true, true),
    { ...entry("qa", true), status: "working" as const },
    { ...entry("docs"), status: "working" as const },
    { ...entry("deploy", true), status: "waiting" as const, needsYou: true },
  ];
  const prefs = {
    filter: "working" as const,
    sort: "recent" as const,
    pinOrder: ["qa", "design"],
    hiddenIds: new Set<string>(),
    sections: [],
    manualOrder: [],
    query: "",
  };
  it("applies one filter to Lead, pinned, waiting and regular rows", () => {
    const active = crewRailGroups(entries, prefs);
    expect(active.pinned.map((e) => e.profile.id)).toEqual(["qa"]);
    expect(active.ungrouped.map((e) => e.profile.id)).toEqual(["docs"]);
    expect(active.waiting).toHaveLength(0);
    expect(
      crewRailGroups(entries, { ...prefs, filter: "unread" }).pinned.map(
        (e) => e.profile.id,
      ),
    ).toEqual(["design"]);
    expect(
      crewRailGroups(entries, { ...prefs, filter: "waiting" }).waiting.map(
        (e) => e.profile.id,
      ),
    ).toEqual(["deploy"]);
  });
  it("preserves full pin order when filtering, and excludes hidden and deleting rows", () => {
    const active = crewRailGroups(entries, {
      ...prefs,
      filter: "all",
      hiddenIds: new Set(["deploy"]),
      pendingId: "qa",
    });
    expect(active.pinned.map((e) => e.profile.id)).toEqual(["design", "lead"]);
    expect(active.pinIds).toEqual(["qa", "design", "lead", "deploy"]);
    expect(active.waiting).toHaveLength(0);
    expect(active.hidden.map((e) => e.profile.id)).toEqual(["deploy"]);
  });
  it("keeps folders and query matching consistent", () => {
    const active = crewRailGroups(entries, {
      ...prefs,
      query: "doc",
      sections: [
        {
          id: "folder",
          name: "Project",
          teammateIds: ["docs"],
          collapsed: false,
        },
      ],
    });
    expect(active.sections[0]!.items.map((e) => e.profile.id)).toEqual([
      "docs",
    ]);
    expect(active.ungrouped).toHaveLength(0);
    expect(active.pinned).toHaveLength(0);
  });
});

describe("Crew activity", () => {
  const profile = entry("web").profile;
  const task = {
    teammateId: "web",
    state: "working",
    title: "Dashboard",
    progress: { currentStep: "Testing" },
    updatedAt: 200,
  } as TeammateTask;
  it("shows the current task step and role when idle", () => {
    expect(crewRailActivity(profile, [task], [], [], 250).line).toBe("Testing");
    expect(crewRailActivity(profile, [], [], [], 250).line).toBe("Designer");
  });
  it("marks questions and approvals in worker sessions as needing attention", () => {
    const worker = { ...task, workerSessionId: "worker" };
    const activity = crewRailActivity(
      profile,
      [worker],
      [],
      [{ id: "worker", pendingQuestion: true, blocks: [] } as never],
      250,
    );
    expect(activity.entry.status).toBe("waiting");
    expect(activity.line).toContain("Question");
  });
});
