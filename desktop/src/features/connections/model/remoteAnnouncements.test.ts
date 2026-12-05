// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HostSessionSummary } from "./protocol";

const request = vi.fn();
vi.mock("./connections", () => ({ remoteRequest: (...args: unknown[]) => request(...args) }));
const announce = vi.fn(async () => {});
vi.mock("../../notifications/model/notifications", () => ({
  announceSessionFinished: (...args: unknown[]) => announce(...args),
}));

const {
  announceSettledTurns,
  announcesFinishedTurns,
  forgetAnnouncedSettles,
  forgetRemoteAnnouncementSettings,
  settledBetween,
} = await import("./remoteAnnouncements");

/** The moment the announcements are measured against, so a test never races the
 * clock. Every fixture's `updatedAt` is relative to it. */
const NOW = 1_700_000_000_000;

function row(
  id: string,
  status: "running" | "idle" | "interrupted",
  updatedAt = NOW - 1_000,
): HostSessionSummary {
  return {
    id,
    title: `Thread ${id}`,
    harness: "codex",
    cwd: `remote://machine/repos/${id}`,
    model: "codex:gpt-5",
    status,
    revision: 1,
    updatedAt,
    projectId: "project",
  } as HostSessionSummary;
}

beforeEach(() => {
  request.mockReset();
  announce.mockClear();
  forgetAnnouncedSettles();
  forgetRemoteAnnouncementSettings();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

describe("settledBetween", () => {
  it("reports only a turn that was running and is now finished", () => {
    expect(
      settledBetween(
        [row("a", "running"), row("b", "idle", NOW - 5)],
        [row("a", "idle", NOW - 9), row("b", "idle", NOW - 6)],
      ).map((entry) => entry.id),
    ).toEqual(["a"]);
  });

  it("does not announce a settle this desktop never saw start", () => {
    // It finished while the app was closed: the list is the first sight of it.
    expect(settledBetween([], [row("a", "idle")])).toEqual([]);
  });

  it("treats an interrupted turn as settled too", () => {
    expect(
      settledBetween([row("a", "running")], [row("a", "interrupted")]).map(
        (entry) => entry.id,
      ),
    ).toEqual(["a"]);
  });
});

describe("announcesFinishedTurns", () => {
  it("is off unless the computer said the exact word", async () => {
    request.mockResolvedValue({ settings: {} });
    expect(await announcesFinishedTurns("m1")).toBe(false);
    forgetRemoteAnnouncementSettings();
    request.mockResolvedValue({ settings: { notifyOnFinish: "TRUE" } });
    expect(await announcesFinishedTurns("m1")).toBe(true);
    forgetRemoteAnnouncementSettings();
    request.mockResolvedValue({ settings: { notifyOnFinish: "yes please" } });
    expect(await announcesFinishedTurns("m1")).toBe(false);
  });

  it("treats a host that cannot answer as not asking", async () => {
    request.mockRejectedValue(new Error("unknown method"));
    expect(await announcesFinishedTurns("old-host")).toBe(false);
  });

  it("asks once, so a poll cannot hammer the host", async () => {
    request.mockResolvedValue({ settings: { notifyOnFinish: "true" } });
    await announcesFinishedTurns("m1");
    await announcesFinishedTurns("m1");
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("announceSettledTurns", () => {
  it("announces a settled turn when the computer asked for it", async () => {
    request.mockResolvedValue({ settings: { notifyOnFinish: "true" } });
    await announceSettledTurns({
      machineId: "m1",
      before: [row("a", "running")],
      after: [row("a", "idle", NOW - 42)],
      now: NOW,
    });
    expect(announce).toHaveBeenCalledTimes(1);
    const [session, visible] = announce.mock.calls[0] as unknown as [
      { id: string; cwd: string },
      boolean,
    ];
    expect(session.id).toBe("a");
    // The rail's own remote key, so the project's notification rule applies.
    expect(session.cwd).toBe("remote://machine/repos/a");
    expect(typeof visible).toBe("boolean");
  });

  it("stays quiet when the computer did not ask", async () => {
    request.mockResolvedValue({ settings: {} });
    await announceSettledTurns({
      machineId: "m1",
      before: [row("a", "running")],
      after: [row("a", "idle")],
      now: NOW,
    });
    expect(announce).not.toHaveBeenCalled();
  });

  it("announces the same settle once, however many polls see it", async () => {
    request.mockResolvedValue({ settings: { notifyOnFinish: "true" } });
    const before = [row("a", "running")];
    const after = [row("a", "idle", NOW - 42)];
    await announceSettledTurns({ machineId: "m1", before, after, now: NOW });
    await announceSettledTurns({ machineId: "m1", before, after, now: NOW });
    // A second settle (new updatedAt) is a new turn's end and does announce.
    await announceSettledTurns({
      machineId: "m1",
      before: [row("a", "running", NOW - 43)],
      after: [row("a", "idle", NOW - 44)],
      now: NOW,
    });
    expect(announce).toHaveBeenCalledTimes(2);
  });

  it("leaves the session the person is looking at alone", async () => {
    request.mockResolvedValue({ settings: { notifyOnFinish: "true" } });
    // A window with focus means the person is here: the app's own indicator
    // carries it, so no system banner is raised.
    await announceSettledTurns({
      machineId: "m1",
      before: [row("a", "running")],
      after: [row("a", "idle")],
      now: NOW,
    });
    expect(announce.mock.calls[0]?.[1]).toBe(true);
  });
});

describe("a turn that settled while the app was closed", () => {
  it("is history, not a banner about something that just happened", async () => {
    request.mockResolvedValue({ settings: { notifyOnFinish: "true" } });
    // The list cached on disk said "running" hours ago; the first poll after
    // opening sees it settled. That is not news the person can act on now.
    await announceSettledTurns({
      machineId: "m1",
      before: [row("a", "running", NOW - 3 * 60 * 60_000)],
      after: [row("a", "idle", NOW - 3 * 60 * 60_000 + 1)],
      now: NOW,
    });
    expect(announce).not.toHaveBeenCalled();

    // A settle from a moment ago still announces.
    await announceSettledTurns({
      machineId: "m1",
      before: [row("b", "running", NOW - 20_000)],
      after: [row("b", "idle", NOW - 5_000)],
      now: NOW,
    });
    expect(announce).toHaveBeenCalledTimes(1);
  });
});
