// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Block } from "../model/session";
import { AgentTranscript } from "./AgentTranscript";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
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
  vi.unstubAllGlobals();
});

const QUESTION: Block = {
  id: "prompt",
  role: "user",
  text: "Why did CI fail?",
  durationMs: 1_000,
};
const REPLY: Block = { id: "reply", role: "assistant", text: "The lint step failed." };

function render(
  blocks: Block[],
  pinnedMessageIds?: ReadonlySet<string>,
  onTogglePinnedMessage?: (blockId: string, text: string, next: boolean) => void,
) {
  act(() =>
    root.render(
      createElement(AgentTranscript, {
        blocks,
        pinnedMessageIds,
        onTogglePinnedMessage,
      }),
    ),
  );
}

it("pins the reply that ends a settled turn", async () => {
  const onToggle = vi.fn();
  render([QUESTION, REPLY], undefined, onToggle);
  const button = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Pin message"]',
  );
  expect(button).not.toBeNull();
  await act(async () => button!.click());
  expect(onToggle).toHaveBeenCalledWith("reply", REPLY.text, true);
});

it("offers an unpin action for a pinned reply", () => {
  render([QUESTION, REPLY], new Set(["reply"]), vi.fn());
  expect(
    container.querySelector('button[aria-label="Unpin message"]'),
  ).not.toBeNull();
});

it("pins the closing reply, not the whole turn's copy text", async () => {
  const PREAMBLE: Block = {
    id: "preamble",
    role: "assistant",
    text: "Checking the run.",
  };
  const onToggle = vi.fn();
  render([QUESTION, PREAMBLE, REPLY], undefined, onToggle);
  const button = container.querySelector<HTMLButtonElement>(
    'button[aria-label="Pin message"]',
  );
  expect(button).not.toBeNull();

  await act(async () => button!.click());

  expect(onToggle).toHaveBeenCalledWith("reply", REPLY.text, true);
  expect(onToggle).not.toHaveBeenCalledWith(
    "reply",
    "Checking the run.\n\nThe lint step failed.",
    true,
  );
});

it("shows no pin action for a turn without a reply", () => {
  render([QUESTION], undefined, vi.fn());
  expect(
    container.querySelector('button[aria-label="Pin message"]'),
  ).toBeNull();
});
