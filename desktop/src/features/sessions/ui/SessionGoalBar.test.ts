// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionGoal } from "../model/sessionGoal";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function goal(overrides: Partial<SessionGoal> = {}): SessionGoal {
  return {
    sessionId: "session-1",
    goal: "Ship the goal bar",
    startedAt: Date.now(),
    pausedAt: null,
    updatedAt: Date.now(),
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;
let invoke: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetModules();
  // `clearAllMocks` keeps queued one-shot results; a leftover goal answer
  // would leak into the next test's first read.
  vi.resetAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function button(label: string): HTMLButtonElement {
  const found = container.querySelector<HTMLButtonElement>(
    `button[aria-label="${label}"]`,
  );
  if (!found) throw new Error(`Button not rendered: ${label}`);
  return found;
}

function hasButton(label: string): boolean {
  return Boolean(
    container.querySelector(`button[aria-label="${label}"]`),
  );
}

async function mount(initial: SessionGoal | null) {
  const core = await import("@tauri-apps/api/core");
  invoke = vi.mocked(core.invoke);
  invoke.mockResolvedValueOnce(initial);
  const store = await import("../model/sessionGoalStore");
  const { SessionGoalBar } = await import("./SessionGoalBar");
  await act(async () => {
    await store.loadSessionGoal("session-1");
  });
  await act(async () => {
    root.render(createElement(SessionGoalBar, { sessionId: "session-1" }));
  });
}

async function click(label: string) {
  await act(async () => {
    button(label).click();
  });
}

function type(value: string) {
  const input = container.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Session goal"]',
  );
  if (!input) throw new Error("Goal input not rendered");
  // React tracks the last value it wrote; go through the prototype setter so
  // the input event is not swallowed as a no-op.
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("setting a goal", () => {
  it("saves an objective and shows it above the composer", async () => {
    await mount(null);
    await click("Set goal");
    type("Ship the goal bar");
    invoke.mockResolvedValueOnce(goal());
    await click("Save goal");

    expect(invoke).toHaveBeenCalledWith("session_goal_set", {
      sessionId: "session-1",
      goal: "Ship the goal bar",
    });
    expect(container.textContent).toContain("Ship the goal bar");
    expect(hasButton("Set goal")).toBe(false);
  });

  it("keeps a blank objective out of the store", async () => {
    await mount(null);
    await click("Set goal");
    type("   \n");
    expect(button("Save goal").disabled).toBe(true);
    type("Real work");
    expect(button("Save goal").disabled).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith(
      "session_goal_set",
      expect.anything(),
    );
  });

  it("keeps the editor open with the reason a save failed", async () => {
    await mount(null);
    await click("Set goal");
    type("A goal");
    invoke.mockRejectedValueOnce(new Error("Goal is too large"));
    await click("Save goal");
    expect(container.textContent).toContain("Goal is too large");
    expect(container.querySelector('textarea[aria-label="Session goal"]')).not.toBeNull();
  });
});

describe("a running goal", () => {
  it("pauses and resumes through the store", async () => {
    await mount(goal());
    const paused = goal({ pausedAt: Date.now() });
    invoke.mockResolvedValueOnce(paused);
    await click("Pause goal");
    expect(invoke).toHaveBeenCalledWith("session_goal_set_paused", {
      sessionId: "session-1",
      paused: true,
    });
    expect(hasButton("Resume goal")).toBe(true);
    expect(container.textContent).toContain("paused");

    invoke.mockResolvedValueOnce(goal());
    await click("Resume goal");
    expect(invoke).toHaveBeenCalledWith("session_goal_set_paused", {
      sessionId: "session-1",
      paused: false,
    });
    expect(hasButton("Pause goal")).toBe(true);
  });

  it("clears the goal and returns to the set affordance", async () => {
    await mount(goal());
    invoke.mockResolvedValueOnce(undefined);
    await click("Clear goal");
    expect(invoke).toHaveBeenCalledWith("session_goal_clear", {
      sessionId: "session-1",
    });
    expect(hasButton("Set goal")).toBe(true);
    expect(container.textContent).not.toContain("Ship the goal bar");
  });
});
