import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CanvasWork, DesignLayerTree } from "./types";

const api = vi.hoisted(() => ({
  canvasGet: vi.fn(),
  canvasList: vi.fn(),
}));

vi.mock("./canvasApi", () => api);

import {
  applyCanvasWorkSnapshot,
  getCanvasWorkEntry,
  resetCanvasStoreForTests,
  runCanvasWrite,
} from "./canvasStore";
import {
  applyFramesOptimistic,
  applyLayerEditsOptimistic,
  applyLayoutOptimistic,
} from "./canvasWorkCache";

function tree(): DesignLayerTree {
  return {
    roots: ["a"],
    nodes: [
      { type: "element", id: "a", tag: "div", attributes: { style: "color: red" }, children: ["t"] },
      { type: "text", id: "t", text: "Hello" },
    ],
  };
}

function work(updatedAt = 100): CanvasWork {
  return {
    version: 1,
    id: "work-1",
    title: "Work",
    createdAt: 1,
    updatedAt,
    pages: [
      {
        id: "page-1",
        title: "Page 1",
        viewport: { x: 0, y: 0, zoom: 1 },
        comments: [],
        frames: [
          {
            id: "f1",
            title: "Frame",
            x: 10,
            y: 20,
            width: 200,
            height: 100,
            revision: 1,
            layers: tree(),
          },
        ],
      },
    ],
  };
}

beforeEach(() => {
  resetCanvasStoreForTests();
  api.canvasGet.mockReset();
  api.canvasList.mockReset();
});

describe("optimistic canvas cache updates", () => {
  it("applies layer edits locally", () => {
    const result = applyLayerEditsOptimistic(work(), "page-1", "f1", [
      { op: "set_text", layerId: "t", text: "Changed" },
      { op: "set_styles", layerId: "a", styles: { color: "blue", padding: "4px" } },
    ]);
    expect(result.applied).toBe(true);
    const frame = result.work.pages[0].frames[0];
    expect(frame.layers.nodes[1]).toMatchObject({ text: "Changed" });
    expect(frame.layers.nodes[0].attributes?.style).toBe("color: blue; padding: 4px");
    // Original work is untouched.
    expect(work().pages[0].frames[0].layers.nodes[1]).toMatchObject({ text: "Hello" });
  });

  it("refuses edits it cannot apply without the server", () => {
    const result = applyLayerEditsOptimistic(work(), "page-1", "f1", [
      { op: "delete", layerId: "t" },
      { op: "insert_html", html: "<div>Hi</div>" },
    ]);
    expect(result.applied).toBe(false);
    expect(result.work.pages[0].frames[0].layers.nodes).toHaveLength(2);
  });

  it("applies layout and frame restore patches", () => {
    const moved = applyLayoutOptimistic(work(), "page-1", [
      { frameId: "f1", x: 40, width: 320, hidden: true },
    ]);
    expect(moved.applied).toBe(true);
    expect(moved.work.pages[0].frames[0]).toMatchObject({
      x: 40,
      y: 20,
      width: 320,
      height: 100,
      hidden: true,
    });

    const removed = applyFramesOptimistic(work(), "page-1", { removeFrameIds: ["f1"] });
    expect(removed.work.pages[0].frames).toEqual([]);

    const added = applyFramesOptimistic(work(), "page-1", {
      frames: [
        {
          id: "f2",
          title: "New",
          x: 0,
          y: 0,
          width: 50,
          height: 50,
          revision: 0,
          layers: { roots: [], nodes: [] },
        },
      ],
    });
    expect(added.work.pages[0].frames.map((frame) => frame.id)).toEqual(["f1", "f2"]);
    expect(added.work.pages[0].frames[1].revision).toBe(1);
  });

  it("shows the optimistic work before the write settles and adopts the result", async () => {
    applyCanvasWorkSnapshot("work-1", work(100), { revision: 1 });
    let resolveWrite!: (value: { work: CanvasWork }) => void;
    const promise = runCanvasWrite(
      "work-1",
      () =>
        new Promise<{ work: CanvasWork }>((resolve) => {
          resolveWrite = resolve;
        }),
      () => ({ revision: 2 }),
      {
        optimistic: (current) =>
          applyLayoutOptimistic(current, "page-1", [{ frameId: "f1", x: 99 }]).work,
      },
    );
    expect(getCanvasWorkEntry("work-1")?.work?.pages[0].frames[0].x).toBe(99);
    expect(getCanvasWorkEntry("work-1")?.inFlightWrites).toBe(1);
    resolveWrite({ work: work(200) });
    await promise;
    expect(getCanvasWorkEntry("work-1")?.inFlightWrites).toBe(0);
    expect(getCanvasWorkEntry("work-1")?.revision).toBe(2);
    expect(getCanvasWorkEntry("work-1")?.work?.updatedAt).toBe(200);
  });

  it("refetches the cached work when an optimistic write fails", async () => {
    applyCanvasWorkSnapshot("work-1", work(100), { revision: 1 });
    api.canvasGet.mockResolvedValue({
      kind: "work",
      work: work(300),
      readOnly: false,
      revision: 3,
    });
    await expect(
      runCanvasWrite(
        "work-1",
        async () => {
          throw new Error("Revision conflict");
        },
        undefined,
        {
          optimistic: (current) =>
            applyLayoutOptimistic(current, "page-1", [{ frameId: "f1", x: 99 }]).work,
        },
      ),
    ).rejects.toThrow("Revision conflict");
    expect(api.canvasGet).toHaveBeenCalledWith("work-1");
    expect(getCanvasWorkEntry("work-1")?.work?.pages[0].frames[0].x).toBe(10);
    expect(getCanvasWorkEntry("work-1")?.work?.updatedAt).toBe(300);
    expect(getCanvasWorkEntry("work-1")?.inFlightWrites).toBe(0);
  });
});
