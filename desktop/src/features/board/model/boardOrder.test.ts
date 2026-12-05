import { describe, expect, it } from "vitest";
import {
  applyCardOrder,
  loadColumnOrder,
  moveWithinColumn,
  saveColumnOrder,
} from "./boardOrder";

function fakeStorage(initial: string | null = null) {
  let value = initial;
  return {
    getItem: (_key: string) => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
  };
}

describe("moveWithinColumn", () => {
  it("moves a card forward to the target index", () => {
    expect(moveWithinColumn(["a", "b", "c", "d"], "a", 2)).toEqual([
      "b",
      "c",
      "a",
      "d",
    ]);
  });

  it("moves a card backward to the target index", () => {
    expect(moveWithinColumn(["a", "b", "c", "d"], "d", 0)).toEqual([
      "d",
      "a",
      "b",
      "c",
    ]);
  });

  it("ignores an unknown id", () => {
    expect(moveWithinColumn(["a", "b"], "x", 0)).toEqual(["a", "b"]);
  });

  it("clamps an out-of-range index to the end", () => {
    expect(moveWithinColumn(["a", "b", "c"], "a", 99)).toEqual(["b", "c", "a"]);
  });
});

describe("applyCardOrder", () => {
  const cards = [
    { id: "c1", lastActivityAt: 100 },
    { id: "c2", lastActivityAt: 300 },
    { id: "c3", lastActivityAt: 200 },
  ];

  it("sorts known ids by stored order, then the remainder by activity", () => {
    expect(applyCardOrder(cards, ["c3", "c1"]).map((c) => c.id)).toEqual([
      "c3",
      "c1",
      "c2",
    ]);
  });

  it("falls back to newest activity when there is no stored order", () => {
    expect(applyCardOrder(cards, undefined).map((c) => c.id)).toEqual([
      "c2",
      "c3",
      "c1",
    ]);
  });

  it("ignores stored ids that no longer exist", () => {
    expect(
      applyCardOrder(
        [
          { id: "c1", lastActivityAt: 100 },
          { id: "c2", lastActivityAt: 300 },
        ],
        ["gone", "c1"],
      ).map((c) => c.id),
    ).toEqual(["c1", "c2"]);
  });

  it("sorts a null heartbeat last", () => {
    expect(
      applyCardOrder(
        [
          { id: "c1", lastActivityAt: null },
          { id: "c2", lastActivityAt: 100 },
        ],
        undefined,
      ).map((c) => c.id),
    ).toEqual(["c2", "c1"]);
  });
});

describe("column order storage", () => {
  it("round-trips a saved order", () => {
    const storage = fakeStorage();
    saveColumnOrder("p", "draft", ["a", "b"], storage);
    expect(loadColumnOrder("p", "draft", storage)).toEqual(["a", "b"]);
  });

  it("keeps projects isolated", () => {
    const storage = fakeStorage();
    saveColumnOrder("p1", "draft", ["a"], storage);
    saveColumnOrder("p2", "draft", ["b"], storage);
    expect(loadColumnOrder("p1", "draft", storage)).toEqual(["a"]);
    expect(loadColumnOrder("p2", "draft", storage)).toEqual(["b"]);
  });

  it("keeps columns isolated", () => {
    const storage = fakeStorage();
    saveColumnOrder("p", "draft", ["a"], storage);
    saveColumnOrder("p", "done", ["b"], storage);
    expect(loadColumnOrder("p", "draft", storage)).toEqual(["a"]);
    expect(loadColumnOrder("p", "done", storage)).toEqual(["b"]);
  });

  it("falls back to empty on corrupt json", () => {
    const storage = fakeStorage("{not json");
    expect(loadColumnOrder("p", "draft", storage)).toEqual([]);
  });

  it("falls back to empty when a column is not an array", () => {
    const storage = fakeStorage(JSON.stringify({ p: { draft: "oops" } }));
    expect(loadColumnOrder("p", "draft", storage)).toEqual([]);
  });

  it("returns empty for an unknown project", () => {
    const storage = fakeStorage();
    expect(loadColumnOrder("missing", "draft", storage)).toEqual([]);
  });
});