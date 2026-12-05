// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Block, TaskListItem } from "../model/session";
import { AgentTranscript } from "./AgentTranscript";

vi.mock("../../../platform/tauri/clipboard", () => ({
  copyMessage: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("../../settings/model/sounds", () => ({ playCue: vi.fn() }));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "Date",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "performance",
    ],
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(HTMLElement.prototype, "animate").mockImplementation(
    () => ({ cancel: vi.fn() }) as unknown as Animation,
  );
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const items: TaskListItem[] = [
  { id: "t1", text: "Read the file", status: "pending" },
];

function user(id: string): Block {
  return { id, role: "user", text: "go" };
}

function taskBlock(id: string): Block {
  return {
    id,
    role: "tasks",
    text: "",
    taskList: { key: `todo-${id}`, items },
  };
}

function render(blocks: Block[], currentTaskBlockId?: string) {
  act(() =>
    root.render(
      createElement(AgentTranscript, {
        blocks,
        ...(currentTaskBlockId ? { currentTaskBlockId } : {}),
      }),
    ),
  );
}

function taskCards() {
  return container.querySelectorAll('section[aria-label="Task list"]');
}

describe("the current task list renders once", () => {
  it("leaves the list the composer strip shows out of the chat", () => {
    render([user("u1"), taskBlock("k1")], "k1");
    expect(taskCards()).toHaveLength(0);
  });

  it("shows the card when no strip claims the list", () => {
    render([user("u1"), taskBlock("k1")]);
    expect(taskCards()).toHaveLength(1);
  });

  it("keeps earlier lists in the chat as history", () => {
    render(
      [user("u1"), taskBlock("k1"), user("u2"), taskBlock("k2")],
      "k2",
    );
    expect(taskCards()).toHaveLength(1);
    expect(taskCards()[0].textContent).toContain("Read the file");
  });

  it("leaves a legacy plan checklist to the strip as well", () => {
    const plan: Block = {
      id: "p1",
      role: "plan",
      text: "[x] Read it\n[ ] Edit it",
    };
    render([user("u1"), plan], "p1");
    expect(taskCards()).toHaveLength(0);
  });
});
