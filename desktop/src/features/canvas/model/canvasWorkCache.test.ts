import { describe, expect, it } from "vitest";
import {
  applyCanvasChangedEvent,
  applyDeltaToFrame,
  applyLayerDeltaToWork,
  applyLayoutOptimistic,
  applyPageSettingsOptimistic,
  frameLayerIds,
  mergeCanvasWork,
  shouldAdoptWorkResult,
} from "./canvasWorkCache";
import type {
  CanvasLayerDelta,
  CanvasWork,
  DesignFrame,
  DesignLayer,
  DesignLayerTree,
} from "./types";

function layerTree(): DesignLayerTree {
  return {
    roots: ["l1"],
    nodes: [
      {
        type: "element",
        id: "l1",
        tag: "div",
        attributes: { class: "card" },
        children: ["l2", "l4"],
      },
      { type: "text", id: "l2", text: "Title" },
      {
        type: "element",
        id: "l4",
        tag: "p",
        attributes: {},
        children: ["l5"],
      },
      { type: "text", id: "l5", text: "Body" },
    ],
  };
}

function frame(id = "frame-1", revision = 1): DesignFrame {
  return {
    id,
    title: "Hero",
    x: 0,
    y: 0,
    width: 1440,
    height: 900,
    revision,
    layers: layerTree(),
  };
}

function work(): CanvasWork {
  return {
    version: 1,
    kind: "work",
    id: "work-1",
    title: "Landing",
    createdAt: 100,
    updatedAt: 200,
    pages: [
      {
        id: "page-1",
        title: "Page 1",
        viewport: { x: 0, y: 0, zoom: 1 },
        frames: [frame("frame-1", 3), frame("frame-2", 1)],
        comments: [],
      },
    ],
  };
}

function node(tree: DesignLayerTree, id: string): DesignLayer | undefined {
  return tree.nodes.find((item) => item.id === id);
}

describe("canvas delta application", () => {
  it("patches text, attributes and frame style while bumping only the frame revision", () => {
    const source = work();
    const delta: CanvasLayerDelta[] = [
      { op: "set_text", layerId: "l2", text: "Updated title" },
      {
        op: "set_attributes",
        layerId: "l1",
        attributes: { class: "card hero", style: "padding: 16px" },
      },
      { op: "set_frame_style", style: "background-color: #112233" },
    ];
    const result = applyLayerDeltaToWork(source, "page-1", "frame-1", delta, 4);
    expect(result.applied).toBe(true);
    const page = result.work.pages[0];
    expect(page.frames[0].revision).toBe(4);
    expect(page.frames[1].revision).toBe(1);
    expect(page.frames[0].style).toBe("background-color: #112233");
    expect(node(page.frames[0].layers, "l2")).toEqual({
      type: "text",
      id: "l2",
      text: "Updated title",
    });
    expect(node(page.frames[0].layers, "l1")).toMatchObject({
      attributes: { class: "card hero", style: "padding: 16px" },
    });
    // Source work is never mutated.
    expect(node(source.pages[0].frames[0].layers, "l2")).toMatchObject({
      text: "Title",
    });
    expect(source.pages[0].frames[0].revision).toBe(3);
  });

  it("clears frame style with a null style", () => {
    const source = work();
    source.pages[0].frames[0].style = "color: red";
    const result = applyLayerDeltaToWork(
      source,
      "page-1",
      "frame-1",
      [{ op: "set_frame_style", style: null }],
      4,
    );
    expect(result.applied).toBe(true);
    expect(result.work.pages[0].frames[0].style).toBeUndefined();
  });

  it("inserts layers before a sibling or appends, at root and under a parent", () => {
    const inserted: DesignLayerTree = {
      roots: ["l10"],
      nodes: [
        {
          type: "element",
          id: "l10",
          tag: "span",
          attributes: { class: "badge" },
          children: ["l11"],
        },
        { type: "text", id: "l11", text: "New" },
      ],
    };
    const result = applyLayerDeltaToWork(
      work(),
      "page-1",
      "frame-1",
      [
        {
          op: "insert_layers",
          parentId: "l1",
          beforeId: "l4",
          layers: inserted,
        },
        {
          op: "insert_layers",
          parentId: null,
          beforeId: null,
          layers: {
            roots: ["l20"],
            nodes: [{ type: "text", id: "l20", text: "Root tail" }],
          },
        },
      ],
      4,
    );
    expect(result.applied).toBe(true);
    const tree = result.work.pages[0].frames[0].layers;
    expect(tree.roots).toEqual(["l1", "l20"]);
    expect(node(tree, "l1")).toMatchObject({ children: ["l2", "l10", "l4"] });
    expect(node(tree, "l10")).toMatchObject({ children: ["l11"] });
    expect(node(tree, "l20")).toEqual({
      type: "text",
      id: "l20",
      text: "Root tail",
    });
  });

  it("moves layers within a parent and across parents", () => {
    const result = applyLayerDeltaToWork(
      work(),
      "page-1",
      "frame-1",
      [
        { op: "move", layerId: "l4", parentId: "l1", beforeId: "l2" },
        { op: "move", layerId: "l5", parentId: null, beforeId: null },
      ],
      4,
    );
    expect(result.applied).toBe(true);
    const tree = result.work.pages[0].frames[0].layers;
    expect(node(tree, "l1")).toMatchObject({ children: ["l4", "l2"] });
    expect(node(tree, "l4")).toMatchObject({ children: [] });
    expect(tree.roots).toEqual(["l1", "l5"]);
  });

  it("deletes a layer with its subtree and detaches it from its parent", () => {
    const result = applyLayerDeltaToWork(
      work(),
      "page-1",
      "frame-1",
      [{ op: "delete", layerId: "l4" }],
      4,
    );
    expect(result.applied).toBe(true);
    const tree = result.work.pages[0].frames[0].layers;
    expect(node(tree, "l1")).toMatchObject({ children: ["l2"] });
    expect(node(tree, "l4")).toBeUndefined();
    expect(node(tree, "l5")).toBeUndefined();
    expect(frameLayerIds(result.work.pages[0].frames[0])).toEqual([
      "l1",
      "l2",
    ]);
  });

  it("rejects deltas that do not line up and leaves the work untouched", () => {
    const source = work();
    const unknownText = applyLayerDeltaToWork(
      source,
      "page-1",
      "frame-1",
      [{ op: "set_text", layerId: "l4", text: "not text" }],
      4,
    );
    expect(unknownText.applied).toBe(false);
    expect(unknownText.work).toBe(source);

    const unknownPage = applyLayerDeltaToWork(
      source,
      "missing",
      "frame-1",
      [{ op: "set_text", layerId: "l2", text: "x" }],
      4,
    );
    expect(unknownPage.applied).toBe(false);

    const unknownParent = applyLayerDeltaToWork(
      source,
      "page-1",
      "frame-1",
      [{ op: "move", layerId: "l2", parentId: "ghost", beforeId: null }],
      4,
    );
    expect(unknownParent.applied).toBe(false);
    expect(unknownParent.work).toBe(source);

    const duplicateInsert = applyLayerDeltaToWork(
      source,
      "page-1",
      "frame-1",
      [
        {
          op: "insert_layers",
          parentId: null,
          beforeId: null,
          layers: {
            roots: ["l2"],
            nodes: [{ type: "text", id: "l2", text: "Clash" }],
          },
        },
      ],
      4,
    );
    expect(duplicateInsert.applied).toBe(false);

    const partial = frame("frame-1", 3);
    const failed = applyDeltaToFrame(partial, [
      { op: "set_text", layerId: "l2", text: "First applied" },
      { op: "delete", layerId: "ghost" },
    ]);
    expect(failed).toBe(false);
  });

  it("parses the camelCase JSON wire shape produced by Rust", () => {
    const wire = JSON.parse(
      JSON.stringify([
        { op: "set_text", layerId: "l2", text: "From Rust" },
        {
          op: "insert_layers",
          parentId: "l1",
          beforeId: "l2",
          layers: {
            roots: ["l30"],
            nodes: [{ type: "text", id: "l30", text: "Prepended" }],
          },
        },
        { op: "set_frame_style", style: "letter-spacing: 2px" },
      ]),
    ) as CanvasLayerDelta[];
    const result = applyLayerDeltaToWork(work(), "page-1", "frame-1", wire, 4);
    expect(result.applied).toBe(true);
    const frameResult = result.work.pages[0].frames[0];
    expect(node(frameResult.layers, "l2")).toMatchObject({ text: "From Rust" });
    expect(node(frameResult.layers, "l1")).toMatchObject({
      children: ["l30", "l2", "l4"],
    });
    expect(frameResult.style).toBe("letter-spacing: 2px");
  });
});

describe("canvas change events", () => {
  it("ignores stale or unrelated events", () => {
    const source = work();
    expect(
      applyCanvasChangedEvent(source, {
        scope: "work",
        workId: "work-1",
        updatedAt: 200,
        pageId: "page-1",
        frameId: "frame-1",
        revision: 4,
        delta: [{ op: "set_text", layerId: "l2", text: "stale" }],
      }).status,
    ).toBe("ignore");
    expect(
      applyCanvasChangedEvent(source, {
        scope: "work",
        workId: "other",
        updatedAt: 300,
        delta: [],
      }).status,
    ).toBe("ignore");
    expect(
      applyCanvasChangedEvent(source, {
        scope: "library",
        updatedAt: 300,
      }).status,
    ).toBe("ignore");
  });

  it("applies a delta when the frame revision lines up", () => {
    const outcome = applyCanvasChangedEvent(work(), {
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      frameId: "frame-1",
      revision: 4,
      previousUpdatedAt: 200,
      updatedAt: 250,
      mutationId: "mut-1",
      delta: [{ op: "set_text", layerId: "l2", text: "Remote edit" }],
    });
    expect(outcome.status).toBe("delta");
    if (outcome.status !== "delta") return;
    expect(outcome.work.updatedAt).toBe(250);
    expect(outcome.work.pages[0].frames[0].revision).toBe(4);
    expect(
      node(outcome.work.pages[0].frames[0].layers, "l2"),
    ).toMatchObject({ text: "Remote edit" });
  });

  it("refetches on gaps, missing deltas and unknown frames", () => {
    const gap = applyCanvasChangedEvent(work(), {
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      frameId: "frame-1",
      revision: 6,
      updatedAt: 250,
      delta: [{ op: "set_text", layerId: "l2", text: "Skipped one" }],
    });
    expect(gap.status).toBe("refetch");

    const noDelta = applyCanvasChangedEvent(work(), {
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      updatedAt: 250,
    });
    expect(noDelta.status).toBe("refetch");

    const nullDelta = applyCanvasChangedEvent(work(), {
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      frameId: "frame-1",
      revision: 4,
      updatedAt: 250,
      delta: null,
    });
    expect(nullDelta.status).toBe("refetch");

    const missingFrame = applyCanvasChangedEvent(work(), {
      scope: "work",
      workId: "work-1",
      pageId: "page-1",
      frameId: "ghost",
      revision: 4,
      updatedAt: 250,
      delta: [{ op: "set_text", layerId: "l2", text: "x" }],
    });
    expect(missingFrame.status).toBe("refetch");
  });

  it("merges work snapshots newest-wins", () => {
    const older = work();
    const newer = { ...work(), updatedAt: 300, title: "Newer" };
    expect(mergeCanvasWork(older, { ...work(), updatedAt: 100 }).title).toBe(
      "Landing",
    );
    expect(mergeCanvasWork(older, newer).title).toBe("Newer");
    expect(shouldAdoptWorkResult(newer, older)).toBe(false);
    expect(shouldAdoptWorkResult(older, newer)).toBe(true);
  });

  it("applies page export settings optimistically without mutating the source", () => {
    const base = work();
    const rows = [{ format: "png", scale: 2, suffix: "@2x" }];
    const applied = applyPageSettingsOptimistic(base, "page-1", {
      exportSettings: { "frame:frame-1": rows },
    });
    expect(applied.applied).toBe(true);
    expect(applied.work).not.toBe(base);
    expect(base.pages[0].exportSettings).toBeUndefined();
    const stored = applied.work.pages[0].exportSettings?.["frame:frame-1"];
    expect(stored).toEqual(rows);
    expect(stored).not.toBe(rows);

    const cleared = applyPageSettingsOptimistic(applied.work, "page-1", {
      exportSettings: null,
    });
    expect(cleared.applied).toBe(true);
    expect(cleared.work.pages[0].exportSettings).toBeUndefined();

    expect(
      applyPageSettingsOptimistic(base, "missing-page", { exportSettings: {} }).applied,
    ).toBe(false);
  });

  it("patches frame layout optimistically with fresh frame objects", () => {
    const base = work();
    const original = base.pages[0].frames[0];
    const hidden = applyLayoutOptimistic(base, "page-1", [
      { frameId: "frame-1", hidden: true, locked: true, title: "Renamed" },
    ]);
    expect(hidden.applied).toBe(true);
    expect(hidden.work).not.toBe(base);
    const patched = hidden.work.pages[0].frames[0];
    expect(patched).not.toBe(original);
    expect(patched.hidden).toBe(true);
    expect(patched.locked).toBe(true);
    expect(patched.title).toBe("Renamed");
    // The previous snapshot stays untouched so memoized views re-render.
    expect(original.hidden).toBeUndefined();
    expect(original.locked).toBeUndefined();
    expect(original.title).toBe("Hero");

    const shown = applyLayoutOptimistic(hidden.work, "page-1", [
      { frameId: "frame-1", hidden: false, locked: false },
    ]);
    expect(shown.applied).toBe(true);
    expect(shown.work.pages[0].frames[0].hidden).toBeUndefined();
    expect(shown.work.pages[0].frames[0].locked).toBeUndefined();
    expect(
      applyLayoutOptimistic(base, "page-1", [{ frameId: "ghost", x: 1 }]).applied,
    ).toBe(false);
  });
});
