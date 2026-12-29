// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { newSession, type Session } from "../../sessions/model/session";
import { setWindowFocused } from "../../notifications/model/notifications";
import { knownNotificationProject } from "../../notifications/model/notificationProjects";
import { updateNotificationPreferences } from "../../notifications/model/notificationPreferences";
import { saveIslandPreferences } from "./islandPreferences";
import { useIslandActivity } from "./useIslandActivity";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  isTauri: () => true,
}));
const session = {
  ...newSession("codex", "/work/desktop"),
  id: "chat",
  busy: true,
};
const profiles: never[] = [],
  tasks: never[] = [];
function Harness({ s }: { s: Session }) {
  useIslandActivity({ sessions: [s], profiles, tasks, visibleSession: "chat" });
  return null;
}
let root: ReturnType<typeof createRoot>;
const render = (s: Session) =>
  act(() => {
    root.render(createElement(Harness, { s }));
  });
const focus = (value: boolean) => {
  setWindowFocused(value);
  window.dispatchEvent(new Event("vibegrid:workspace-focus"));
};
function lastRows() {
  return (
    vi
      .mocked(invoke)
      .mock.calls.filter(([cmd]) => cmd === "dynamic_island_push_state")
      .pop()?.[1] as { rows: unknown[] }
  ).rows;
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  localStorage.clear();
  setWindowFocused(false);
  vi.clearAllMocks();
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});
it("hides visible work, follows focus changes and respects project mute without another session update", () => {
  saveIslandPreferences({ enabled: true, visibility: "background" });
  render(session);
  expect(lastRows()).toHaveLength(1);
  focus(true);
  expect(lastRows()).toEqual([]);
  focus(false);
  expect(lastRows()).toHaveLength(1);
  const project = knownNotificationProject(session.cwd)!;
  updateNotificationPreferences([project.id], {
    mutedUntil: Date.now() + 2000,
  });
  expect(lastRows()).toEqual([]);
  vi.advanceTimersByTime(2100);
  expect(lastRows()).toHaveLength(1);
  act(() => saveIslandPreferences({ enabled: false }));
  expect(lastRows()).toEqual([]);
});
it("does not send each streamed token and clears one-shot completions", () => {
  saveIslandPreferences({ enabled: true });
  render(session);
  const count = vi.mocked(invoke).mock.calls.length;
  for (let i = 0; i < 8; i++)
    render({
      ...session,
      blocks: [{ id: "a", role: "assistant", text: "a".repeat(i) }],
    });
  vi.advanceTimersByTime(110);
  expect(invoke).toHaveBeenCalledTimes(count);
  render({ ...session, busy: false, turnState: "completed" });
  vi.advanceTimersByTime(110);
  expect(lastRows()[0]).toMatchObject({ mode: "completed" });
  vi.advanceTimersByTime(4000);
  expect(lastRows()).toEqual([]);
  render({ ...session, busy: false, turnState: "completed" });
  vi.advanceTimersByTime(110);
  expect(lastRows()).toEqual([]);
});
