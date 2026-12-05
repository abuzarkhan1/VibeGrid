// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HubSummary } from "../model/hubSummary";
import { HubView } from "./HubView";

function summary(overrides: Partial<HubSummary> = {}): HubSummary {
  return {
    id: "delivery",
    name: "Delivery",
    projects: [
      { path: "/work/a", name: "atlas", sessionCount: 1 },
      { path: "/work/b", name: "docs", sessionCount: 1 },
    ],
    sessions: [
      {
        id: "s1",
        cwd: "/work/a",
        projectPath: "/work/a",
        title: "Fix auth",
        harness: "claude",
        status: "waiting",
        updatedAt: 2_000,
      },
      {
        id: "s2",
        cwd: "/work/b",
        projectPath: "/work/b",
        title: "Review plan",
        harness: "codex",
        status: "idle",
        updatedAt: 1_000,
      },
    ],
    activeSessionCount: 1,
    goals: [
      {
        sessionId: "s1",
        title: "Fix auth",
        goal: "Ship coordinator",
        state: "active",
        updatedAt: 3_000,
      },
    ],
    goalCounts: { active: 1, paused: 0, achieved: 0, blocked: 0 },
    liveAgents: [
      {
        id: "s1",
        cwd: "/work/a",
        title: "Fix auth",
        harness: "claude",
        activity: "Running tests",
        startedAt: 1_000,
        needsApproval: true,
        done: false,
      },
    ],
    orchestration: [
      {
        leadId: "s1",
        status: "active",
        live: true,
        tasks: [
          {
            sessionId: "w1",
            title: "Worker one",
            harness: "codex",
            model: "gpt-5",
            status: "running",
          },
        ],
      },
    ],
    orchestrationWorkerCount: 1,
    agentCount: 2,
    worktrees: {
      available: true,
      total: 4,
      healthy: 1,
      dirty: 1,
      missing: 1,
      prunable: 1,
      locked: 1,
      unpushed: 1,
    },
    attention: [
      {
        sessionId: "s1",
        kind: "approval",
        title: "Fix auth",
        detail: "Approve Run tests",
        key: "approval:s1:a1:7",
        updatedAt: 2_500,
      },
    ],
    lastActivityAt: 3_000,
    lastActivityLabel: "2m",
    ...overrides,
  };
}

function emptySummary(id: string, name: string): HubSummary {
  return summary({
    id,
    name,
    projects: [],
    sessions: [],
    activeSessionCount: 0,
    goals: [],
    goalCounts: { active: 0, paused: 0, achieved: 0, blocked: 0 },
    liveAgents: [],
    orchestration: [],
    orchestrationWorkerCount: 0,
    agentCount: 0,
    worktrees: {
      available: false,
      total: 0,
      healthy: 0,
      dirty: 0,
      missing: 0,
      prunable: 0,
      locked: 0,
      unpushed: 0,
    },
    attention: [],
    lastActivityAt: null,
    lastActivityLabel: "",
  });
}

let container: HTMLDivElement;
let root: Root;

function render(props: Partial<Parameters<typeof HubView>[0]> = {}) {
  return act(async () =>
    root.render(
      createElement(HubView, {
        summaries: [summary()],
        onOpenProject: vi.fn(),
        onOpenSession: vi.fn(),
        ...props,
      }),
    ),
  );
}

function metric(hubId: string, name: string): HTMLElement | null {
  return container.querySelector<HTMLElement>(
    `[data-hub-id="${hubId}"] [data-hub-metric="${name}"]`,
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("HubView", () => {
  it("shows an empty state when there are no Hubs", async () => {
    await render({ summaries: [] });

    expect(
      container.querySelector('[role="region"][aria-label="Cockpit"]'),
    ).not.toBeNull();
    expect(container.querySelector("[data-hub-empty]")?.textContent).toBe(
      "No groups",
    );
    expect(container.querySelectorAll("[data-hub-id]")).toHaveLength(0);
  });

  it("renders ordered Hub summaries and their aggregate instruments", async () => {
    await render({
      summaries: [summary(), emptySummary("empty", "Empty")],
    });

    expect(
      Array.from(container.querySelectorAll<HTMLElement>("[data-hub-id]")).map(
        (node) => node.dataset.hubId,
      ),
    ).toEqual(["delivery", "empty"]);
    expect(metric("delivery", "projects")?.textContent).toBe("2");
    expect(metric("delivery", "active")?.textContent).toBe("1");
    expect(metric("delivery", "agents")?.textContent).toBe("2");
    expect(metric("delivery", "workers")?.textContent).toBe("1");
    expect(metric("delivery", "attention")?.textContent).toBe("1");
    expect(metric("delivery", "activity")?.textContent).toBe("2m");
    expect(
      container.querySelector('[data-hub-id="delivery"] [data-hub-goal-counts]')
        ?.textContent,
    ).toBe("1 active · 0 paused · 0 achieved · 0 blocked");

    const hub = container.querySelector('[data-hub-id="delivery"]')!;
    expect(
      Array.from(hub.querySelectorAll<HTMLElement>("[data-hub-project]")).map(
        (node) => node.dataset.hubProject,
      ),
    ).toEqual(["/work/a", "/work/b"]);
    expect(
      Array.from(hub.querySelectorAll<HTMLElement>("[data-hub-session]")).map(
        (node) => node.dataset.hubSession,
      ),
    ).toEqual(["s1", "s2"]);
    expect(hub.textContent).toContain("Ship coordinator");
    expect(hub.querySelector("[data-hub-live-agent]")?.textContent).toContain(
      "Running tests",
    );
    expect(hub.querySelector("[data-hub-worker]")?.textContent).toContain(
      "Worker one",
    );
    expect(hub.querySelector("[data-hub-attention]")?.textContent).toContain(
      "Approve Run tests",
    );
    const worktrees =
      hub.querySelector("[data-hub-worktrees]")?.textContent ?? "";
    expect(worktrees).toContain("4 total");
    expect(worktrees).toContain("1 healthy");
    expect(worktrees).toContain("1 dirty");
    expect(worktrees).toContain("1 missing");
    expect(worktrees).toContain("1 prunable");
    expect(worktrees).toContain("1 locked");
    expect(worktrees).toContain("1 unpushed");
  });

  it("opens projects and sessions through native keyboard-focusable controls", async () => {
    const onOpenProject = vi.fn();
    const onOpenSession = vi.fn();
    await render({ onOpenProject, onOpenSession });

    const open = async (selector: string) => {
      const node = container.querySelector<HTMLButtonElement>(selector)!;
      await act(async () => node.click());
    };
    await open('[data-hub-project="/work/a"]');
    await open('[data-hub-session="s2"]');
    await open('[data-hub-goal="s1"]');
    await open('[data-hub-attention="s1"]');
    await open('[data-hub-live-agent="s1"]');
    await open('[data-hub-worker="w1"]');

    expect(onOpenProject.mock.calls).toEqual([["/work/a"]]);
    expect(onOpenSession.mock.calls).toEqual([
      ["s2"],
      ["s1"],
      ["s1"],
      ["s1"],
      ["w1"],
    ]);

    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>("button"),
    );
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) {
      expect(button.tagName).toBe("BUTTON");
      expect(button.type).toBe("button");
      expect(button.tabIndex).toBe(0);
      expect(button.disabled).toBe(false);
      expect(button.className).toContain("h-6");
      expect(button.className).toContain("focus-visible:outline-ring");
    }
    const project = container.querySelector<HTMLButtonElement>(
      '[data-hub-project="/work/b"]',
    )!;
    project.focus();
    expect(document.activeElement).toBe(project);
  });

  it("shows each orchestration worker once across repeated run snapshots", async () => {
    const worker = (
      sessionId: string,
      title: string,
      status: "running" | "completed" = "running",
    ) => ({
      sessionId,
      title,
      harness: "codex" as const,
      model: "gpt-5",
      status,
    });
    await render({
      summaries: [
        summary({
          orchestration: [
            {
              leadId: "s1",
              status: "active",
              live: true,
              tasks: [
                worker("w1", "Worker one"),
                worker("w1", "Worker one"),
                worker("w2", "Worker two"),
              ],
            },
            {
              leadId: "s2",
              status: "paused",
              live: false,
              tasks: [
                worker("w1", "Worker one"),
                worker("w3", "Worker three", "completed"),
              ],
            },
          ],
          orchestrationWorkerCount: 3,
          agentCount: 4,
        }),
      ],
    });

    expect(
      Array.from(
        container.querySelectorAll<HTMLElement>("[data-hub-worker]"),
      ).map((node) => node.dataset.hubWorker),
    ).toEqual(["w1", "w2", "w3"]);
    expect(
      container.querySelectorAll("[data-hub-orchestration-run]"),
    ).toHaveLength(2);
    expect(
      container.querySelector(
        '[data-hub-orchestration-run="s2"] [data-hub-run-status]',
      )?.textContent,
    ).toBe("paused");
    expect(metric("delivery", "workers")?.textContent).toBe("3");
    expect(metric("delivery", "agents")?.textContent).toBe("4");
  });

  it("handles empty local snapshots without paragraphs, gradients, or oversized controls", async () => {
    await render({ summaries: [emptySummary("empty", "Empty")] });

    const hub = container.querySelector('[data-hub-id="empty"]')!;
    expect(hub.querySelector("[data-hub-projects-empty]")?.textContent).toBe(
      "No projects",
    );
    expect(hub.querySelector("[data-hub-sessions-empty]")?.textContent).toBe(
      "No sessions",
    );
    expect(hub.querySelector("[data-hub-worktrees]")?.textContent).toContain(
      "Unavailable",
    );
    expect(metric("empty", "activity")?.textContent).toBe("No activity");
    expect(container.querySelectorAll("p")).toHaveLength(0);
    expect(container.innerHTML).not.toContain("gradient");
    expect(container.querySelectorAll("button")).toHaveLength(0);
  });
});
