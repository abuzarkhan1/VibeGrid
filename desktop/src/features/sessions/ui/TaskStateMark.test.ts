// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskListItemStatus } from "../model/session";
import { TaskStateMark } from "./TaskStateMark";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function render(status: TaskListItemStatus): Element | null {
  act(() => root.render(createElement(TaskStateMark, { status })));
  return container.querySelector("[aria-label]");
}

describe("TaskStateMark", () => {
  it.each([
    ["pending", "Pending"],
    ["in_progress", "In progress"],
    ["completed", "Completed"],
    ["cancelled", "Cancelled"],
  ] as const)("labels %s items as %s", (status, label) => {
    const mark = render(status);
    expect(mark?.getAttribute("role")).toBe("img");
    expect(mark?.getAttribute("aria-label")).toBe(label);
  });

  it("hides decorative status icons from assistive technology", () => {
    const mark = render("completed");
    expect(mark?.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
  });

  it("spins the in-progress mark", () => {
    const mark = render("in_progress");
    expect(mark?.querySelector("svg")?.getAttribute("class")).toContain(
      "motion-safe:animate-spin",
    );
  });
});
