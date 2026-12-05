// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FINISHED_VISIBLE_LIMIT,
  TIME_REFRESH_INTERVAL_MS,
  DockBackgroundTasksPane,
  backgroundTaskStatusLine,
} from "./DockBackgroundTasksPane";
import type { BackgroundTaskInfo } from "../../features/sessions/model/backgroundTasks";
import type { Session } from "../../features/sessions/model/session";
import { stopBackgroundTask } from "../../integrations/harness/providers/claude/claude";

vi.mock("../../integrations/harness/providers/claude/claude", () => ({
  stopBackgroundTask: vi.fn().mockResolvedValue(undefined),
}));

const stopMock = vi.mocked(stopBackgroundTask);

let container: HTMLDivElement;
let root: Root;

const NOW = 1_800_000_000_000;

function task(
  id: string,
  overrides: Partial<BackgroundTaskInfo> = {},
): BackgroundTaskInfo {
  return {
    id,
    description: `Task ${id}`,
    startedAt: NOW - 20_000,
    status: "running",
    ...overrides,
  };
}

function sessionWith(tasks: BackgroundTaskInfo[] | string[]): Session {
  return {
    id: "session-1",
    backgroundTaskInfos: tasks,
  } as unknown as Session;
}

function render(
  session: Session | undefined,
  visible = true,
  onClosePane?: () => void,
) {
  act(() => {
    root.render(
      createElement(DockBackgroundTasksPane, { session, visible, onClosePane }),
    );
  });
}

function rows(): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>("[data-background-task-row]"),
  );
}

function rowTitles(): string[] {
  return rows().map(
    (row) => row.querySelector(".truncate.text-ui-sm")?.textContent ?? "",
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  stopMock.mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("DockBackgroundTasksPane", () => {
  it("shows an empty state without tasks", () => {
    render(sessionWith([]));
    expect(container.textContent).toContain(
      "No background tasks in this session yet",
    );
    expect(rows()).toHaveLength(0);
  });

  it("lists running tasks newest-first with Stop on running rows only", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    render(
      sessionWith([
        task("old", { startedAt: NOW - 60_000 }),
        task("new", { startedAt: NOW - 5_000 }),
        task("done", {
          status: "finished",
          startedAt: NOW - 120_000,
          completedAt: NOW - 100_000,
        }),
      ]),
    );
    expect(rowTitles()).toEqual(["Task new", "Task old", "Task done"]);
    const stopButtons = container.querySelectorAll<HTMLButtonElement>(
      '[aria-label^="Stop background task"]',
    );
    expect(stopButtons).toHaveLength(2);
    act(() => {
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Stop background task: Task new"]',
        )!
        .click();
    });
    expect(stopMock).toHaveBeenCalledWith("session-1", "new");
  });

  it("says why a refused stop did not land, and forgets it next session", async () => {
    stopMock.mockRejectedValueOnce(new Error("Session not found on this machine"));
    render(sessionWith([task("dev")]));
    await act(async () => {
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Stop background task: Task dev"]',
        )!
        .click();
      await Promise.resolve();
    });
    const notice = container.querySelector(
      "[data-background-task-stop-error]",
    );
    expect(notice?.textContent).toContain("Session not found on this machine");

    // The refusal described that session; another one must not inherit it.
    render({
      id: "session-2",
      backgroundTaskInfos: [task("other")],
    } as unknown as Session);
    expect(
      container.querySelector("[data-background-task-stop-error]"),
    ).toBeNull();
  });

  it("shows what a failed task last said, and nothing it did not say", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    render(
      sessionWith([
        task("bad", {
          status: "failed",
          startedAt: NOW - 30_000,
          completedAt: NOW - 1_000,
          outputTail: "error: 2 of 12 tests failed",
        }),
        task("quiet", {
          status: "finished",
          startedAt: NOW - 20_000,
          completedAt: NOW - 2_000,
        }),
      ]),
    );
    const tails = container.querySelectorAll<HTMLElement>(
      "[data-background-task-tail]",
    );
    expect(tails).toHaveLength(1);
    expect(tails[0]!.textContent).toBe("error: 2 of 12 tests failed");
    expect(tails[0]!.className).toContain("text-state-danger");
  });

  it("caps settled rows at ten behind Show more", () => {
    const settled = Array.from({ length: 13 }, (_, index) =>
      task(`done-${index}`, {
        status: "finished",
        startedAt: NOW - 100_000 - index * 1_000,
        completedAt: NOW - 90_000 - index * 1_000,
      }),
    );
    render(sessionWith(settled));
    expect(rows()).toHaveLength(FINISHED_VISIBLE_LIMIT);
    const toggle = container.querySelector<HTMLButtonElement>(
      '[aria-expanded]',
    )!;
    expect(toggle.textContent).toContain("Show 3 more");
    act(() => toggle.click());
    expect(rows()).toHaveLength(13);
    expect(toggle.textContent).toContain("Show less");
    act(() => toggle.click());
    expect(rows()).toHaveLength(FINISHED_VISIBLE_LIMIT);
  });

  it("reads settled outcomes describe-style, failed in red", () => {
    render(
      sessionWith([
        task("ok", {
          status: "finished",
          startedAt: NOW - 20_000,
          completedAt: NOW,
        }),
        task("bad", {
          status: "failed",
          exitCode: 1,
          startedAt: NOW - 30_000,
          completedAt: NOW - 10_000,
        }),
        task("halt", {
          status: "stopped",
          startedAt: NOW - 40_000,
          completedAt: NOW - 20_000,
        }),
      ]),
    );
    const text = container.textContent ?? "";
    expect(text).toContain("finished · 20s");
    expect(text).toContain("failed · exit 1 · 20s");
    expect(text).toContain("stopped · 20s");
    const failed = container.querySelector(
      '[data-background-task-row="failed"] .text-state-danger',
    );
    expect(failed).not.toBeNull();
    expect(failed!.textContent).toContain("failed · exit 1");
    // Settled rows never offer Stop.
    expect(
      container.querySelectorAll('[aria-label^="Stop background task"]'),
    ).toHaveLength(0);
  });

  it("shows the title, relative start and literal command on two lines", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    render(
      sessionWith([
        task("dev", {
          description: "Run the dev server",
          command: "\n  npm run dev\n",
          startedAt: NOW - 5 * 60_000,
        }),
      ]),
    );
    const row = rows()[0];
    expect(row.textContent).toContain("Run the dev server");
    expect(row.textContent).toContain("5m");
    expect(row.textContent).toContain("running · 5m 00s");
    expect(row.textContent).toContain("· npm run dev");
    // The command is not duplicated when it is already the title.
    render(sessionWith([task("cmd", { description: "", command: "npm run dev" })]));
    expect(rows()[0].textContent?.match(/npm run dev/g)).toHaveLength(1);
  });

  it("refreshes time labels on one shared minute clock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const intervalSpy = vi.spyOn(window, "setInterval");
    render(
      sessionWith([
        task("a"),
        task("b"),
        task("c", { status: "finished", completedAt: NOW }),
      ]),
    );
    expect(intervalSpy).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain("running · 20s");
    // A data refresh must not stack another interval.
    render(sessionWith([task("a"), task("b"), task("d")]));
    expect(intervalSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TIME_REFRESH_INTERVAL_MS);
    });
    expect(container.textContent).toContain("running · 1m 20s");
    intervalSpy.mockRestore();
  });

  it("keeps the last snapshot and pauses the clock while hidden", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const intervalSpy = vi.spyOn(window, "setInterval");
    const session = sessionWith([task("a")]);
    render(session, false);
    expect(container.textContent).toContain("Task a");
    expect(intervalSpy).not.toHaveBeenCalled();
    render(session, true);
    expect(intervalSpy).toHaveBeenCalledTimes(1);
    intervalSpy.mockRestore();
  });

  it("normalizes legacy description strings into running rows", () => {
    render(sessionWith(["npm run dev", "watch tests"]));
    expect(rows()).toHaveLength(2);
    expect(rows()[0].dataset.backgroundTaskRow).toBe("running");
    expect(container.textContent).toContain("npm run dev");
    expect(container.textContent).toContain("watch tests");
  });

  it("closes the pane from its header", () => {
    const onClosePane = vi.fn();
    render(sessionWith([]), true, onClosePane);
    act(() => {
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="Close Background tasks pane"]',
        )!
        .click();
    });
    expect(onClosePane).toHaveBeenCalledTimes(1);
  });
});

describe("backgroundTaskStatusLine", () => {
  it("mirrors the describe spellings and appends elapsed where missing", () => {
    expect(
      backgroundTaskStatusLine(
        task("r", { startedAt: NOW - 4_000 }),
        NOW,
      ),
    ).toBe("running · 4s");
    expect(
      backgroundTaskStatusLine(
        task("f", {
          status: "finished",
          startedAt: NOW - 72_000,
          completedAt: NOW,
        }),
        NOW,
      ),
    ).toBe("finished · 1m 12s");
    expect(
      backgroundTaskStatusLine(
        task("x", { status: "failed", exitCode: 2, completedAt: NOW }),
        NOW,
      ),
    ).toBe("failed · exit 2 · 20s");
    expect(
      backgroundTaskStatusLine(task("s", { status: "stopped" }), NOW),
    ).toBe("stopped");
    expect(
      backgroundTaskStatusLine(
        task("legacy", { startedAt: 0 }),
        NOW,
      ),
    ).toBe("running");
  });
});