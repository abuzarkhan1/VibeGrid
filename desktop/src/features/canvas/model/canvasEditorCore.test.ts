import { describe, expect, it } from "vitest";
import {
  axisLockedDelta,
  movedFramePositions,
  parseInlineStyle,
  patchInlineStyle,
  rectFromDrag,
  resizeRect,
  snapToGrid,
  styleAttributeChanges,
} from "./canvasGestures";
import { createCanvasHistory, pushCanvasHistory, redoCanvasHistory, undoCanvasHistory, CANVAS_HISTORY_LIMIT, type CanvasHistoryEntry } from "./canvasHistory";
import {
  cloneFramesForClipboard,
  extractCanvasSvgDocument,
  extractLayersForClipboard,
  parseCanvasClipboard,
  parseClipboardContent,
  remapLayerTree,
  serializeCanvasClipboard,
  serializeCanvasClipboardHtml,
} from "./canvasClipboard";
import {
  canDropLayer,
  flattenLayerRows,
  layerDropZone,
  moveEditForDrop,
  reorderLayerEdits,
} from "./canvasLayerDrop";
import {
  canvasShortcutGroups,
  formatShortcutKeys,
  isEditableShortcutTarget,
  matchCanvasShortcut,
  type CanvasShortcutAction,
} from "./canvasShortcuts";
import type { DesignFrame, DesignLayerTree } from "./types";

const tree: DesignLayerTree = {
  roots: ["a", "b"],
  nodes: [
    { type: "element", id: "a", tag: "div", attributes: { style: "color: red; padding: 4px" }, children: ["c"] },
    { type: "element", id: "c", tag: "span", attributes: {}, children: [] },
    { type: "element", id: "b", tag: "section", attributes: {}, children: [] },
  ],
};

describe("canvas gestures", () => {
  it("resizes from each handle keeping the opposite edge fixed", () => {
    const start = { x: 100, y: 100, width: 200, height: 100 };
    expect(resizeRect(start, "se", 30, 20)).toEqual({ x: 100, y: 100, width: 230, height: 120 });
    expect(resizeRect(start, "nw", -20, -10)).toEqual({ x: 80, y: 90, width: 220, height: 110 });
    expect(resizeRect(start, "e", -500, 0, 16)).toEqual({ x: 100, y: 100, width: 16, height: 100 });
    expect(resizeRect(start, "n", 0, 20)).toEqual({ x: 100, y: 120, width: 200, height: 80 });
  });

  it("locks drag movement to the dominant axis", () => {
    expect(axisLockedDelta(10, 3, true)).toEqual({ x: 10, y: 0 });
    expect(axisLockedDelta(2, -8, true)).toEqual({ x: 0, y: -8 });
    expect(axisLockedDelta(2, -8, false)).toEqual({ x: 2, y: -8 });
  });

  it("moves several frames with rounding", () => {
    const moved = movedFramePositions(
      [{ frameId: "a", x: 0, y: 0 }, { frameId: "b", x: 50, y: 50 }],
      12.3456,
      -4,
      false,
    );
    expect(moved).toEqual([
      { frameId: "a", x: 12.35, y: -4 },
      { frameId: "b", x: 62.35, y: 46 },
    ]);
  });

  it("builds marquee rects and snaps values", () => {
    expect(rectFromDrag({ x: 100, y: 50 }, { x: 40, y: 90 })).toEqual({
      x: 40,
      y: 50,
      width: 60,
      height: 40,
    });
    expect(rectFromDrag({ x: 0, y: 0 }, { x: 0, y: 0 }, 4).width).toBe(4);
    expect(snapToGrid(23, 10)).toBe(20);
    expect(snapToGrid(23, 0)).toBe(23);
  });

  it("parses and patches inline styles without touching other declarations", () => {
    expect(parseInlineStyle("color: red; background: url(data:x;y); padding:4px")).toEqual({
      color: "red",
      background: "url(data:x;y)",
      padding: "4px",
    });
    expect(
      patchInlineStyle("color: red; width: 10px", { width: "20px", color: null }),
    ).toBe("width: 20px");
    expect(patchInlineStyle(undefined, { transform: "translate(2px, 3px)" })).toBe(
      "transform: translate(2px, 3px)",
    );
  });

  it("computes only changed style properties for set_styles", () => {
    const layer = { type: "element" as const, id: "a", tag: "div", attributes: { style: "color: red; padding: 4px" }, children: [] };
    expect(styleAttributeChanges(layer, { color: "red", padding: "8px" })).toEqual({
      padding: "8px",
    });
    expect(styleAttributeChanges(layer, { color: null })).toEqual({ color: null });
    expect(styleAttributeChanges(layer, { color: "red" })).toBeNull();
  });
});

describe("canvas history", () => {
  const entry = (label: string): CanvasHistoryEntry => ({
    label,
    undo: { kind: "layer_edits", frameId: "f1", operations: [] },
    redo: { kind: "layer_edits", frameId: "f1", operations: [] },
    selectionBefore: { frameIds: [], layerIds: [] },
    selectionAfter: { frameIds: ["f1"], layerIds: [] },
  });

  it("pushes, undoes and redoes entries with selection snapshots", () => {
    let history = createCanvasHistory();
    expect(undoCanvasHistory(history)).toBeNull();
    history = pushCanvasHistory(history, entry("one"));
    history = pushCanvasHistory(history, entry("two"));
    const undone = undoCanvasHistory(history);
    expect(undone?.entry.label).toBe("two");
    history = undone!.history;
    const redone = redoCanvasHistory(history);
    expect(redone?.entry.label).toBe("two");
    expect(redone?.entry.selectionAfter.frameIds).toEqual(["f1"]);
    const branched = pushCanvasHistory(history, entry("three"));
    expect(branched.future).toEqual([]);
  });

  it("caps the undo stack", () => {
    let history = createCanvasHistory();
    for (let index = 0; index < CANVAS_HISTORY_LIMIT + 5; index += 1) {
      history = pushCanvasHistory(history, entry(`step-${index}`));
    }
    expect(history.past).toHaveLength(CANVAS_HISTORY_LIMIT);
    expect(history.past[0]?.label).toBe("step-5");
  });
});

describe("canvas clipboard", () => {
  it("extracts selected subtrees in document order and round-trips JSON", () => {
    const extracted = extractLayersForClipboard(tree, ["c", "b"]);
    expect(extracted?.roots).toEqual(["c", "b"]);
    expect(extracted?.nodes.map((node) => node.id)).toEqual(["c", "b"]);
    const text = serializeCanvasClipboard({ layers: extracted! });
    const parsed = parseCanvasClipboard(text);
    expect(parsed?.layers?.roots).toEqual(["c", "b"]);
  });

  it("remaps every layer id consistently", () => {
    let counter = 0;
    const remapped = remapLayerTree(tree, () => `n${(counter += 1)}`);
    expect(remapped.tree.roots).toEqual(["n1", "n3"]);
    expect(remapped.tree.nodes[0]).toMatchObject({ id: "n1", children: ["n2"] });
    expect(remapped.idMap.a).toBe("n1");
  });

  it("rejects foreign or malformed clipboard text", () => {
    expect(parseCanvasClipboard("not json")).toBeNull();
    expect(parseCanvasClipboard(JSON.stringify({ format: "other", version: 1 }))).toBeNull();
    expect(
      parseCanvasClipboard(
        JSON.stringify({
          format: "vibegrid-canvas-clipboard",
          version: 1,
          layers: { roots: ["missing"], nodes: [] },
        }),
      ),
    ).toBeNull();
  });

  it("clones frames with fresh ids and offsets", () => {
    const frame: DesignFrame = {
      id: "f1",
      title: "Frame",
      x: 10,
      y: 20,
      width: 100,
      height: 100,
      revision: 3,
      layers: { roots: [], nodes: [] },
    };
    const [clone] = cloneFramesForClipboard([frame], () => "f2");
    expect(clone.id).toBe("f2");
    expect(clone.x).toBe(34);
    expect(clone.y).toBe(44);
    expect(clone.revision).toBe(0);
  });

  it("embeds the payload in the HTML flavour and parses it back", () => {
    const extracted = extractLayersForClipboard(tree, ["b"]);
    const html = serializeCanvasClipboardHtml({ layers: extracted! });
    expect(html).toContain("<!--vibegrid-canvas:v1:");
    expect(html).toContain("<section");
    const content = parseClipboardContent("", html);
    expect(content.kind).toBe("payload");
    if (content.kind === "payload") {
      expect(content.payload.layers?.roots).toEqual(["b"]);
    }
  });

  it("classifies SVG documents, HTML source and plain text", () => {
    const svg = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>';
    expect(extractCanvasSvgDocument(svg)).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>',
    );
    expect(parseClipboardContent(svg, "")).toEqual({
      kind: "svg",
      svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>',
    });
    expect(parseClipboardContent('<div style="color: red">Hi</div>', "")).toEqual({
      kind: "html",
      html: '<div style="color: red">Hi</div>',
    });
    expect(parseClipboardContent("just some words", "")).toEqual({
      kind: "text",
      text: "just some words",
    });
    expect(parseClipboardContent("   ", "")).toEqual({ kind: "empty" });
    expect(parseClipboardContent("", "")).toEqual({ kind: "empty" });
  });
});

describe("canvas layer drop", () => {
  it("flattens visible rows with depth and skips collapsed children", () => {
    const rows = flattenLayerRows(tree);
    expect(rows.map((row) => [row.id, row.depth, row.parentId])).toEqual([
      ["a", 0, null],
      ["c", 1, "a"],
      ["b", 0, null],
    ]);
    expect(flattenLayerRows(tree, new Set(["a"])).map((row) => row.id)).toEqual(["a", "b"]);
  });

  it("classifies row drop zones and blocks invalid targets", () => {
    expect(layerDropZone(10, 0, 100)).toBe("before");
    expect(layerDropZone(50, 0, 100)).toBe("inside");
    expect(layerDropZone(95, 0, 100)).toBe("after");
    expect(canDropLayer(tree, "a", "a", "before")).toBe(false);
    expect(canDropLayer(tree, "a", "c", "before")).toBe(false);
    expect(canDropLayer(tree, "a", "c", "inside")).toBe(false);
    expect(canDropLayer(tree, "b", "a", "inside")).toBe(true);
  });

  it("builds move edits for before/after/inside drops", () => {
    expect(moveEditForDrop(tree, "b", "a", "before")).toEqual({
      op: "move",
      layerId: "b",
      parentId: null,
      beforeId: "a",
    });
    expect(moveEditForDrop(tree, "b", "c", "after")).toEqual({
      op: "move",
      layerId: "b",
      parentId: "a",
      beforeId: null,
    });
    expect(moveEditForDrop(tree, "b", "a", "inside")).toEqual({
      op: "move",
      layerId: "b",
      parentId: "a",
      beforeId: null,
    });
  });

  it("reorders selected layers up and down", () => {
    expect(reorderLayerEdits(tree, ["b"], -1)).toEqual([
      { op: "move", layerId: "b", parentId: null, beforeId: "a" },
    ]);
    expect(reorderLayerEdits(tree, ["a"], 1)).toEqual([
      { op: "move", layerId: "a", parentId: null, beforeId: null },
    ]);
    expect(reorderLayerEdits(tree, ["a"], -1)).toEqual([]);
  });

  it("flattens an inline SVG as one leaf row and refuses drops inside it", () => {
    const svgTree: DesignLayerTree = {
      roots: ["card", "icon"],
      nodes: [
        {
          type: "element",
          id: "card",
          tag: "div",
          attributes: {},
          children: ["label"],
        },
        { type: "text", id: "label", text: "Go" },
        {
          type: "element",
          id: "icon",
          tag: "svg",
          attributes: { "aria-label": "Star" },
          children: ["shape"],
        },
        {
          type: "element",
          id: "shape",
          tag: "path",
          attributes: { d: "M0 0" },
          children: [],
        },
      ],
    };
    const rows = flattenLayerRows(svgTree);
    expect(rows.map((row) => [row.id, row.depth, row.hasChildren])).toEqual([
      ["card", 0, true],
      ["label", 1, false],
      ["icon", 0, false],
    ]);
    expect(canDropLayer(svgTree, "label", "icon", "inside")).toBe(false);
    expect(canDropLayer(svgTree, "label", "icon", "before")).toBe(true);
    expect(canDropLayer(svgTree, "label", "icon", "after")).toBe(true);
    expect(canDropLayer(svgTree, "label", "shape", "before")).toBe(false);
    expect(canDropLayer(svgTree, "shape", "label", "before")).toBe(false);
    expect(moveEditForDrop(svgTree, "label", "icon", "inside")).toBeNull();
    expect(moveEditForDrop(svgTree, "label", "icon", "before")).toEqual({
      op: "move",
      layerId: "label",
      parentId: null,
      beforeId: "icon",
    });
  });
});

describe("canvas shortcuts", () => {
  const action = (event: Parameters<typeof matchCanvasShortcut>[0]) =>
    matchCanvasShortcut(event)?.action as CanvasShortcutAction | undefined;

  it("matches edit, tool, nudge and zoom shortcuts", () => {
    expect(action({ key: "z", metaKey: true })).toBe("undo");
    expect(action({ key: "z", metaKey: true, shiftKey: true })).toBe("redo");
    expect(action({ key: "d", ctrlKey: true })).toBe("duplicate");
    expect(action({ key: "Delete" })).toBe("delete");
    expect(action({ key: "v" })).toBe("tool-select");
    expect(action({ key: "f" })).toBe("tool-frame");
    expect(action({ key: "r" })).toBe("tool-rect");
    expect(action({ key: "t" })).toBe("tool-text");
    expect(action({ key: "c" })).toBe("tool-comment");
    expect(matchCanvasShortcut({ key: "c", metaKey: true })?.action).not.toBe(
      "tool-comment",
    );
    expect(matchCanvasShortcut({ key: "ArrowRight" })).toEqual({
      action: "nudge-right",
      step: 1,
    });
    expect(matchCanvasShortcut({ key: "ArrowUp", shiftKey: true })).toEqual({
      action: "nudge-up",
      step: 8,
    });
    expect(matchCanvasShortcut({ key: "ArrowRight", metaKey: true })).toEqual({
      action: "resize-right",
      step: 1,
    });
    expect(matchCanvasShortcut({ key: "5" })).toEqual({
      action: "opacity",
      opacity: 0.5,
    });
    expect(action({ key: "a", altKey: true })).toBe("align-left");
    expect(action({ key: "d", altKey: true })).toBe("align-right");
    expect(action({ key: "w", altKey: true })).toBe("align-top");
    expect(action({ key: "s", altKey: true })).toBe("align-bottom");
    expect(action({ key: "h", ctrlKey: true, altKey: true })).toBe("distribute-h");
    expect(action({ key: "l", metaKey: true, altKey: true, shiftKey: true })).toBe(
      "unlock-all",
    );
    expect(action({ key: "c", metaKey: true, altKey: true })).toBe("copy-styles");
    expect(action({ key: "v", metaKey: true, altKey: true })).toBe("paste-styles");
    expect(action({ key: "v", metaKey: true, shiftKey: true })).toBe("paste-on-top");
    expect(action({ key: "r", metaKey: true, shiftKey: true })).toBe("paste-replace");
    expect(action({ key: "g", metaKey: true, shiftKey: true })).toBe("ungroup");
    expect(action({ key: "g", metaKey: true, altKey: true })).toBe("wrap-flex");
    expect(action({ key: "a", shiftKey: true })).toBe("add-flex");
    expect(action({ key: "a", altKey: true, shiftKey: true })).toBe("remove-flex");
    expect(action({ key: "f", shiftKey: true })).toBe("frame-selection");
    expect(action({ key: "r", metaKey: true, altKey: true, shiftKey: true })).toBe(
      "hug-content",
    );
    expect(action({ key: "f", metaKey: true, altKey: true, shiftKey: true })).toBe(
      "fill-parent",
    );
    expect(action({ key: "d", metaKey: true, shiftKey: true })).toBe("library");
    expect(action({ key: "0", shiftKey: true })).toBe("zoom-100");
    expect(action({ key: "b", metaKey: true })).toBe("text-bold");
    expect(action({ key: "i", metaKey: true })).toBe("text-italic");
    expect(action({ key: "u", metaKey: true })).toBe("text-underline");
    expect(action({ key: "x", metaKey: true, shiftKey: true })).toBe(
      "text-strikethrough",
    );
    expect(action({ key: "l", metaKey: true, altKey: true })).toBe("text-align-left");
    expect(action({ key: "t", metaKey: true, altKey: true })).toBe("text-align-center");
    expect(action({ key: "r", metaKey: true, altKey: true })).toBe("text-align-right");
    expect(action({ key: "j", metaKey: true, altKey: true })).toBe("text-align-justify");
    expect(action({ key: ".", metaKey: true, shiftKey: true })).toBe("text-size-up");
    expect(action({ key: ",", metaKey: true, shiftKey: true })).toBe("text-size-down");
    expect(action({ key: ".", metaKey: true, altKey: true })).toBe("text-weight-up");
    expect(action({ key: ",", metaKey: true, altKey: true })).toBe("text-weight-down");
    expect(action({ key: ".", altKey: true, shiftKey: true })).toBe("text-line-height-up");
    expect(action({ key: ",", altKey: true, shiftKey: true })).toBe("text-line-height-down");
    expect(action({ key: ".", altKey: true })).toBe("text-letter-spacing-up");
    expect(action({ key: ",", altKey: true })).toBe("text-letter-spacing-down");
    expect(action({ key: "c", shiftKey: true })).toBe("toggle-comments");
    expect(action({ key: "l", altKey: true })).toBe("collapse-layers");
    expect(action({ key: "1", altKey: true, code: "Digit1" })).toBe("layers-tab");
    expect(action({ key: "n" })).toBe("next-frame");
    expect(action({ key: "n", shiftKey: true })).toBe("prev-frame");
    expect(action({ key: "PageDown" })).toBe("page-next");
    expect(action({ key: "PageUp" })).toBe("page-prev");
    expect(action({ key: "]" })).toBe("front");
    expect(action({ key: "[" })).toBe("back");
    expect(action({ key: "]", metaKey: true })).toBe("forward");
    expect(action({ key: "[", metaKey: true })).toBe("backward");
    expect(action({ key: "h", metaKey: true, shiftKey: true })).toBe("hide");
    expect(action({ key: "l", metaKey: true, shiftKey: true })).toBe("lock");
    expect(action({ key: "2", shiftKey: true })).toBe("zoom-selection");
    expect(action({ key: "r", metaKey: true })).toBe("rename");
    expect(action({ key: "Enter" })).toBe("select-children");
    expect(action({ key: "Enter", shiftKey: true })).toBe("select-parent");
    expect(action({ key: "Tab" })).toBeUndefined();
    expect(
      matchCanvasShortcut({ key: "Tab" }, { singleLayer: true })?.action,
    ).toBe("select-siblings");
    expect(action({ key: "a", metaKey: true, shiftKey: true })).toBe("select-others");
    expect(action({ key: "a", altKey: true, code: "KeyA" })).toBe("align-left");
    expect(action({ key: "t", altKey: true, code: "KeyT" })).toBe("copy-code-tailwind");
    expect(action({ key: "r", altKey: true, code: "KeyR" })).toBe("copy-code-css");
    expect(action({ key: "c", altKey: true, code: "KeyC" })).toBe("clip-content");
    expect(action({ key: "e", metaKey: true, shiftKey: true })).toBe("export");
    expect(action({ key: "c", metaKey: true, shiftKey: true })).toBe("copy-png");
    expect(action({ key: "=", metaKey: true })).toBe("zoom-in");
    expect(action({ key: "-", metaKey: true })).toBe("zoom-out");
    expect(action({ key: "+", metaKey: true, shiftKey: true, code: "Equal" })).toBe("zoom-in");
    expect(action({ key: "=", metaKey: true, shiftKey: true, code: "Equal" })).toBe("zoom-in");
    expect(action({ key: "Add", metaKey: true, shiftKey: true, code: "NumpadAdd" })).toBe("zoom-in");
    expect(action({ key: "_", metaKey: true, shiftKey: true, code: "Minus" })).toBe("zoom-out");
    expect(action({ key: "Subtract", metaKey: true, shiftKey: true, code: "NumpadSubtract" })).toBe("zoom-out");
    expect(action({ key: "0", metaKey: true })).toBe("zoom-100");
    expect(action({ key: "!", shiftKey: true })).toBe("zoom-fit");
    expect(action({ key: "Escape" })).toBe("deselect");
  });

  it("ignores unrelated keys and editable targets", () => {
    expect(matchCanvasShortcut({ key: "q" })).toBeNull();
    expect(matchCanvasShortcut({ key: "z", metaKey: true, altKey: true })).toBeNull();
    const fakeTarget = (options: {
      tag: string;
      type?: string;
      contentEditable?: boolean;
      matches?: string;
    }): EventTarget => {
      const element = {
        tagName: options.tag.toUpperCase(),
        isContentEditable: options.contentEditable === true,
        getAttribute: (name: string) =>
          name === "type" ? (options.type ?? null) : null,
        closest: (selector: string) =>
          options.matches && selector.includes(options.matches) ? element : null,
      };
      return element as unknown as EventTarget;
    };
    expect(isEditableShortcutTarget(fakeTarget({ tag: "input" }))).toBe(true);
    expect(isEditableShortcutTarget(fakeTarget({ tag: "input", type: "checkbox" }))).toBe(false);
    expect(isEditableShortcutTarget(fakeTarget({ tag: "textarea" }))).toBe(true);
    expect(isEditableShortcutTarget(fakeTarget({ tag: "div", contentEditable: true }))).toBe(true);
    expect(
      isEditableShortcutTarget(fakeTarget({ tag: "div", matches: "data-canvas-text-editor" })),
    ).toBe(true);
    expect(isEditableShortcutTarget(fakeTarget({ tag: "div", matches: "role='menu'" }))).toBe(
      true,
    );
    expect(isEditableShortcutTarget(fakeTarget({ tag: "div" }))).toBe(false);
    expect(isEditableShortcutTarget(fakeTarget({ tag: "button" }))).toBe(false);
    expect(isEditableShortcutTarget(null)).toBe(false);
  });

  it("groups shortcuts and formats their keys for the shortcut sheet", () => {
    const groups = canvasShortcutGroups();
    expect(groups.map((entry) => entry.group)).toEqual([
      "Edit",
      "Tools",
      "Move",
      "Arrange",
      "Align",
      "Text",
      "View",
      "Layers",
    ]);
    const actions = groups.flatMap((entry) =>
      entry.shortcuts.map((shortcut) => shortcut.action),
    );
    expect(new Set(actions).size).toBe(actions.length);
    expect(actions).toContain("undo");
    expect(actions).toContain("zoom-fit");
    expect(actions).toContain("text-bold");
    expect(actions).toContain("frame-selection");
    expect(actions).toContain("paste-on-top");
    const mac =
      typeof navigator !== "undefined" &&
      /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    expect(formatShortcutKeys("Mod+Z")).toBe(mac ? "⌘Z" : "Ctrl+Z");
  });
});
