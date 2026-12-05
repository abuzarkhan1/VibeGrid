// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppSnapPermissionDialog } from "./PermissionDialog";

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

async function render(props: Parameters<typeof AppSnapPermissionDialog>[0]) {
  await act(async () => root.render(createElement(AppSnapPermissionDialog, props)));
}

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  if (!found) throw new Error(`missing button: ${label}`);
  return found;
}

it("explains the permission once and offers settings, retry, and close", async () => {
  const onOpenSettings = vi.fn();
  const onRetry = vi.fn();
  const onClose = vi.fn();
  await render({ onOpenSettings, onRetry, onClose });

  const dialog = container.querySelector('[role="dialog"]')!;
  expect(dialog.getAttribute("aria-modal")).toBe("true");
  expect(dialog.textContent).toContain(
    "VibeGrid needs Screen Recording permission to capture an app window.",
  );

  await act(async () => button("Open Settings").click());
  expect(onOpenSettings).toHaveBeenCalledOnce();
  await act(async () => button("Retry").click());
  expect(onRetry).toHaveBeenCalledOnce();
  await act(async () => button("Close").click());
  expect(onClose).toHaveBeenCalledOnce();
});
