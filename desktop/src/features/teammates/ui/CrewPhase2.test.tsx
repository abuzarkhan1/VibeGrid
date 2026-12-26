// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  archiveTeammateSideThread,
  createTeammateSideThread,
  listTeammateSideThreads,
  renameTeammateSideThread,
} from "../model/teammateThreads";
import {
  deriveChannelWaitItems,
  listCrewChannels,
  saveCrewChannel,
} from "../model/crewChannels";
import { partitionRailEntries } from "../model/sidebarSections";
import {
  buildCrewDeepLink,
  buildDuplicateTeammateDraft,
  scheduleSoftDeleteTeammate,
} from "../model/teammatesLifecycle";
import {
  backupModelKey,
  selectFallbackModel,
} from "../model/backupModels";
import {
  isQuietWatchReply,
  resolveBusySubmission,
} from "../model/busyMessageMode";
import {
  matchCrewShortcut,
} from "../model/crewShortcuts";
import { translateCrew } from "../model/crewI18n";
import { TeammateThreadTabs } from "./TeammateThreadTabs";
import { ChannelWaitBanner } from "./ChannelWaitBanner";
import type { TeammateProfile, TeammateTask } from "../model/types";
import type { TeammateListEntry } from "../model/unread.logic";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  isTauri: () => false,
}));

function makeProfile(id: string, name: string, overrides: Partial<TeammateProfile> = {}): TeammateProfile {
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
    sessionId: `s-${id}`,
    status: "idle",
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    instructions: "Be thorough.",
    memory: "",
    rules: [],
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Phase 2 (P1) Multi-Channel, Side Threads, Sidebar, Failover & i18n", () => {
  it("creates, renames, archives, and renders multi-thread sliding tabs", async () => {
    const t1 = await createTeammateSideThread("tm-qa", "Checkout");
    await renameTeammateSideThread("tm-qa", t1.threadId, "Checkout Audit");
    const list = await listTeammateSideThreads("tm-qa");
    expect(list[0]?.title).toBe("Checkout Audit");

    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        createElement(TeammateThreadTabs, {
          threads: list,
          activeThreadId: null,
          onSelectMain: vi.fn(),
          onSelectThread: onSelect,
          onCreateThread: vi.fn(),
          onRenameThread: vi.fn(),
          onArchiveThread: vi.fn(),
          onRestoreThread: vi.fn(),
        }),
      );
    });
    expect(container.textContent).toContain("Main");
    expect(container.textContent).toContain("Checkout Audit");

    await archiveTeammateSideThread("tm-qa", t1.threadId, true);
    const archived = await listTeammateSideThreads("tm-qa");
    expect(archived[0]?.archivedAt).toBeTruthy();
  });

  it("persists custom Crew channels and derives resource wait items", async () => {
    const saved = await saveCrewChannel({
      name: "#release",
      memberIds: ["tm-qa"],
      memoryMd: "Tag beta first",
    });
    expect(saved.name).toBe("release");
    const channels = await listCrewChannels();
    expect(channels.some((c) => c.name === "release")).toBe(true);

    const task: TeammateTask = {
      taskId: "t1",
      teammateId: "tm-qa",
      targetProjectCwd: "/repo",
      title: "Visual QA",
      state: "queued",
      queueReason: "Waiting for browser lock",
      stoppedByUser: false,
      revision: 1,
      createdAt: 1,
      updatedAt: 2,
    };
    const waits = deriveChannelWaitItems([task], [makeProfile("tm-qa", "QA")]);
    expect(waits[0]?.reason).toBe("browser-lock");

    await act(async () => {
      root.render(createElement(ChannelWaitBanner, { items: waits }));
    });
    expect(container.textContent).toContain("waiting for browser access");
  });

  it("partitions rail entries with Needs You hoist, filters, sort, and hidden ids", () => {
    const e1: TeammateListEntry = {
      profile: makeProfile("tm-b", "Beta"),
      status: "idle",
      unread: false,
      unreadCount: 0,
      preview: "done",
      activityAt: 100,
      lastReplyAt: 100,
      waitingLine: null,
      needsYou: false,
    };
    const e2: TeammateListEntry = {
      profile: makeProfile("tm-a", "Alpha"),
      status: "waiting",
      unread: true,
      unreadCount: 1,
      preview: "needs ok",
      activityAt: 200,
      lastReplyAt: 200,
      waitingLine: "Needs approval",
      needsYou: true,
    };
    const res = partitionRailEntries([e1, e2], {
      filter: "all",
      sort: "name",
      sections: [],
      hiddenIds: new Set(["tm-b"]),
    });
    expect(res.waiting.map((e) => e.profile.id)).toEqual(["tm-a"]);
    expect(res.hidden.map((e) => e.profile.id)).toEqual(["tm-b"]);
  });

  it("duplicates profiles, builds deep links, and cancels soft-delete on Undo", () => {
    vi.useFakeTimers();
    const p = makeProfile("tm-qa", "QA");
    expect(buildDuplicateTeammateDraft(p).name).toBe("QA Copy");
    expect(buildCrewDeepLink("tm-qa", "m-9")).toBe("vibegrid://crew/tm-qa?message=m-9");

    const commit = vi.fn();
    const handle = scheduleSoftDeleteTeammate(commit, 5000);
    vi.advanceTimersByTime(2000);
    handle.cancel();
    vi.advanceTimersByTime(5000);
    expect(commit).not.toHaveBeenCalled();
  });

  it("selects backup fallback models on 429 rate limits and handles busy modes & quiet watches", () => {
    const chain = [
      { harness: "claude" as const, model: "claude-sonnet" },
      { harness: "codex" as const, model: "gpt-5" },
    ];
    const first = selectFallbackModel(chain, new Set(), "HTTP 429 rate limit exceeded");
    expect(first?.model).toBe("claude-sonnet");
    const second = selectFallbackModel(
      chain,
      new Set([backupModelKey(chain[0]!)]),
      "429 Too Many Requests",
    );
    expect(second?.model).toBe("gpt-5");
    expect(selectFallbackModel(chain, new Set(), "user cancelled")).toBeNull();

    expect(resolveBusySubmission("steer", true)).toBe("steer-running");
    expect(resolveBusySubmission("queue", true)).toBe("enqueue");
    expect(isQuietWatchReply("[[no-update]]")).toBe(true);
    expect(isQuietWatchReply("Found regression [[no-update]]")).toBe(false);
  });

  it("matches Crew shortcuts and translates i18n catalog with fallback", () => {
    const ev = new KeyboardEvent("keydown", { key: "h", metaKey: true, shiftKey: true });
    expect(matchCrewShortcut(ev)).toBe("crew.openHq");
    expect(translateCrew("crew.hq.title", undefined, "es")).toBe("Centro de Control");
    expect(translateCrew("crew.rail.hidden", { count: 3 }, "en")).toBe("Hidden (3)");
  });
});
