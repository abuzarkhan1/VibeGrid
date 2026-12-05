// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskListItem } from "../model/session";
import { TaskStrip } from "./TaskStrip";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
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

const done: TaskListItem = { text: "Read the file", status: "completed" };
const running: TaskListItem = { text: "Edit the file", status: "in_progress" };
const pending: TaskListItem = { text: "Test the file", status: "pending" };

type Props = {
  listKey?: string;
  items: TaskListItem[];
  explanation?: string;
  source?: "tool" | "markdown" | "activity";
  onSaveAsTask?: (item: TaskListItem) => void | Promise<void>;
  saveBlockedReason?: string;
};

function mount(props: Props) {
  act(() =>
    root.render(createElement(TaskStrip, { listKey: "list-1", ...props })),
  );
}

function pill(): HTMLButtonElement {
  const found = container.querySelector<HTMLButtonElement>(
    "button[aria-expanded]",
  );
  if (!found) throw new Error("Step pill not rendered");
  return found;
}

function dialog(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[role="dialog"]');
}

function click(element: Element) {
  act(() => (element as HTMLElement).click());
}

function openPanel(): HTMLElement {
  click(pill());
  const panel = dialog();
  if (!panel) throw new Error("Task panel did not open");
  return panel;
}

function saveButton(panel: HTMLElement): HTMLButtonElement | undefined {
  return Array.from(panel.querySelectorAll("button")).find((button) =>
    ["Save as task", "Saving…"].includes(button.textContent?.trim() ?? ""),
  );
}

function deferred(): {
  promise: Promise<void>;
  reject: (error: Error) => void;
} {
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<void>((_resolve, rejectPromise) => {
    reject = rejectPromise;
  });
  return { promise, reject };
}

describe("TaskStrip", () => {
  it("renders null when the list is empty", () => {
    mount({ items: [] });
    expect(container.innerHTML).toBe("");
  });

  it("starts collapsed with clear progress copy and the current task", () => {
    mount({ items: [done, running], explanation: "Working through it" });
    expect(pill().getAttribute("aria-expanded")).toBe("false");
    expect(container.textContent).toContain("1 of 2 complete");
    expect(container.textContent).toContain("Edit the file");
    expect(container.textContent).not.toContain("Working through it");
    expect(dialog()).toBeNull();
  });

  it("stays collapsed while work is in progress", () => {
    vi.useFakeTimers();
    mount({ items: [running] });
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(pill().getAttribute("aria-expanded")).toBe("false");
    expect(dialog()).toBeNull();
  });

  it("opens the checklist on click and closes it on the next click", () => {
    mount({
      items: [done, running, pending],
      explanation: "Working through it",
    });
    const panel = openPanel();
    expect(panel.getAttribute("aria-label")).toBe("Task steps");
    expect(panel.textContent).toContain("Working through it");
    expect(panel.querySelectorAll("ol li")).toHaveLength(3);
    expect(panel.textContent).toContain("Read the file");
    expect(panel.textContent).toContain("Edit the file");
    expect(panel.textContent).toContain("Test the file");
    click(pill());
    expect(pill().getAttribute("aria-expanded")).toBe("false");
    expect(dialog()).toBeNull();
  });

  it("spins the pill arc while an item is in progress", () => {
    mount({ items: [done, running] });
    const arc = pill().querySelector("svg");
    expect(arc?.getAttribute("class")).toContain("motion-safe:animate-spin");
  });

  it("guards the chevron transition with reduced motion", () => {
    mount({ items: [done, running] });
    expect(pill().querySelectorAll("svg")[1]?.getAttribute("class")).toContain(
      "motion-safe:transition-transform",
    );
  });

  it("shows a steady completed mark once every step is done", () => {
    mount({ items: [done, { ...pending, status: "completed" }] });
    expect(container.textContent).toContain("2 completed");
    const arc = pill().querySelector("svg");
    expect(arc?.getAttribute("class") ?? "").not.toContain("animate-spin");
  });

  it("reads a fully cancelled list as cancelled, not complete", () => {
    mount({
      items: [
        { text: "Skipped one", status: "cancelled" },
        { text: "Skipped two", status: "cancelled" },
      ],
    });
    expect(container.textContent).toContain("2 cancelled");
    expect(container.textContent).not.toContain("completed");
    const panel = openPanel();
    expect(panel.querySelector('[aria-label="Cancelled"]')).not.toBeNull();
    expect(panel.querySelector('[aria-label="Completed"]')).toBeNull();
  });

  it("discloses skipped tasks when all actionable work is complete", () => {
    mount({
      items: [
        { text: "Finished", status: "completed" },
        { text: "Not needed", status: "cancelled" },
      ],
    });
    expect(container.textContent).toContain("1 completed · 1 skipped");
    expect(container.textContent).toContain("Completed with 1 skipped");
    expect(container.textContent).not.toContain("All tasks completed");
  });

  it("keeps one polite live region with progress and current-task context", () => {
    mount({ items: [done, running] });
    const live = container.querySelectorAll("[aria-live]");
    expect(live).toHaveLength(1);
    expect(live[0].getAttribute("aria-live")).toBe("polite");
    expect(live[0].getAttribute("aria-atomic")).toBe("true");
    expect(live[0].textContent).toBe(
      "1 of 2 complete. In progress: Edit the file",
    );
    expect(live[0].closest('[role="dialog"]')).toBeNull();
  });

  it("focuses the visible current row instead of the footer save action", () => {
    mount({ items: [done, running], onSaveAsTask: vi.fn() });
    const panel = openPanel();
    const current = panel.querySelector<HTMLElement>('[aria-current="step"]');
    expect(current?.textContent).toContain("Edit the file");
    expect(document.activeElement).toBe(current);
    expect(document.activeElement).not.toBe(saveButton(panel));
  });

  it("keeps forward and reverse Tab focus inside the panel", () => {
    mount({ items: [done, running], onSaveAsTask: vi.fn() });
    const panel = openPanel();
    const current = panel.querySelector<HTMLElement>('[aria-current="step"]')!;
    act(() => {
      current.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(panel.contains(document.activeElement)).toBe(true);
    const first = document.activeElement;
    act(() => {
      first!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(panel.contains(document.activeElement)).toBe(true);
  });

  it("recovers focus when the focused save action disappears", () => {
    mount({ items: [done, running], onSaveAsTask: vi.fn() });
    const panel = openPanel();
    act(() => saveButton(panel)!.focus());
    mount({ items: [done, { ...running, status: "completed" }] });
    expect(dialog()).not.toBeNull();
    expect(dialog()!.contains(document.activeElement)).toBe(true);
  });

  it("closes on Escape and returns focus to the pill", () => {
    mount({ items: [running] });
    openPanel();
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(pill());
  });

  it("closes when a pointer lands outside the panel", () => {
    mount({ items: [running] });
    openPanel();
    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(dialog()).toBeNull();
  });

  it("keeps the panel open while the list updates", () => {
    vi.useFakeTimers();
    mount({ items: [running] });
    openPanel();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    mount({ items: [done] });
    const panel = dialog();
    expect(panel).not.toBeNull();
    expect(container.textContent).toContain("1 completed");
  });

  it("saves the item in progress as a task", async () => {
    const onSaveAsTask = vi.fn();
    mount({ items: [done, running], onSaveAsTask });
    const panel = openPanel();
    await act(async () => {
      saveButton(panel)!.click();
    });
    expect(onSaveAsTask).toHaveBeenCalledWith(running);
  });

  it("shows Saving… while the save is in flight", async () => {
    let resolveSave: () => void = () => {};
    const onSaveAsTask = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        }),
    );
    mount({ items: [done, running], onSaveAsTask });
    const panel = openPanel();
    await act(async () => {
      saveButton(panel)!.click();
    });
    expect(saveButton(dialog()!)?.textContent).toBe("Saving…");
    await act(async () => {
      resolveSave();
    });
    expect(saveButton(dialog()!)?.textContent).toBe("Save as task");
  });

  it("shows a failed save as an accessible alert and keeps it retryable", async () => {
    const onSaveAsTask = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(
        new Error("That chat is already working on another task."),
      )
      .mockResolvedValueOnce(undefined);
    mount({ items: [running], onSaveAsTask });
    const panel = openPanel();
    await act(async () => {
      saveButton(panel)!.click();
    });
    const afterFailure = saveButton(dialog()!)!;
    const alert = dialog()!.querySelector<HTMLElement>('[role="alert"]');
    expect(afterFailure.disabled).toBe(false);
    expect(alert?.textContent).toBe("This chat already has an open task");
    expect(afterFailure.getAttribute("aria-describedby")).toBe(alert?.id);
    await act(async () => {
      afterFailure.click();
    });
    expect(onSaveAsTask).toHaveBeenCalledTimes(2);
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
  });

  it("does not attach a stale save failure to a newer current task", async () => {
    const save = deferred();
    const onSaveAsTask = vi.fn(() => save.promise);
    mount({ items: [done, running], onSaveAsTask });
    openPanel();
    await act(async () => {
      saveButton(dialog()!)!.click();
    });
    mount({
      items: [
        done,
        { ...running, status: "completed" },
        { ...pending, status: "in_progress" },
      ],
    });
    await act(async () => {
      save.reject(new Error("backend exploded"));
    });
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
  });

  it("scopes stale saves by position when id-less tasks share a label", async () => {
    const save = deferred();
    const onSaveAsTask = vi.fn(() => save.promise);
    mount({ items: [pending, pending], onSaveAsTask });
    openPanel();
    await act(async () => {
      saveButton(dialog()!)!.click();
    });
    mount({
      items: [{ ...pending, status: "completed" }, pending],
      onSaveAsTask,
    });
    await act(async () => {
      save.reject(new Error("backend exploded"));
    });
    expect(dialog()!.querySelector('[role="alert"]')).toBeNull();
  });

  it("reports an unknown save failure without blaming the chat", async () => {
    const onSaveAsTask = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("backend exploded"));
    mount({ items: [running], onSaveAsTask });
    const panel = openPanel();
    await act(async () => {
      saveButton(panel)!.click();
    });
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(
      "Couldn't save the task",
    );
  });

  it("exposes the blocked save reason as visible described text", () => {
    mount({
      items: [running],
      onSaveAsTask: vi.fn(),
      saveBlockedReason: "This chat already has an open task",
    });
    const panel = openPanel();
    const button = saveButton(panel)!;
    const reason = Array.from(panel.querySelectorAll<HTMLElement>("p")).find(
      (node) => node.textContent === "This chat already has an open task",
    );
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-describedby")).toBe(reason?.id);
    expect(button.parentElement?.getAttribute("title")).toBeNull();
  });

  it("hides the task action and offers dismissal when every item is settled", () => {
    mount({ items: [done], onSaveAsTask: vi.fn() });
    const panel = openPanel();
    expect(saveButton(panel)).toBeUndefined();
    const dismiss = Array.from(panel.querySelectorAll("button")).find(
      (button) => button.textContent === "Dismiss summary",
    );
    expect(dismiss).toBeDefined();
    click(dismiss!);
    expect(container.innerHTML).toBe("");
  });

  it("shows a dismissed summary again if the same list becomes active", () => {
    mount({ items: [done] });
    const panel = openPanel();
    click(
      Array.from(panel.querySelectorAll("button")).find(
        (button) => button.textContent === "Dismiss summary",
      )!,
    );
    mount({ items: [pending] });
    expect(pill()).toBeDefined();
  });

  it("resets panel and error state when the list identity changes", async () => {
    const onSaveAsTask = vi
      .fn<() => Promise<void>>()
      .mockRejectedValue(new Error("no"));
    mount({ items: [running], onSaveAsTask });
    openPanel();
    await act(async () => {
      saveButton(dialog()!)!.click();
    });
    expect(dialog()!.querySelector('[role="alert"]')).not.toBeNull();
    mount({ listKey: "list-2", items: [running], onSaveAsTask });
    expect(dialog()).toBeNull();
    expect(pill().getAttribute("aria-expanded")).toBe("false");
  });

  it("labels inferred activity on the pill and explains it in the panel", () => {
    mount({ items: [done, pending], source: "activity" });
    expect(pill().textContent).toContain("Inferred");
    const panel = openPanel();
    expect(panel.textContent).toContain("Inferred");
    expect(panel.textContent).toContain("not a plan");
  });

  it("never badges a written list as inferred", () => {
    mount({ items: [done, pending], source: "markdown" });
    expect(pill().textContent).not.toContain("Inferred");
    expect(openPanel().textContent).not.toContain("Inferred");
    click(pill());
    mount({ items: [done, pending], source: "tool" });
    expect(pill().textContent).not.toContain("Inferred");
    expect(openPanel().textContent).not.toContain("Inferred");
  });

  it("expands and collapses a long explanation", () => {
    mount({
      items: [running],
      explanation: "First line\nSecond line\nThird line\nFourth line",
    });
    const panel = openPanel();
    const text = panel.querySelector<HTMLElement>("p")!;
    const toggle = Array.from(panel.querySelectorAll("button")).find(
      (button) => button.textContent === "Show more",
    )!;
    expect(text.className).toContain("line-clamp-2");
    click(toggle);
    expect(text.className).not.toContain("line-clamp-2");
    expect(
      Array.from(panel.querySelectorAll("button")).find(
        (button) => button.textContent === "Show less",
      ),
    ).toBeDefined();
  });

  it("caps the initial render at 100 tasks and allows explicit expansion", () => {
    const items = Array.from({ length: 105 }, (_, index) => ({
      id: String(index),
      text: `Task ${index + 1}`,
      status: index === 0 ? "in_progress" : "pending",
    })) satisfies TaskListItem[];
    mount({ items });
    const panel = openPanel();
    expect(panel.querySelectorAll("ol li")).toHaveLength(100);
    expect(panel.textContent).toContain("Show all");
    click(
      Array.from(panel.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("Show all"),
      )!,
    );
    expect(panel.querySelectorAll("ol li")).toHaveLength(105);
  });

  it("keeps a current task beyond the first 100 inside the visible window", () => {
    const items = Array.from({ length: 120 }, (_, index) => ({
      id: String(index),
      text: `Task ${index + 1}`,
      status: index === 115 ? "in_progress" : "pending",
    })) satisfies TaskListItem[];
    mount({ items });
    const panel = openPanel();
    expect(panel.querySelectorAll("ol li")).toHaveLength(100);
    expect(panel.querySelector('[aria-current="step"]')?.textContent).toContain(
      "Task 116",
    );
    expect(panel.textContent).toContain("Showing tasks 21–120 of 120");
  });

  it("uses typography tokens and does not claim the composer morph origin", () => {
    mount({ items: [running] });
    expect(
      Array.from(pill().querySelectorAll("span")).some((span) =>
        span.className.includes("var(--app-font-size-ui-sm)"),
      ),
    ).toBe(true);
    expect(container.querySelector("[data-composer-box]")).toBeNull();
  });

  it("uses the same completed-row treatment as transcript task cards", () => {
    mount({ items: [done, running] });
    const panel = openPanel();
    const completed = panel.querySelector("ol li")!;
    expect(completed.textContent).toContain("Read the file");
    expect(completed.querySelector("span:last-child")?.className).toContain(
      "line-through",
    );
  });
});
