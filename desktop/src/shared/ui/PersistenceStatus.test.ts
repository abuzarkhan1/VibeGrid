// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PersistenceStatus } from "./PersistenceStatus";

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

describe("PersistenceStatus", () => {
  it("announces saving and exposes a retry only after persistence fails", async () => {
    const retry = vi.fn();
    await act(async () =>
      root.render(
        createElement(PersistenceStatus, {
          status: "saving",
          pending: 2,
          onRetry: retry,
        }),
      ),
    );
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      "Saving changes",
    );
    expect(document.querySelector("button")).toBeNull();

    await act(async () =>
      root.render(
        createElement(PersistenceStatus, {
          status: "error",
          pending: 2,
          onRetry: retry,
        }),
      ),
    );
    expect(document.querySelector('[role="status"]')?.textContent).toContain(
      "Changes not saved",
    );
    await act(async () => document.querySelector<HTMLButtonElement>("button")!.click());
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
