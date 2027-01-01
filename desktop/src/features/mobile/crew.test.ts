import { describe, expect, it, vi } from "vitest";

vi.mock("../vibes/model/vibe", async (original) => ({
  ...(await original<typeof import("../vibes/model/vibe")>()),
  isVibeSession: (id: string) => id === "vibe",
}));

import type { SessionSummary } from "../sessions/data/sessionStore";
import type { Session } from "../sessions/model/session";
import { activityFeed, crewMembers, crewTasks } from "./crew";

const session = (id: string, extra: Partial<Session> = {}) =>
  ({
    id,
    harness: "claude",
    model: "claude:sonnet-5",
    title: id,
    cwd: "/work/cart",
    blocks: [
      {
        id: `${id}-plan`,
        role: "tasks",
        text: "",
        taskList: { items: [{ id: "1", text: `${id} step`, status: "pending" }] },
      },
    ],
    ...extra,
  }) as Session;

const sessions = [
  session("open"),
  session("vibe"),
  session("ask", { inboxAsk: { key: "issue" } } as unknown as Partial<Session>),
  session("worker", { orchestrationLeadId: "open" }),
];
const crew = { profiles: [], tasks: [] };
const projects = ["/work/cart"];

describe("what the phone's crew and activity views reveal", () => {
  it("leaves out sessions the phone cannot open", () => {
    const stored = [
      { ...session("vibe"), updatedAt: 1 },
      { ...session("past"), updatedAt: 1 },
    ] as unknown as SessionSummary[];
    const { events } = activityFeed(sessions, stored, projects);
    expect(events.map((event) => event.sessionId).sort()).toEqual([
      "open",
      "past",
    ]);
  });

  it("lists a worker's steps without a link to its hidden session", () => {
    const { tasks } = crewTasks(crew, sessions, projects);
    expect(
      tasks.map((task) => [task.title, "sessionId" in task && task.sessionId]),
    ).toEqual([
      ["open step", "open"],
      ["worker step", false],
    ]);
    const { members } = crewMembers(crew, [], sessions, projects);
    expect(members).toHaveLength(1);
    expect(members[0]).not.toHaveProperty("sessionId");
  });
});
