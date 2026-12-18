import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CanvasListResult,
  CanvasWork,
  DesignLayerTree,
} from "./types";

const api = vi.hoisted(() => ({
  canvasGet: vi.fn(),
  canvasList: vi.fn(),
}));

vi.mock("./canvasApi", () => api);

import {
  ensureCanvasWork,
  getCanvasWorkEntry,
  handleCanvasChangedEvent,
  refetchCanvasWork,
  refreshCanvasLibrary,
  resetCanvasStoreForTests,
  runCanvasWrite,
  subscribeCanvasLibrary,
  subscribeCanvasWork,
} from "./canvasStore";

function layerTree(text = "Title"): DesignLayerTree {
  return {
    roots: ["l1"],
    nodes: [
      {
        type: "element",
        id: "l1",
        tag: "div",
        attributes: {},
        children: ["l2"],
      },
      { type: "text", id: "l2", text },
    ],
  };
}

function work(updatedAt = 200, frameRevision = 3, text = "Title"): CanvasWork {
  return {
    version: 1,
    kind: "work",
    id: "work-1",
    title: "Landing",
    createdAt: 100,
    updatedAt,
    pages: [
      {
        id: "page-1",
        title: "Page 1",
        viewport: { x: 0, y: 0, zoom: 1 },
        frames: [
          {
            id: "frame-1",
            title: "Hero",
            x: 0,
            y: 0,
            width: 1440,
            height: 900,
            revision: frameRevision,
            layers: layerTree(text),
          },
        ],
        comments: [],
      },
    ],
  };
}

function emptyList(): CanvasListResult {
  return { works: [], folders: [], total: 0, unavailableIds: [] };
}

function textOf(cached: CanvasWork | undefined): string | undefined {
  const node = cached?.pages[0].frames[0].layers.nodes.find(
    (item) => item.id === "l2",
  );
  return node && node.type === "text" ? node.text : undefined;
}

beforeEach(() => {
  resetCanvasStoreForTests();
  api.canvasGet.mockReset();
  api.canvasList.mockReset();
});

describe("canvas work cache", () => {
  it("loads a work once and caches it", async () => {
    api.canvasGet.mockResolvedValue({
      kind: "work",
      work: work(),
      readOnly: false,
      revision: 4,
    });
    const listener = vi.fn();
    const unsubscribe = subscribeCanvasWork(listener);

    const entry = await ensureCanvasWork("work-1");
    expect(entry?.status).toBe("ready");
    expect(entry?.work?.title).toBe("Landing");
    expect(entry?.revision).toBe(4);
    expect(api.canvasGet).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalled();

    await ensureCanvasWork("work-1");
    expect(api.canvasGet).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("records load errors and recovers on retry", async () => {
    api.canvasGet.mockRejectedValueOnce({ code: "not_found", message: "Gone" });
    const failed = await ensureCanvasWork("work-1");
    expect(failed?.status).toBe("error");
    expect(failed?.error).toBe("Gone");

    api.canvasGet.mockResolvedValueOnce({
      kind: "work",
      work: work(),
      readOnly: false,
      revision: 1,
    });
    const loaded = await ensureCanvasWork("work-1");
    expect(loaded?.status).toBe("ready");
    expect(loaded?.error).toBeUndefined();
  });

  it("defers remote events during own writes and flushes them after settle", async () => {
    api.canvasGet.mockResolvedValue({
      kind: "work",
      work: work(),
      readOnly: false,
      revision: 1,
    });
    await ensureCanvasWork("work-1");

    let resolveWrite!: (value: { work: CanvasWork; revision: number }) => void;
    const writePromise = new Promise<{ work: CanvasWork; revision: number }>(
      (resolve) => {
        resolveWrite = resolve;
      },
    );
    const running = runCanvasWrite("work-1", () => writePromise, (result) => ({
      revision: result.revision,
    }));
    expect(getCanvasWorkEntry("work-1")?.inFlightWrites).toBe(1);

    // A remote edit arrives while the own write is still in flight.
    handleCanvasChangedEvent({
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      frameId: "frame-1",
      revision: 5,
      updatedAt: 300,
      delta: [{ op: "set_text", layerId: "l2", text: "Remote" }],
    });
    expect(textOf(getCanvasWorkEntry("work-1")?.work)).toBe("Title");
    expect(getCanvasWorkEntry("work-1")?.pendingEvents).toHaveLength(1);

    resolveWrite({ work: work(260, 4, "Own edit"), revision: 2 });
    await running;
    const entry = getCanvasWorkEntry("work-1");
    expect(entry?.inFlightWrites).toBe(0);
    expect(entry?.pendingEvents).toHaveLength(0);
    expect(entry?.work?.updatedAt).toBe(300);
    expect(entry?.work?.pages[0].frames[0].revision).toBe(5);
    expect(textOf(entry?.work)).toBe("Remote");
  });

  it("drops pending events that the own write already superseded", async () => {
    api.canvasGet.mockResolvedValue({
      kind: "work",
      work: work(),
      readOnly: false,
      revision: 1,
    });
    await ensureCanvasWork("work-1");
    let resolveWrite!: (value: { work: CanvasWork }) => void;
    const writePromise = new Promise<{ work: CanvasWork }>((resolve) => {
      resolveWrite = resolve;
    });
    const running = runCanvasWrite("work-1", () => writePromise);
    handleCanvasChangedEvent({
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      frameId: "frame-1",
      revision: 5,
      updatedAt: 250,
      delta: [{ op: "set_text", layerId: "l2", text: "Older remote" }],
    });
    resolveWrite({ work: work(280, 4, "Own edit") });
    await running;
    const entry = getCanvasWorkEntry("work-1");
    expect(entry?.work?.updatedAt).toBe(280);
    expect(textOf(entry?.work)).toBe("Own edit");
    expect(api.canvasGet).toHaveBeenCalledTimes(1);
  });

  it("propagates write errors and clears the in-flight counter", async () => {
    api.canvasGet.mockResolvedValue({
      kind: "work",
      work: work(),
      readOnly: false,
      revision: 1,
    });
    await ensureCanvasWork("work-1");
    await expect(
      runCanvasWrite("work-1", async () => {
        throw { code: "conflict", message: "Revision conflict" };
      }),
    ).rejects.toMatchObject({ message: "Revision conflict" });
    expect(getCanvasWorkEntry("work-1")?.inFlightWrites).toBe(0);
  });

  it("applies remote deltas to cached works and refetches on gaps", async () => {
    api.canvasGet.mockResolvedValue({
      kind: "work",
      work: work(),
      readOnly: false,
      revision: 1,
    });
    await ensureCanvasWork("work-1");

    handleCanvasChangedEvent({
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      frameId: "frame-1",
      revision: 4,
      updatedAt: 250,
      delta: [{ op: "set_text", layerId: "l2", text: "Delta" }],
    });
    expect(api.canvasGet).toHaveBeenCalledTimes(1);
    expect(textOf(getCanvasWorkEntry("work-1")?.work)).toBe("Delta");
    expect(getCanvasWorkEntry("work-1")?.work?.updatedAt).toBe(250);

    // Stale events are ignored.
    handleCanvasChangedEvent({
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      frameId: "frame-1",
      revision: 5,
      updatedAt: 240,
      delta: [{ op: "set_text", layerId: "l2", text: "Stale" }],
    });
    expect(textOf(getCanvasWorkEntry("work-1")?.work)).toBe("Delta");

    // A gap (revision 6 after 4) triggers a refetch.
    api.canvasGet.mockResolvedValueOnce({
      kind: "work",
      work: work(300, 6, "Refetched"),
      readOnly: false,
      revision: 2,
    });
    handleCanvasChangedEvent({
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      frameId: "frame-1",
      revision: 6,
      updatedAt: 300,
      delta: [{ op: "set_text", layerId: "l2", text: "Skipped" }],
    });
    await vi.waitFor(() => {
      expect(textOf(getCanvasWorkEntry("work-1")?.work)).toBe("Refetched");
    });
    expect(api.canvasGet).toHaveBeenCalledTimes(2);
    expect(getCanvasWorkEntry("work-1")?.work?.updatedAt).toBe(300);
  });

  it("refetches events without a delta for cached works", async () => {
    api.canvasGet.mockResolvedValueOnce({
      kind: "work",
      work: work(),
      readOnly: false,
      revision: 1,
    });
    await ensureCanvasWork("work-1");
    api.canvasGet.mockResolvedValueOnce({
      kind: "work",
      work: work(320, 3, "Layout changed"),
      readOnly: false,
      revision: 2,
    });
    handleCanvasChangedEvent({
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      updatedAt: 320,
    });
    await vi.waitFor(() => {
      expect(getCanvasWorkEntry("work-1")?.work?.updatedAt).toBe(320);
    });
    expect(textOf(getCanvasWorkEntry("work-1")?.work)).toBe("Layout changed");

    // Explicit refetch keeps newest-wins if the server returns an older copy.
    api.canvasGet.mockResolvedValueOnce({
      kind: "work",
      work: work(100, 3, "Older"),
      readOnly: false,
      revision: 2,
    });
    await refetchCanvasWork("work-1");
    expect(getCanvasWorkEntry("work-1")?.work?.updatedAt).toBe(320);
  });
});

describe("canvas library cache", () => {
  it("tracks loading, results and errors", async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCanvasLibrary(listener);
    api.canvasList.mockResolvedValueOnce(emptyList());
    const result = await refreshCanvasLibrary({ search: "hero" });
    expect(result?.total).toBe(0);
    expect(api.canvasList).toHaveBeenCalledWith({ search: "hero" });
    expect(listener).toHaveBeenCalled();

    api.canvasList.mockRejectedValueOnce({
      code: "unavailable",
      message: "Store locked",
    });
    const failed = await refreshCanvasLibrary({ archived: true });
    expect(failed).toBeUndefined();
    unsubscribe();
  });

  it("ignores an older response when the filter changes mid-flight", async () => {
    let resolveFirst!: (value: CanvasListResult) => void;
    let resolveSecond!: (value: CanvasListResult) => void;
    api.canvasList
      .mockImplementationOnce(
        () =>
          new Promise<CanvasListResult>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<CanvasListResult>((resolve) => {
            resolveSecond = resolve;
          }),
      );
    const first = refreshCanvasLibrary({ search: "old" });
    const second = refreshCanvasLibrary({ search: "new" });
    resolveSecond({
      ...emptyList(),
      total: 1,
      works: [
        {
          id: "work-new",
          title: "New",
          archived: false,
          createdAt: 1,
          updatedAt: 2,
          revision: 1,
          pageCount: 1,
          frameCount: 0,
          chatThreadIds: [],
        },
      ],
    });
    await second;
    resolveFirst({ ...emptyList(), total: 9 });
    await first;
    const snapshot = await new Promise<CanvasListResult | undefined>(
      (resolve) => {
        api.canvasList.mockResolvedValueOnce(emptyList());
        void refreshCanvasLibrary({ search: "new" }).then(() => {
          resolve(undefined);
        });
      },
    );
    expect(snapshot).toBeUndefined();
    expect(api.canvasList).toHaveBeenLastCalledWith({ search: "new" });
  });

  it("debounces library refreshes triggered by library events", async () => {
    vi.useFakeTimers();
    try {
      api.canvasList.mockResolvedValue(emptyList());
      const unsubscribe = subscribeCanvasLibrary(() => undefined);
      handleCanvasChangedEvent({ scope: "library", updatedAt: 10 });
      handleCanvasChangedEvent({ scope: "library", updatedAt: 11 });
      expect(api.canvasList).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      expect(api.canvasList).toHaveBeenCalledTimes(1);
      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });
});
