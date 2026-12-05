// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardCard } from "../model/board";
import { BoardView } from "./BoardView";
import { rememberThreadPullRequests } from "../../sessions/model/pullRequestLedger";

vi.mock("../../../app/shell/WindowControls", () => ({ WindowControls: () => null }));

let container: HTMLDivElement;
let root: Root;

function card(overrides: Partial<BoardCard> = {}): BoardCard {
  return {
    id: "s1",
    title: "Chat",
    harness: "claude",
    column: "done",
    flags: [],
    lastActivityAt: 1_000,
    ...overrides,
  };
}

const CARDS: BoardCard[] = [
  card({ id: "draft1", title: "Draft chat", column: "draft" }),
  card({ id: "busy1", title: "Busy chat", column: "inProgress" }),
  card({ id: "busy2", title: "Other busy", column: "inProgress", lastActivityAt: 2_000 }),
  card({ id: "wait1", title: "Failed chat", column: "awaitingYou", flags: ["failed"] }),
  card({ id: "done1", title: "Done chat", column: "done" }),
];

function render(props: Partial<Parameters<typeof BoardView>[0]> = {}) {
  return act(async () =>
    root.render(
      createElement(BoardView, {
        cwd: "/proj",
        cards: CARDS,
        onClose: vi.fn(),
        onOpenSession: vi.fn(),
        ...props,
      }),
    ),
  );
}

function columnKeys(): string[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>("[data-board-column]"),
  ).map((el) => el.dataset.boardColumn!);
}

function cardIdsIn(column: string): string[] {
  const el = container.querySelector(`[data-board-column="${column}"]`);
  return Array.from(el?.querySelectorAll<HTMLElement>("[data-board-card-id]") ?? []).map(
    (node) => node.dataset.boardCardId!,
  );
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe("BoardView classic mode", () => {
  it("renders the four columns in order", async () => {
    await render();
    expect(columnKeys()).toEqual(["draft", "inProgress", "awaitingYou", "done"]);
  });

  it("places each card in its derived column", async () => {
    await render();
    expect(cardIdsIn("draft")).toEqual(["draft1"]);
    expect(cardIdsIn("inProgress")).toEqual(["busy2", "busy1"]);
    expect(cardIdsIn("awaitingYou")).toEqual(["wait1"]);
    expect(cardIdsIn("done")).toEqual(["done1"]);
  });

  it("opens a session when a card is clicked", async () => {
    const onOpenSession = vi.fn();
    await render({ onOpenSession });
    const node = container.querySelector<HTMLElement>('[data-board-card-id="busy1"]')!;
    await act(async () => node.click());
    expect(onOpenSession).toHaveBeenCalledWith("busy1");
  });

  it("shows an empty state with no cards", async () => {
    await render({ cards: [] });
    expect(container.querySelector("[data-board-empty]")).not.toBeNull();
    expect(columnKeys()).toEqual([]);
  });
});

describe("BoardView attention mode", () => {
  it("shows only awaiting-you cards, most blocking first", async () => {
    await render({
      cards: [
        card({ id: "stuck", column: "awaitingYou", flags: ["stuck"] }),
        card({ id: "failed", column: "awaitingYou", flags: ["failed"] }),
        card({ id: "approval", column: "awaitingYou", flags: ["awaiting-approval"] }),
        card({ id: "done", column: "done" }),
      ],
    });
    const attention = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    ).find((radio) => radio.textContent === "Attention")!;
    await act(async () => attention.click());
    const ids = Array.from(
      container.querySelectorAll<HTMLElement>("[data-board-card-id]"),
    ).map((node) => node.dataset.boardCardId!);
    expect(ids).toEqual(["failed", "approval", "stuck"]);
  });

  it("switches back to classic columns", async () => {
    await render();
    const radios = () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    await act(async () =>
      radios().find((r) => r.textContent === "Attention")!.click(),
    );
    expect(columnKeys()).toEqual([]);
    await act(async () =>
      radios().find((r) => r.textContent === "Classic")!.click(),
    );
    expect(columnKeys()).toEqual(["draft", "inProgress", "awaitingYou", "done"]);
  });
});

describe("BoardView pull request count", () => {
  it("shows the thread's pull request count beside its reply", async () => {
    rememberThreadPullRequests("pr1", [
      {
        key: "github.com/acme/app/1",
        url: "https://github.com/acme/app/pull/1",
        host: "github.com",
        repository: "acme/app",
        number: 1,
      },
      {
        key: "github.com/acme/app/2",
        url: "https://github.com/acme/app/pull/2",
        host: "github.com",
        repository: "acme/app",
        number: 2,
      },
    ]);
    await render({
      cards: [
        card({ id: "pr1", title: "Two PRs", latestReplyPreview: "Both merged." }),
      ],
    });
    const node = container.querySelector<HTMLElement>('[data-board-card-id="pr1"]')!;
    expect(node.querySelector("[data-board-preview]")?.textContent).toBe(
      "Both merged.",
    );
    expect(
      node.querySelector<HTMLElement>("[data-board-pull-requests]")?.textContent,
    ).toBe("2");
  });
});

describe("BoardView reply preview", () => {
  it("shows the latest reply under the card title", async () => {
    await render({
      cards: [
        card({
          id: "p1",
          title: "Has preview",
          latestReplyPreview: "Fixed the parser; tests pass.",
        }),
      ],
    });
    const node = container.querySelector<HTMLElement>('[data-board-card-id="p1"]')!;
    const preview = node.querySelector<HTMLElement>("[data-board-preview]");
    expect(preview?.textContent).toBe("Fixed the parser; tests pass.");
    expect(preview?.className).toContain("line-clamp-2");
  });

  it("omits the preview when the chat has no reply", async () => {
    await render({ cards: [card({ id: "p2" })] });
    const node = container.querySelector<HTMLElement>('[data-board-card-id="p2"]')!;
    expect(node.querySelector("[data-board-preview]")).toBeNull();
  });
});

describe("BoardView drag reorder", () => {
  it("reorders within a column and persists the order", async () => {
    await render();
    expect(cardIdsIn("inProgress")).toEqual(["busy2", "busy1"]);
    const source = container.querySelector<HTMLElement>('[data-board-card-id="busy1"]')!;
    const target = container.querySelector<HTMLElement>('[data-board-card-id="busy2"]')!;
    await act(async () => {
      source.dispatchEvent(new Event("dragstart", { bubbles: true }));
    });
    await act(async () => {
      target.dispatchEvent(new Event("drop", { bubbles: true }));
    });
    expect(cardIdsIn("inProgress")).toEqual(["busy1", "busy2"]);
    const stored = JSON.parse(localStorage.getItem("vibegrid.boardOrder") ?? "{}");
    expect(stored["/proj"].inProgress).toEqual(["busy1", "busy2"]);
  });

  it("ignores a drop across columns", async () => {
    await render();
    const source = container.querySelector<HTMLElement>('[data-board-card-id="busy1"]')!;
    const target = container.querySelector<HTMLElement>('[data-board-card-id="done1"]')!;
    await act(async () => {
      source.dispatchEvent(new Event("dragstart", { bubbles: true }));
    });
    await act(async () => {
      target.dispatchEvent(new Event("drop", { bubbles: true }));
    });
    expect(cardIdsIn("inProgress")).toEqual(["busy2", "busy1"]);
    expect(cardIdsIn("done")).toEqual(["done1"]);
    expect(localStorage.getItem("vibegrid.boardOrder")).toBeNull();
  });
});
describe("Board task cards", () => {
  it("opens the task instead of treating its id as a session", async () => {
    const onOpenSession = vi.fn();
    const onOpenTodo = vi.fn();
    await render({
      cards: [card({ id: "todo:t1", todoId: "t1", harness: null })],
      onOpenSession,
      onOpenTodo,
    });
    const node = container.querySelector<HTMLElement>('[data-board-card-id="todo:t1"]')!;
    await act(async () => node.click());
    expect(onOpenTodo).toHaveBeenCalledWith("t1");
    expect(onOpenSession).not.toHaveBeenCalled();
  });

  it("labels a task card without inventing a provider", async () => {
    await render({ cards: [card({ id: "todo:t1", todoId: "t1", harness: null })] });
    const node = container.querySelector<HTMLElement>('[data-board-card-id="todo:t1"]')!;
    expect(node.textContent).toContain("Task");
    expect(node.textContent).not.toContain("Claude");
  });
});

describe("Board controls", () => {
  it("filters cards by search and status", async () => {
    await render();
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search board"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(search, "busy");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(cardIdsIn("inProgress")).toEqual(["busy2", "busy1"]);
    expect(cardIdsIn("done")).toEqual([]);
    const status = container.querySelector<HTMLSelectElement>('select[aria-label="Filter board by status"]')!;
    await act(async () => {
      status.value = "done";
      status.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(container.querySelectorAll("[data-board-card-id]")).toHaveLength(0);
    expect(container.textContent).toContain("No matching cards");
  });

  it("reorders with the keyboard without losing filtered-out cards", async () => {
    await render({
      cards: [
        card({ id: "first", title: "Visible first", column: "inProgress", lastActivityAt: 3 }),
        card({ id: "hidden", title: "Other", column: "inProgress", lastActivityAt: 2 }),
        card({ id: "last", title: "Visible last", column: "inProgress", lastActivityAt: 1 }),
      ],
    });
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Search board"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "Visible");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const last = container.querySelector<HTMLButtonElement>('[data-board-card-id="last"]')!;
    last.focus();
    await act(async () => last.dispatchEvent(new KeyboardEvent("keydown", {
      key: "ArrowUp", altKey: true, bubbles: true,
    })));
    expect(cardIdsIn("inProgress")).toEqual(["last", "first"]);
    expect(document.activeElement).toBe(last);
    expect(JSON.parse(localStorage.getItem("vibegrid.boardOrder")!)["/proj"].inProgress)
      .toEqual(["last", "first", "hidden"]);
    expect(container.textContent).toContain("moved to position 1 of 2");
  });
});
