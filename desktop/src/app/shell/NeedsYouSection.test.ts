// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  loadNeedsYouDismissals,
  type NeedsYouItem,
  type NeedsYouKind,
} from "../../features/sessions/model/needsYou";
import { NeedsYouSection } from "./NeedsYouSection";

let root: Root;
let container: HTMLElement;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function item(
  id: string,
  kind: NeedsYouKind = "approval",
  detail = "Approve Run the tests",
): NeedsYouItem {
  return {
    sessionId: id,
    kind,
    title: `Thread ${id}`,
    detail,
    key: `${kind}:${id}:b:1`,
    updatedAt: 0,
  };
}

function render(items: readonly NeedsYouItem[], onOpen = vi.fn()) {
  act(() =>
    root.render(createElement(NeedsYouSection, { items, onOpen })),
  );
  return onOpen;
}

function rowTitles(): string[] {
  return [...container.querySelectorAll("[data-needs-you-row]")].map(
    (row) => row.getAttribute("data-needs-you-row") ?? "",
  );
}

it("lists each waiting thread with its kind and detail", () => {
  render([
    item("s1", "approval", "Approve Run the tests"),
    item("s2", "input", "Which branch?"),
    item("s3", "unread"),
  ]);

  expect(rowTitles()).toEqual(["s1", "s2", "s3"]);
  expect(container.textContent).toContain("Needs you");
  expect(container.querySelector("[data-needs-you-count]")?.textContent).toBe(
    "3",
  );
  expect(container.textContent).toContain("Approve Run the tests");
  expect(container.textContent).toContain("Which branch?");
  expect(container.textContent).toContain("Thread s1");
});

it("opens the row's thread", () => {
  const onOpen = render([item("s1")]);
  act(() =>
    container
      .querySelector<HTMLElement>('[aria-label="Thread s1, Approve Run the tests"]')!
      .click(),
  );
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "s1" }));
});

it("dismisses a row and remembers the occurrence", () => {
  render([item("s1"), item("s2")]);
  act(() =>
    container
      .querySelector<HTMLElement>('[aria-label="Dismiss Thread s1"]')!
      .click(),
  );
  expect(rowTitles()).toEqual(["s2"]);
  expect(loadNeedsYouDismissals().has("approval:s1:b:1")).toBe(true);
});

it("keeps a dismissal hidden when the section remounts", () => {
  render([item("s1")]);
  act(() =>
    container
      .querySelector<HTMLElement>('[aria-label="Dismiss Thread s1"]')!
      .click(),
  );
  act(() => root.unmount());
  root = createRoot(container);
  render([item("s1")]);
  expect(rowTitles()).toEqual([]);
});

it("holds its rows in place and lets only a new row lead", () => {
  render([item("a"), item("b")]);
  expect(rowTitles()).toEqual(["a", "b"]);

  render([item("b"), item("a")]);
  expect(rowTitles()).toEqual(["a", "b"]);

  render([item("fresh"), item("b"), item("a")]);
  expect(rowTitles()).toEqual(["fresh", "a", "b"]);
});

it("renders nothing while no thread waits", () => {
  render([]);
  expect(container.querySelector("[data-needs-you]")).toBeNull();
});
