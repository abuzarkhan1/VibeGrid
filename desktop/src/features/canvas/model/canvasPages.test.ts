import { describe, expect, it } from "vitest";
import { applyPageOperationOptimistic, invertPageOperations } from "./canvasPages";
import type { CanvasPage, CanvasPageOperation, CanvasWork } from "./types";

const page = (id: string): CanvasPage => ({
  id,
  title: id,
  viewport: { x: 0, y: 0, zoom: 1 },
  frames: [],
  comments: [],
  icon: "pen",
});
const work: CanvasWork = {
  version: 1,
  id: "work",
  title: "Work",
  createdAt: 0,
  updatedAt: 0,
  pages: [page("a"), page("b"), page("c")],
  dividers: [
    { id: "d1", beforePageId: "b" },
    { id: "d2", beforePageId: "b" },
    { id: "d3", beforePageId: null },
  ],
};
const run = (from: CanvasWork, operations: CanvasPageOperation[]) =>
  operations.reduce(applyPageOperationOptimistic, from);

describe("invertPageOperations", () => {
  it.each<CanvasPageOperation>([
    { op: "add", page: page("new") },
    { op: "rename", pageId: "a", title: "Renamed" },
    { op: "delete", pageId: "a" },
    { op: "delete", pageId: "b" },
    { op: "delete", pageId: "c" },
    { op: "reorder", pageIds: ["c", "a", "b"] },
    { op: "set_icon", pageId: "a", icon: null },
    { op: "set_color", pageId: "a", color: "#fff" },
    { op: "add_divider", id: "d4", beforePageId: "a" },
    { op: "delete_divider", id: "d1" },
    { op: "move", id: "a", beforePageId: null },
    { op: "move", id: "d1", beforePageId: "a" },
  ])("round-trips $op", (operation) => {
    const changed = run(work, [operation]);
    expect(changed).not.toEqual(work);
    const inverse = invertPageOperations(work, [operation]);
    expect(run(changed, inverse)).toEqual(work);
  });

  it("restores the cover and only the chats of the deleted page", () => {
    const linked: CanvasWork = {
      ...work,
      cover: { pageId: "a", frameId: "f" },
      chats: [
        { threadId: "one", pageId: "a", usedAt: 1 },
        { threadId: "two", pageId: "b", usedAt: 2 },
      ],
    };
    expect(
      invertPageOperations(linked, [{ op: "delete", pageId: "a" }])[0],
    ).toMatchObject({ op: "add", chats: [linked.chats![0]], cover: linked.cover });
  });

  it("has nothing to invert for a no-op", () => {
    expect(invertPageOperations(work, [{ op: "delete", pageId: "x" }])).toEqual([]);
  });
});
