// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { branches, history } = vi.hoisted(() => ({
  branches: vi.fn(async () => ({
    current: "main",
    detached: false,
    branches: [
      { name: "main", current: true, remote: null },
      { name: "feature/login", current: false, remote: null },
    ],
  })),
  history: vi.fn(async () => ({
    head: "a".repeat(40),
    commits: [
      {
        sha: "b".repeat(40),
        shortSha: "bbbbbbb",
        parents: [],
        author: "Ada Lovelace",
        timestamp: 1_700_000_000,
        subject: "Fix the parser",
        refs: [],
        head: true,
      },
    ],
  })),
}));

vi.mock("../../../platform/tauri/fs", async () => {
  const actual = await vi.importActual<
    typeof import("../../../platform/tauri/fs")
  >("../../../platform/tauri/fs");
  return { ...actual, gitBranches: branches, gitHistory: history };
});

import { CompareRefMenu } from "./CompareRefMenu";

let container: HTMLDivElement;
let root: Root;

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

async function render(current: string | null, onApply = vi.fn()) {
  await act(async () =>
    root.render(
      createElement(CompareRefMenu, { cwd: "/repo", current, onApply }),
    ),
  );
  await act(async () => {});
  return onApply;
}

function item(ref: string): HTMLButtonElement {
  const element = container.querySelector<HTMLButtonElement>(
    `[data-compare-ref="${ref}"]`,
  );
  expect(element).not.toBeNull();
  return element!;
}

function workingTree(): HTMLButtonElement {
  const element =
    container.querySelector<HTMLButtonElement>("[data-compare-reset]");
  expect(element).not.toBeNull();
  return element!;
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function pressEnter(target: HTMLElement) {
  act(() =>
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
}

it("offers branches, recent commits and the working tree", async () => {
  await render("main");
  expect(item("main").getAttribute("aria-checked")).toBe("true");
  expect(item("feature/login").getAttribute("aria-checked")).toBe("false");
  expect(item("b".repeat(40)).textContent).toContain("Fix the parser");
  expect(workingTree().textContent).toBe("Working tree");
});

it("applies a branch, a commit and the working tree", async () => {
  const onApply = await render("main");
  act(() => item("feature/login").click());
  expect(onApply).toHaveBeenLastCalledWith("feature/login");
  act(() => item("b".repeat(40)).click());
  expect(onApply).toHaveBeenLastCalledWith("b".repeat(40));
  act(() => workingTree().click());
  expect(onApply).toHaveBeenLastCalledWith(null);
});

it("applies a typed reference on Enter and refuses flags", async () => {
  const onApply = await render(null);
  const input = container.querySelector("input") as HTMLInputElement;

  type(input, "  HEAD~2 ");
  pressEnter(input);
  expect(onApply).toHaveBeenLastCalledWith("HEAD~2");

  type(input, "--stat");
  pressEnter(input);
  expect(onApply).toHaveBeenCalledTimes(1);
});
