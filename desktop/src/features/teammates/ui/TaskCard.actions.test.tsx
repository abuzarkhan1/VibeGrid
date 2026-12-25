// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { TaskCard } from "./TaskCard";
import type { TeammateTask } from "../model/types";

describe("TaskCard retry, diff, and worktree cleanup actions", () => {
  it("renders a Retry button and Diff button on failed tasks and invokes onRetry", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const onRetry = vi.fn();
    const task: TeammateTask = {
      taskId: "t-fail",
      teammateId: "m1",
      targetProjectCwd: "/repo",
      branch: "mc/crew-tfail",
      title: "Fix tests",
      state: "failed",
      resultSummary: "exit code 1",
      stoppedByUser: false,
      revision: 1,
      createdAt: 1000,
      updatedAt: 2000,
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(TaskCard, {
          task,
          teammateName: "QA",
          teammateShape: "hexagon",
          teammateColor: "#e5484d",
          onOpen: () => {},
          onRetry,
        }),
      );
    });
    const retryBtn = host.querySelector<HTMLButtonElement>('button[aria-label="Retry task"]');
    const diffBtn = host.querySelector<HTMLButtonElement>('button[aria-label="View task diff"]');
    expect(retryBtn).not.toBeNull();
    expect(diffBtn).not.toBeNull();
    act(() => retryBtn!.click());
    expect(onRetry).toHaveBeenCalledWith(task, undefined);
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("shows Clean worktree action on locally applied tasks with an active worktree", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const task: TeammateTask = {
      taskId: "t-done",
      teammateId: "m1",
      targetProjectCwd: "/repo",
      branch: "mc/crew-tdone",
      worktreeCwd: "/repo/.worktrees/tdone",
      title: "Ship feature",
      state: "completed",
      stoppedByUser: false,
      revision: 1,
      createdAt: 1000,
      updatedAt: 2000,
      progress: { appliedLocalAt: 1900 },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        createElement(TaskCard, {
          task,
          teammateName: "Frontend",
          teammateShape: "clover",
          teammateColor: "#2fb36b",
          onOpen: () => {},
        }),
      );
    });
    expect(
      host.querySelector<HTMLButtonElement>('button[aria-label="Clean task worktree"]'),
    ).not.toBeNull();
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
});
