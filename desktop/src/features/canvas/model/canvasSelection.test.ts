import { describe, expect, it } from "vitest";
import {
  extractLayerSubtree,
  framesIntersecting,
  hitFrameAt,
  isInlineSvgLayer,
  isLayerHidden,
  isSelectionLayer,
  layerAncestors,
  layerHoldsLayers,
  layerLabel,
  layerLocation,
  layerSelectionChildren,
  layerSubtreeIds,
  pruneSelection,
  resolveSelectionLayerId,
  selectFrame,
  selectFrames,
  selectLayer,
  topmostLayerIds,
} from "./canvasSelection";
import type { CanvasPage, DesignFrame, DesignLayerTree } from "./types";

const tree: DesignLayerTree = {
  roots: ["a", "b"],
  nodes: [
    { type: "element", id: "a", tag: "div", attributes: {}, children: ["c", "d"] },
    { type: "element", id: "c", tag: "h1", attributes: {}, children: ["e"] },
    { type: "text", id: "e", text: "Hello" },
    { type: "element", id: "d", tag: "p", attributes: {}, children: [] },
    { type: "element", id: "b", tag: "section", attributes: {}, children: [] },
  ],
};

function frame(id: string, x: number, extra: Partial<DesignFrame> = {}): DesignFrame {
  return {
    id,
    title: id,
    x,
    y: 0,
    width: 100,
    height: 100,
    revision: 1,
    layers: { roots: [], nodes: [] },
    ...extra,
  };
}

const page: CanvasPage = {
  id: "page-1",
  title: "Page",
  viewport: { x: 0, y: 0, zoom: 1 },
  comments: [],
  frames: [frame("f1", 0), frame("f2", 200), frame("f3", 400, { hidden: true })],
};

describe("canvas selection", () => {
  it("selects frames with and without additive toggling", () => {
    const first = selectFrame({ frameIds: [], layerIds: [] }, "f1");
    expect(first).toEqual({ frameIds: ["f1"], layerIds: [], activeFrameId: "f1" });
    const added = selectFrame(first, "f2", true);
    expect(added.frameIds).toEqual(["f1", "f2"]);
    expect(selectFrame(added, "f1", true).frameIds).toEqual(["f2"]);
  });

  it("selects layers inside one active frame", () => {
    const first = selectLayer({ frameIds: ["f1"], layerIds: [] }, "f1", "a");
    expect(first).toEqual({ frameIds: [], layerIds: ["a"], activeFrameId: "f1" });
    const added = selectLayer(first, "f1", "b", true);
    expect(added.layerIds).toEqual(["a", "b"]);
    // Selecting in another frame replaces the previous layer selection.
    expect(selectLayer(added, "f2", "x", true)).toEqual({
      frameIds: [],
      layerIds: ["x"],
      activeFrameId: "f2",
    });
  });

  it("merges frame ids when marquee selecting", () => {
    const result = selectFrames(["f2"], true, {
      frameIds: ["f1"],
      layerIds: [],
      activeFrameId: "f1",
    });
    expect(result.frameIds).toEqual(["f1", "f2"]);
  });

  it("prunes stale ids and keeps a valid active frame", () => {
    const pruned = pruneSelection(
      { frameIds: ["f1", "gone"], layerIds: ["a", "zzz"], activeFrameId: "f1" },
      page,
    );
    expect(pruned.frameIds).toEqual(["f1"]);
    expect(pruned.layerIds).toEqual([]);
    expect(pruned.activeFrameId).toBe("f1");
  });

  it("finds layer locations, ancestors and subtrees", () => {
    expect(layerLocation(tree, "e")).toEqual({
      parentId: "c",
      index: 0,
      beforeId: null,
      siblings: ["e"],
    });
    expect(layerLocation(tree, "a")).toMatchObject({ parentId: null, beforeId: "b" });
    expect(layerAncestors(tree, "e")).toEqual(["a", "c"]);
    expect(layerSubtreeIds(tree, "a")).toEqual(["a", "c", "e", "d"]);
    expect(layerLocation(tree, "missing")).toBeNull();
  });

  it("extracts a subtree for undo or clipboard without mutating the source", () => {
    const extracted = extractLayerSubtree(tree, "a");
    expect(extracted?.parentId).toBeNull();
    expect(extracted?.beforeId).toBe("b");
    expect(extracted?.tree.roots).toEqual(["a"]);
    expect(extracted?.tree.nodes.map((node) => node.id)).toEqual(["a", "c", "e", "d"]);
    expect(extractLayerSubtree(tree, "nope")).toBeNull();
  });

  it("keeps only topmost ids of a nested selection", () => {
    expect(topmostLayerIds(tree, ["c", "a", "e", "d"])).toEqual(["a"]);
  });

  it("hit tests frames in reverse paint order, skipping hidden ones", () => {
    expect(hitFrameAt(page.frames, { x: 250, y: 50 })?.id).toBe("f2");
    expect(hitFrameAt(page.frames, { x: 450, y: 50 })).toBeNull();
    expect(hitFrameAt(page.frames, { x: 900, y: 50 })).toBeNull();
  });

  it("finds frames intersecting a marquee", () => {
    expect(framesIntersecting(page.frames, { x: 80, y: 10, width: 150, height: 50 })).toEqual([
      "f1",
      "f2",
    ]);
    expect(framesIntersecting(page.frames, { x: 390, y: 0, width: 50, height: 50 })).toEqual([]);
  });

  it("labels layers by custom name, class or tag and detects hidden layers", () => {
    expect(
      layerLabel({ type: "text", id: "t", text: "  Hello   world  " }),
    ).toBe("Hello world");
    expect(
      layerLabel({
        type: "element",
        id: "a",
        tag: "DIV",
        attributes: { class: "card shadow", "data-name": "Hero card" },
      }),
    ).toBe("Hero card");
    expect(
      layerLabel({
        type: "element",
        id: "a",
        tag: "DIV",
        attributes: { class: "card shadow" },
      }),
    ).toBe("div.card");
    expect(
      layerLabel({ type: "element", id: "a", tag: "section", attributes: {} }),
    ).toBe("section");
    expect(
      isLayerHidden({
        type: "element",
        id: "a",
        tag: "div",
        attributes: { hidden: "" },
      }),
    ).toBe(true);
    expect(
      isLayerHidden({
        type: "element",
        id: "a",
        tag: "div",
        attributes: { style: "display: none" },
      }),
    ).toBe(false);
    expect(isLayerHidden({ type: "text", id: "t", text: "x" })).toBe(false);
  });

  it("treats an inline SVG as one leaf layer and leaves its shapes out", () => {
    const icon: DesignLayerTree = {
      roots: ["button"],
      nodes: [
        {
          type: "element",
          id: "button",
          tag: "button",
          attributes: {},
          children: ["svg", "label"],
        },
        {
          type: "element",
          id: "svg",
          tag: "svg",
          attributes: { viewBox: "0 0 24 24", "aria-label": "Star" },
          children: ["g"],
        },
        { type: "element", id: "g", tag: "g", attributes: {}, children: ["path"] },
        {
          type: "element",
          id: "path",
          tag: "path",
          attributes: { d: "M0 0" },
          children: [],
        },
        { type: "text", id: "label", text: "Go" },
      ],
    };
    const svg = icon.nodes.find((node) => node.id === "svg");
    const button = icon.nodes.find((node) => node.id === "button");
    expect(isInlineSvgLayer(svg)).toBe(true);
    expect(isInlineSvgLayer(button)).toBe(false);
    expect(layerHoldsLayers(svg)).toBe(false);
    expect(layerHoldsLayers(button)).toBe(true);
    expect(
      layerHoldsLayers({ type: "element", id: "img", tag: "img", attributes: {} }),
    ).toBe(false);
    expect(layerSelectionChildren(svg)).toEqual([]);
    expect(layerSelectionChildren(button)).toEqual(["svg", "label"]);

    // Only the SVG itself is selectable; its inner shapes resolve to it.
    expect(isSelectionLayer(icon, "svg")).toBe(true);
    expect(isSelectionLayer(icon, "g")).toBe(false);
    expect(isSelectionLayer(icon, "path")).toBe(false);
    expect(isSelectionLayer(icon, "label")).toBe(true);
    expect(resolveSelectionLayerId(icon, "path")).toBe("svg");
    expect(resolveSelectionLayerId(icon, "svg")).toBe("svg");
    expect(resolveSelectionLayerId(icon, "label")).toBe("label");
    expect(resolveSelectionLayerId(icon, "missing")).toBeNull();

    expect(layerLocation(icon, "svg")).toEqual({
      parentId: "button",
      index: 0,
      beforeId: "label",
      siblings: ["svg", "label"],
    });
    expect(layerLocation(icon, "path")).toBeNull();
    expect(layerAncestors(icon, "svg")).toEqual(["button"]);
    expect(layerAncestors(icon, "path")).toEqual([]);
    // The full subtree still travels whole for copy and undo.
    expect(layerSubtreeIds(icon, "svg")).toEqual(["svg", "g", "path"]);
    expect(extractLayerSubtree(icon, "svg")?.tree.nodes.map((node) => node.id)).toEqual([
      "svg",
      "g",
      "path",
    ]);

    expect(layerLabel(svg!)).toBe("SVG · Star");
    expect(
      layerLabel({ type: "element", id: "plain", tag: "svg", attributes: {} }),
    ).toBe("SVG");
    expect(
      layerLabel({
        type: "element",
        id: "named",
        tag: "svg",
        attributes: { "aria-label": "Star", "data-name": "Logo" },
      }),
    ).toBe("Logo");

    // A stale inner-shape selection is dropped.
    expect(
      pruneSelection(
        { frameIds: [], layerIds: ["svg", "path"], activeFrameId: "f1" },
        {
          ...page,
          frames: [
            frame("f1", 0, {
              layers: icon,
            }),
          ],
        },
      ).layerIds,
    ).toEqual(["svg"]);
  });
});
