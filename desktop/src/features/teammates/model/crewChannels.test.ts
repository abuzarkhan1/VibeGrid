// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveCrewLocale } from "./crewI18n";
import {
  deriveChannelWaitItems,
  inferQueueReasonCode,
  type ChannelWaitItem,
  type ResourceLockSnapshot,
} from "./crewChannels";
import { ChannelWaitBanner } from "../ui/ChannelWaitBanner";
import type { TeammateProfile, TeammateTask } from "./types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => null),
  isTauri: vi.fn(() => false),
}));

function makeProfile(
  id: string,
  name: string,
  overrides: Partial<TeammateProfile> = {},
): TeammateProfile {
  return {
    id,
    kind: "specialist",
    name,
    role: "Engineer",
    mascot: { shape: "circle", color: "#3b82f6" },
    scope: { projects: ["/repo"], paths: [] },
    chatModelSelection: { harness: "codex", model: "codex:test" },
    autonomy: "auto",
    pinnedSkills: [],
    pinned: false,
    sessionId: `sess-${id}`,
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "",
    memory: "",
    rules: [],
    ...overrides,
  };
}

function makeTask(overrides: Partial<TeammateTask> = {}): TeammateTask {
  return {
    taskId: "task-1",
    teammateId: "tm-qa",
    targetProjectCwd: "/repo",
    title: "Verify checkout",
    state: "queued",
    stoppedByUser: false,
    revision: 1,
    createdAt: 100,
    updatedAt: 200,
    ...overrides,
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  saveCrewLocale("en");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe("crewChannels typed wait queue & ChannelWaitBanner", () => {
  const profiles = [
    makeProfile("tm-lead", "Lead"),
    makeProfile("tm-fe", "Frontend"),
    makeProfile("tm-be", "Backend"),
    makeProfile("tm-qa", "QA"),
  ];

  it("maps each typed queueReasonCode directly and prioritizes it over legacy substring heuristics", () => {
    const locks: ResourceLockSnapshot = {
      browserHolders: [
        { paneId: "pane-1", sessionId: "sess-tm-fe", teammateId: "tm-fe", profileSlug: "qa" },
      ],
      worktreeHolders: [
        { path: "/repo", removing: false, teammateId: "tm-be" },
      ],
    };

    const tasks: TeammateTask[] = [
      makeTask({
        taskId: "t-working-1",
        teammateId: "tm-lead",
        state: "working",
      }),
      makeTask({
        taskId: "t-working-2",
        teammateId: "tm-be",
        state: "working",
      }),
      makeTask({
        taskId: "t-browser",
        teammateId: "tm-qa",
        queueReason: "waiting-slot",
        queueReasonCode: "browser-lock",
      }),
      makeTask({
        taskId: "t-worktree",
        teammateId: "tm-qa",
        queueReason: "rate limit text that must not override typed code",
        queueReasonCode: "worktree-lock",
      }),
      makeTask({
        taskId: "t-cap",
        teammateId: "tm-qa",
        queueReason: "waiting-slot",
        queueReasonCode: "concurrency-cap",
      }),
      makeTask({
        taskId: "t-rate",
        teammateId: "tm-fe",
        queueReason: "resume-teammate",
        queueReasonCode: "rate-limit",
      }),
      makeTask({
        taskId: "t-busy",
        teammateId: "tm-lead",
        queueReason: "waiting-slot",
        queueReasonCode: "teammate-busy",
        holderTeammateId: "tm-lead",
      }),
    ];

    const waits = deriveChannelWaitItems(tasks, profiles, {
      maxParallelTasks: 4,
      locks,
    });
    expect(waits).toHaveLength(5);

    const browser = waits.find((w) => w.reason === "browser-lock")!;
    expect(browser.holderTeammateId).toBe("tm-fe");
    expect(browser.holderTeammateName).toBe("Frontend");
    expect(browser.detail).toContain("Waiting for Frontend: browser lock");

    const worktree = waits.find((w) => w.reason === "worktree-lock")!;
    expect(worktree.holderTeammateId).toBe("tm-be");
    expect(worktree.holderTeammateName).toBe("Backend");
    expect(worktree.detail).toContain("Waiting for Backend: worktree lock");

    const cap = waits.find((w) => w.reason === "concurrency-cap")!;
    expect(cap.holderTeammateId).toBeUndefined();
    expect(cap.slotsInUse).toBe(2);
    expect(cap.maxSlots).toBe(4);
    expect(cap.detail).toContain("2 of 4 slots in use");

    const rate = waits.find((w) => w.reason === "rate-limit")!;
    expect(rate.reason).toBe("rate-limit");

    const busy = waits.find((w) => w.reason === "teammate-busy")!;
    expect(busy.holderTeammateId).toBe("tm-lead");
    expect(busy.holderTeammateName).toBe("Lead");
  });

  it("keeps legacy substring matching as fallback when queueReasonCode is absent", () => {
    expect(inferQueueReasonCode("Waiting for browser lock")).toBe("browser-lock");
    expect(inferQueueReasonCode("link-project")).toBe("worktree-lock");
    expect(inferQueueReasonCode("resume-teammate")).toBe("rate-limit");
    expect(inferQueueReasonCode("teammate is busy")).toBe("teammate-busy");
    expect(inferQueueReasonCode("waiting-slot")).toBe("concurrency-cap");

    const legacyTasks: TeammateTask[] = [
      makeTask({
        taskId: "leg-browser",
        teammateId: "tm-qa",
        queueReason: "Waiting for browser lock",
      }),
      makeTask({
        taskId: "leg-wt",
        teammateId: "tm-fe",
        queueReason: "link-project",
      }),
      makeTask({
        taskId: "leg-cap",
        teammateId: "tm-be",
        queueReason: "waiting-slot",
      }),
    ];

    const waits = deriveChannelWaitItems(legacyTasks, profiles, { maxParallelTasks: 3 });
    expect(waits.map((w) => w.reason)).toEqual([
      "browser-lock",
      "worktree-lock",
      "concurrency-cap",
    ]);
    expect(waits[0]?.detail).toContain("waiting for browser access");
    expect(waits[2]?.detail).toContain("0 of 3 slots in use");
  });

  it("renders ChannelWaitBanner with holder/waiter actions, aria-live polite, +N more overflow, and i18n", () => {
    const items: ChannelWaitItem[] = [
      {
        teammateId: "tm-qa",
        teammateName: "QA",
        reason: "browser-lock",
        holderTeammateId: "tm-fe",
        holderTeammateName: "Frontend",
        detail: "Waiting for Frontend: browser lock",
      },
      {
        teammateId: "tm-be",
        teammateName: "Backend",
        reason: "concurrency-cap",
        slotsInUse: 3,
        maxSlots: 4,
        detail: "Backend: 3 of 4 slots in use",
      },
      {
        teammateId: "tm-lead",
        teammateName: "Lead",
        reason: "worktree-lock",
        holderTeammateId: "tm-be",
        holderTeammateName: "Backend",
        detail: "Waiting for Backend: worktree lock",
      },
      {
        teammateId: "tm-fe",
        teammateName: "Frontend",
        reason: "rate-limit",
        detail: "Frontend is paused or at a quota limit",
      },
      {
        teammateId: "tm-qa",
        teammateName: "QA",
        reason: "teammate-busy",
        holderTeammateId: "tm-lead",
        holderTeammateName: "Lead",
        detail: "Waiting for Lead: teammate busy",
      },
    ];

    const onOpenHolder = vi.fn();
    const onNotifyHolder = vi.fn();
    const onOpenWaiter = vi.fn();

    act(() => {
      root!.render(
        createElement(ChannelWaitBanner, {
          items,
          onOpenHolder,
          onNotifyHolder,
          onOpenWaiter,
        }),
      );
    });

    const banner = container!.querySelector('[role="status"]');
    expect(banner?.getAttribute("aria-live")).toBe("polite");
    expect(container!.textContent).toContain("Waiting for Frontend: browser lock");
    expect(container!.textContent).toContain("3 of 4 slots in use");
    expect(container!.textContent).toContain("+2 more");

    const buttons = [...container!.querySelectorAll("button")];
    const openHolderBtn = buttons.find((b) => b.textContent?.trim() === "Open blocker");
    const notifyHolderBtn = buttons.find((b) => b.textContent?.trim() === "Ask to hand off");
    const openWaiterBtn = buttons.find((b) => b.textContent?.trim() === "Open waiting teammate");
    expect(openHolderBtn).toBeDefined();
    expect(notifyHolderBtn).toBeDefined();
    expect(openWaiterBtn).toBeDefined();

    act(() => {
      openHolderBtn!.click();
      notifyHolderBtn!.click();
      openWaiterBtn!.click();
    });
    expect(onOpenHolder).toHaveBeenCalledWith("tm-fe");
    expect(onNotifyHolder).toHaveBeenCalledWith(items[0]);
    expect(onOpenWaiter).toHaveBeenCalledWith("tm-qa");

    act(() => {
      saveCrewLocale("es");
    });
    expect(container!.textContent).toContain("+2 más");
    expect(container!.textContent).toContain("Abrir titular");
  });
});
