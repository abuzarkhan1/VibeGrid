// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newSession } from "../../sessions/model/session";
import { hasUnreadReply } from "./unread.logic";
import { teammateNotificationDecision } from "./unread.logic";
import { buildTeammateRuntimeSignals } from "./teammateRuntime";
import { teammateUnread } from "./teammatesStore";
import { loadCrewViewOpen, loadOpenTeammateId, saveCrewViewOpen, saveOpenTeammateId } from "./teammateUiBus";
import type { TeammateProfile } from "./types";

function profile(overrides: Partial<TeammateProfile> = {}): TeammateProfile {
  return {
    id: "tm-1",
    kind: "specialist",
    name: "Frontend",
    role: "UI",
    mascot: { shape: "circle", color: "#1a80fa" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "claude", model: "" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: true,
    sessionId: "s-front",
    status: "idle",
    revision: 1,
    createdAt: 1_000,
    updatedAt: 1_000,
    instructions: "",
    memory: "",
    rules: [],
    ...overrides,
  };
}

describe("unread, silent-reply and notification rules", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("uses readAt ?? createdAt baseline and markedUnread override in both unread helpers", () => {
    const p = profile({ readAt: 2_000 });
    expect(hasUnreadReply(p, 2_000)).toBe(false);
    expect(hasUnreadReply(p, 2_001)).toBe(true);
    expect(teammateUnread(p, 2_000)).toBe(false);
    expect(teammateUnread(p, 2_001)).toBe(true);

    const unreadRead: TeammateProfile = profile({ readAt: undefined, markedUnread: true });
    expect(hasUnreadReply(unreadRead, null)).toBe(true);
    expect(teammateUnread(unreadRead)).toBe(true);

    const neverRead = profile({ readAt: undefined, markedUnread: false });
    expect(hasUnreadReply(neverRead, 1_500)).toBe(true);
    expect(teammateUnread(neverRead, 1_500)).toBe(true);
    expect(teammateUnread(neverRead, 500)).toBe(false);
  });

  it("ignores SILENT replies in preview and last activity signals and only notifies when unfocused or closed", () => {
    const session = {
      ...newSession("claude", "/repo"),
      id: "s-front",
      busy: false,
      blocks: [
        { id: "u1", role: "user", text: "How is it going?", sentAt: 1_500 },
        { id: "a1", role: "assistant", text: "Making progress", sentAt: 2_000 },
        { id: "a2", role: "assistant", text: "SILENT", sentAt: 9_000 },
      ],
    } as ReturnType<typeof newSession>;
    const signals = buildTeammateRuntimeSignals([session]);
    expect(signals.sessionLastActivity.get("s-front")).toBe(2_000);
    expect(signals.sessionPreview.get("s-front")).toBe("Making progress");

    const mate = profile();
    const base = {
      enabled: true,
      openTeammateId: mate.id,
      windowFocused: true,
      isWorkerThread: false,
      nextStatus: "waiting" as const,
      previousStatus: "working" as const,
      waitReason: "approval" as const,
      finalReportLanded: false,
      startedOpenWork: false,
    };
    expect(teammateNotificationDecision(mate, base)).toEqual({ notify: false });
    expect(teammateNotificationDecision(mate, { ...base, windowFocused: false }).notify).toBe(true);
    expect(teammateNotificationDecision(mate, { ...base, openTeammateId: undefined }).notify).toBe(true);
    expect(teammateNotificationDecision(mate, { ...base, enabled: false, windowFocused: false }).notify).toBe(false);
  });

  it("M8.2d: persists selected mate and Crew view open flag across module reloads", async () => {
    saveOpenTeammateId("tm-front");
    saveCrewViewOpen(true);
    expect(loadOpenTeammateId()).toBe("tm-front");
    expect(loadCrewViewOpen()).toBe(true);

    vi.resetModules();
    const fresh = await import("./teammateUiBus");
    expect(fresh.loadOpenTeammateId()).toBe("tm-front");
    expect(fresh.loadCrewViewOpen()).toBe(true);

    fresh.saveOpenTeammateId(undefined);
    fresh.saveCrewViewOpen(false);
    expect(fresh.loadOpenTeammateId()).toBeUndefined();
    expect(fresh.loadCrewViewOpen()).toBe(false);
  });
});
