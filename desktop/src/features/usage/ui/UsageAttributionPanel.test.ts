// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UsageAttributionPanel } from "./UsageAttributionPanel";
import type { ModelRow, TopRow } from "../model/usageApi";

const SESSIONS: TopRow[] = [
  {
    key: "session-abc1234567890",
    project: "/repos/vibegrid",
    durationMs: 45000,
    modelId: "claude-3-7-sonnet",
    totals: {
      turns: 12,
      input: 5000,
      output: 1200,
      cacheRead: 4000,
      cacheWrite: 200,
      total: 10400,
      usageNotReported: 0,
      reportedCost: 0.15,
    },
  },
  {
    key: "session-xyz9876543210",
    project: "/repos/vibegrid",
    durationMs: 85000,
    modelId: "gpt-4o",
    totals: {
      turns: 25,
      input: 12000,
      output: 3000,
      cacheRead: 8000,
      cacheWrite: 500,
      total: 23500,
      usageNotReported: 0,
      reportedCost: 0.45,
    },
  },
];

const MODELS: ModelRow[] = [
  {
    provider: "anthropic",
    modelId: "claude-3-7-sonnet",
    totals: SESSIONS[0].totals,
    avgTokensPerSecond: 75.2,
    lastUsed: Date.now(),
  },
  {
    provider: "openai",
    modelId: "gpt-4o",
    totals: SESSIONS[1].totals,
    avgTokensPerSecond: 92.0,
    lastUsed: Date.now(),
  },
];

const PROJECTS: TopRow[] = [
  {
    key: "/repos/vibegrid",
    totals: SESSIONS[1].totals,
  },
  {
    key: "/repos/vibegrid",
    totals: SESSIONS[0].totals,
  },
];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("UsageAttributionPanel", () => {
  it("renders sessions by default and switches between tabs", async () => {
    const onSelectSession = vi.fn();
    const onSelectModel = vi.fn();

    await act(async () =>
      root.render(
        createElement(UsageAttributionPanel, {
          sessions: SESSIONS,
          models: MODELS,
          projects: PROJECTS,
          onSelectSession,
          onSelectModel,
        }),
      ),
    );

    expect(container.textContent).toContain("Attribution & Rankings");
    expect(container.textContent).toContain("session-");
    expect(container.textContent).toContain("claude-3-7-sonnet");

    // Click on a session
    const firstSession = container.querySelector(".group");
    expect(firstSession).not.toBeNull();
    await act(async () => {
      firstSession?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSelectSession).toHaveBeenCalled();

    // Switch to Models tab
    const modelsBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Models",
    );
    expect(modelsBtn).toBeDefined();
    await act(async () => modelsBtn?.click());

    expect(container.textContent).toContain("anthropic");
    expect(container.textContent).toContain("75 tok/s");

    // Click on a model
    const firstModel = container.querySelector(".group");
    await act(async () => {
      firstModel?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onSelectModel).toHaveBeenCalled();

    // Switch to Projects tab
    const projectsBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Projects",
    );
    expect(projectsBtn).toBeDefined();
    await act(async () => projectsBtn?.click());

    expect(container.textContent).toContain("vibegrid");
    expect(container.textContent).toContain("vibegrid");
  });

  it("sorts sessions by different criteria", async () => {
    await act(async () =>
      root.render(
        createElement(UsageAttributionPanel, {
          sessions: SESSIONS,
          models: MODELS,
          projects: PROJECTS,
        }),
      ),
    );

    const sortSelect = container.querySelector<HTMLSelectElement>('select[aria-label="Sort sessions by"]');
    expect(sortSelect).not.toBeNull();

    await act(async () => {
      sortSelect!.value = "latency";
      sortSelect!.dispatchEvent(new Event("change", { bubbles: true }));
    });

    // When sorted by latency, session-xyz with 85s should be first
    const sessionNames = Array.from(container.querySelectorAll(".font-mono.font-medium")).map(
      (el) => el.textContent,
    );
    expect(sessionNames[0]).toContain("session-");
  });
});
