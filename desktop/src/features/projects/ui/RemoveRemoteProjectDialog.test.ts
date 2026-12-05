// @vitest-environment happy-dom
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RemoveRemoteProjectDialog } from "./RemoveRemoteProjectDialog";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  vi.unstubAllGlobals();
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

const render = (props: Parameters<typeof RemoveRemoteProjectDialog>[0]) =>
  act(() => root.render(createElement(RemoveRemoteProjectDialog, props)));

const button = (label: string) =>
  [...document.body.querySelectorAll("button")].find((element) =>
    element.textContent?.includes(label),
  );

it("says the folder and its history stay on that computer", () => {
  render({ name: "app", machine: "studio-mac", onCancel: () => {}, onConfirm: vi.fn() });
  const body = document.body.textContent ?? "";
  expect(body).toContain("Remove “app” from this desktop?");
  expect(body).toContain("“studio-mac” forgets the project");
  expect(body).toContain("Files and Git history remain on disk");
  expect(body).toMatch(/Only a project with no conversations/);
  // Nothing dangerous: the confirm is not a red delete.
  expect(button("Remove from this desktop")?.className).not.toContain(
    "state-danger",
  );
});

it("asks the machine and closes only once it agrees", async () => {
  const onConfirm = vi.fn().mockResolvedValue({ removed: true });
  const onCancel = vi.fn();
  render({ name: "app", machine: "m", onCancel, onConfirm });

  await act(async () => button("Remove from this desktop")!.click());

  expect(onConfirm).toHaveBeenCalledTimes(1);
  expect(onCancel).not.toHaveBeenCalled();
});

it("keeps the project when that computer refuses, and says why", async () => {
  const onCancel = vi.fn();
  render({
    name: "app",
    machine: "m",
    onCancel,
    onConfirm: vi
      .fn()
      .mockResolvedValue({ removed: false, reason: "This project still holds 2 conversations." }),
  });

  await act(async () => button("Remove from this desktop")!.click());

  expect(onCancel).not.toHaveBeenCalled();
  expect(document.body.querySelector('[role="alert"]')?.textContent).toBe(
    "This project still holds 2 conversations.",
  );
  // The button is usable again, so a retry is possible after fixing the cause.
  expect(button("Remove from this desktop")?.disabled).toBe(false);
});

it("shows the failure of a request that never reached the host", async () => {
  render({
    name: "app",
    machine: "m",
    onCancel: () => {},
    onConfirm: vi.fn().mockRejectedValue(new Error("that computer is offline")),
  });

  await act(async () => button("Remove from this desktop")!.click());

  expect(document.body.querySelector('[role="alert"]')?.textContent).toBe(
    "that computer is offline",
  );
});

it("escape cancels, so the dialog is never a trap", () => {
  const onCancel = vi.fn();
  render({ name: "app", machine: "m", onCancel, onConfirm: vi.fn() });

  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  });

  expect(onCancel).toHaveBeenCalledTimes(1);
});
