// @vitest-environment happy-dom
import { beforeEach, it, expect } from "vitest";
import { newSession, type Session } from "../../sessions/model/session";
import { islandActivity } from "./islandActivity";
import {
  loadIslandPreferences,
  saveIslandPreferences,
} from "./islandPreferences";
import type { TeammateProfile, TeammateTask } from "../model/types";

beforeEach(() => localStorage.clear());
const prefs = { ...loadIslandPreferences(), enabled: true };
const session = (id: string, patch: Partial<Session> = {}): Session => ({
  ...newSession("codex", "/work/desktop"),
  id,
  title: "Secret title",
  busy: true,
  ...patch,
});
const profile = { id: "tm", name: "QA", sessionId: "mate" } as TeammateProfile;
const task = {
  taskId: "build",
  teammateId: "tm",
  title: "Test",
  state: "working",
  targetProjectCwd: "/work",
  workerSessionId: "w",
} as TeammateTask;
const input = {
  sessions: [session("c"), session("w")],
  tasks: [task],
  profiles: [profile],
};
it("upgrades legacy activity to Chat and Crew while preserving explicit filters", () => {
  localStorage.setItem("vibegrid:crew-island-enabled", "1");
  expect(loadIslandPreferences()).toMatchObject({
    source: "both",
    enabled: true,
    visibility: "all",
  });
  saveIslandPreferences({ source: "crew", details: false });
  expect(loadIslandPreferences()).toMatchObject({
    source: "crew",
    enabled: true,
    details: false,
  });
});
it("lists work once and keeps source boundaries", () => {
  for (const [source, ids] of [
    ["both", ["c", "w"]],
    ["chat", ["c"]],
    ["crew", ["w"]],
  ] as const) {
    const { rows } = islandActivity(input, { ...prefs, source }, new Map(), 1);
    expect(rows.map((r) => r.sessionId)).toEqual(ids);
  }
});
it("suppresses foreground, hidden workers, excluded sessions and private details", () => {
  const { rows } = islandActivity(
    {
      ...input,
      sessions: [
        ...input.sessions,
        session("child", { orchestrationLeadId: "c" }),
        session("mono"),
      ],
      excluded: new Set(["mono"]),
      visibleTask: "build",
    },
    { ...prefs, details: false, visibility: "background" },
    new Map(),
    1,
  );
  expect(rows).toEqual([
    { id: "s:c", sessionId: "c", title: "Chat", mode: "working" },
  ]);
});
it("keeps simultaneous outcomes for four seconds without replaying restored history", () => {
  const done = {
    ...input,
    sessions: [session("c", { busy: false, turnState: "failed" })],
    tasks: [{ ...task, state: "completed" as const }],
  };
  expect(islandActivity(done, prefs, new Map(), 1).rows).toEqual([]);
  const running = islandActivity(input, prefs, new Map(), 2);
  const result = islandActivity(done, prefs, running.history, 3);
  expect(result.rows.map((r) => r.mode)).toEqual(["failed", "completed"]);
  expect(islandActivity(done, prefs, result.history, 4003).rows).toEqual([]);
  expect(
    islandActivity(
      done,
      { ...prefs, completions: false },
      running.history,
      3,
    ).rows.map((r) => r.mode),
  ).toEqual(["failed"]);
});
it("prioritizes worker approvals and questions over running work", () => {
  const sessions = [
    session("a"),
    session("b", { pendingQuestion: { requestId: 3, questions: [] } }),
    session("w", {
      blocks: [
        { id: "p", role: "tool", text: "Read", approval: { requestId: 7 } },
      ],
    }),
  ];
  const { rows } = islandActivity(
    { ...input, sessions },
    { ...prefs, visibility: "attention" },
    new Map(),
    1,
  );
  expect(rows.map((r) => r.mode)).toEqual(["approval", "question"]);
  expect(rows[0]).toMatchObject({
    taskId: "build",
    sessionId: "w",
    requestId: 7,
  });
});
import { vi } from "vitest";
import { routeIslandAction } from "./islandActions";
const handlers = () => ({
  openChat: vi.fn(),
  openTeammatesView: vi.fn(),
  onApproval: vi.fn(),
  onQuestionReply: vi.fn(),
});
it("opens the exact task or chat independently of the current selection", () => {
  const { rows } = islandActivity(input, prefs, new Map(), 1);
  const actions = handlers();
  rows.forEach((row) =>
    routeIslandAction({ row, kind: "open" }, input.sessions, actions),
  );
  expect(actions.openChat).toHaveBeenCalledWith("c");
  expect(actions.openTeammatesView).toHaveBeenCalledWith("tm", "build");
});
it("rejects changed, stale, private and complex requests", () => {
  const approval = { requestId: 5 };
  const pending = session("w", {
    blocks: [
      {
        id: "a",
        role: "tool",
        text: "Test",
        tool: { kind: "execute", detail: "npm test" },
        approval,
      },
    ],
  });
  const rowFor = (s: Session, details = true) =>
    islandActivity(
      { ...input, sessions: [s] },
      { ...prefs, details },
      new Map(),
      5,
    ).rows[0];
  const row = rowFor(pending);
  const actions = handlers();
  const action = { row, kind: "approve", decision: "allow" } as const;
  routeIslandAction(action, [pending], actions);
  expect(actions.onApproval).toHaveBeenCalledWith("w", 5, "allow");
  expect(rowFor(pending, false).quick).toBeUndefined();
  pending.blocks[0].tool!.detail = "npm test && git push";
  expect(rowFor(pending).quick).toBeUndefined();
  routeIslandAction(action, [pending], actions);
  pending.blocks[0].tool!.detail = "npm test";
  pending.blocks[0].approval!.decided = "deny";
  routeIslandAction(action, [pending], actions);
  expect(actions.onApproval).toHaveBeenCalledTimes(1);
});
it("routes a simple answer through the real question request and leaves complex prompts to chat", () => {
  const q = {
    id: "theme",
    prompt: "Theme?",
    allowCustom: true,
    multiSelect: false,
    options: [{ id: "dark", label: "Dark" }],
  };
  const s = session("c", { pendingQuestion: { requestId: 9, questions: [q] } });
  const first = () =>
    islandActivity({ ...input, sessions: [s] }, prefs, new Map(), 5).rows[0];
  const row = first(),
    actions = handlers();
  routeIslandAction({ row, kind: "answer", option: "dark" }, [s], actions);
  routeIslandAction({ row, kind: "answer", text: " Bright " }, [s], actions);
  expect(actions.onQuestionReply).toHaveBeenCalledWith("c", 9, {
    kind: "answered",
    answers: { theme: ["dark"] },
  });
  expect(actions.onQuestionReply).toHaveBeenCalledWith("c", 9, {
    kind: "answered",
    answers: {},
    custom: { theme: "Bright" },
  });
  s.pendingQuestion!.requestId++;
  routeIslandAction({ row, kind: "answer", option: "dark" }, [s], actions);
  expect(actions.onQuestionReply).toHaveBeenCalledTimes(2);
  q.multiSelect = true;
  expect(first().options).toBeUndefined();
});

it("keeps real Crew chats projected into the legacy Vibe roster, without reviving unrelated Vibes", () => {
  const projected = {
    ...input,
    sessions: [session("c"), session("mate"), session("old-vibe")],
    tasks: [],
    excluded: new Set(["mate", "old-vibe"]),
  };
  const both = islandActivity(projected, prefs, new Map(), 1);
  expect(both.rows.map((r) => r.sessionId)).toEqual(["c", "mate"]);
  expect(both.rows[1].teammateId).toBe("tm");
  expect(
    islandActivity(
      projected,
      { ...prefs, source: "crew" },
      new Map(),
      1,
    ).rows.map((r) => r.sessionId),
  ).toEqual(["mate"]);
  expect(
    islandActivity(
      projected,
      { ...prefs, source: "chat" },
      new Map(),
      1,
    ).rows.map((r) => r.sessionId),
  ).toEqual(["c"]);
});

import { controlChat } from "./islandChat";
it("streams only the chosen session and keeps it open until back, honoring privacy", () => {
  const blocks: Session["blocks"] = [
    { id: "a", role: "assistant", text: "Reply" },
    { id: "r", role: "reasoning", text: "Private" },
  ];
  const s = session("c", { blocks, busy: false, turnState: "completed" });
  const selected = { ...input, sessions: [s], selected: "s:c" };
  const result = islandActivity(selected, prefs, new Map(), 8000);
  expect(result.rows.find((r) => r.id === "s:c")?.chat?.lines).toEqual([
    blocks[0],
  ]);
  expect(result.rows.find((r) => r.id === "t:build")?.chat).toBeUndefined();
  expect(
    islandActivity(
      { ...selected, selected: undefined },
      prefs,
      result.history,
      8100,
    ).rows.map((r) => r.id),
  ).toEqual(["t:build"]);
  const hidden = islandActivity(
    { ...selected, sessions: [{ ...s, busy: true }] },
    { ...prefs, details: false },
    new Map(),
    1,
  );
  expect(JSON.stringify(hidden.rows)).not.toMatch(
    /Reply|Private|preview|Secret/,
  );
});
it("rejects a stale turn, directs chat input and stop to the correct owner and protects task workers", async () => {
  const bridge = { submit: vi.fn(async () => true), stop: vi.fn() };
  const sessions = [
    session("c", { blocks: [{ id: "u", role: "user", text: "go" }] }),
  ];
  const row = islandActivity(
    { ...input, sessions, selected: "s:c" },
    prefs,
    new Map(),
    1,
  ).rows[0];
  expect(
    await controlChat(
      { row, kind: "send", text: " continue " },
      sessions,
      bridge,
    ),
  ).toBe(true);
  expect(bridge.submit).toHaveBeenCalledWith("c", "continue", []);
  expect(
    await controlChat(
      { row: { ...row, turn: "old" }, kind: "stop" },
      sessions,
      bridge,
    ),
  ).toBe(false);
  expect(
    await controlChat(
      { row: { ...row, taskId: "build" }, kind: "stop" },
      sessions,
      bridge,
    ),
  ).toBe(false);
  expect(await controlChat({ row, kind: "stop" }, sessions, bridge)).toBe(true);
  expect(bridge.stop).toHaveBeenCalledTimes(1);
});
it("distinguishes stopped turns and surfaces plans needing review", () => {
  const s = session("c", { busy: false, turnState: "interrupted" });
  const selected = { ...input, sessions: [s], selected: "s:c" };
  expect(
    islandActivity(selected, prefs, new Map(), 1).rows.find(
      (r) => r.id === "s:c",
    )?.mode,
  ).toBe("stopped");
  s.blocks = [
    { id: "p", role: "plan", text: "Build it", plan: { status: "ready" } },
  ];
  expect(
    islandActivity(
      { ...selected, selected: undefined },
      { ...prefs, visibility: "attention" },
      new Map(),
      1,
    ).rows[0].mode,
  ).toBe("plan");
});
