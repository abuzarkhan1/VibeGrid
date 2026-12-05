// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AgentTranscript } from "./AgentTranscript";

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const userTurn = { id: "u1", role: "user" as const, text: "hello" };

it("shows Fork from here on a forkable turn and reports its block id", async () => {
  const onForkFromTurn = vi.fn();
  act(() =>
    root.render(
      createElement(AgentTranscript, {
        blocks: [userTurn],
        forkableUserBlockIds: new Set(["u1"]),
        onForkFromTurn,
      }),
    ),
  );
  const button = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Fork from here"]',
  );
  expect(button).not.toBeNull();
  expect(button!.closest(".user-message-bubble")).toBeNull();
  await act(async () => button!.click());
  expect(onForkFromTurn).toHaveBeenCalledWith("u1");
});

it("hides Fork from here on turns that are not forkable", () => {
  act(() =>
    root.render(
      createElement(AgentTranscript, {
        blocks: [userTurn],
        forkableUserBlockIds: new Set<string>(),
        onForkFromTurn: vi.fn(),
      }),
    ),
  );
  expect(
    container.querySelector('button[aria-label="Fork from here"]'),
  ).toBeNull();
});

it("hides Fork from here when no fork handler is provided", () => {
  act(() =>
    root.render(
      createElement(AgentTranscript, {
        blocks: [userTurn],
        forkableUserBlockIds: new Set(["u1"]),
      }),
    ),
  );
  expect(
    container.querySelector('button[aria-label="Fork from here"]'),
  ).toBeNull();
});