import { describe, expect, it, vi } from "vitest";
import {
  buildDeleteLayersAction,
  buildDuplicateLayersAction,
  buildFrameStyleEditAction,
  buildLayerAttributeAction,
  buildLayoutAction,
  buildNudgeAction,
  buildRichTextEditAction,
  buildStyleEditsAction,
  buildTextEditAction,
  canPasteCanvasStyles,
  canvasCommandState,
  resetCopiedCanvasStyles,
  runCanvasCommand,
  type CanvasCommandContext,
} from "./canvasCommands";
import { emptyRichTextFormat } from "./canvasRichText";
import { serializeCanvasClipboard } from "./canvasClipboard";
import { createCanvasHistory } from "./canvasHistory";
import type { CanvasPage, DesignFrame, DesignLayerTree } from "./types";

const tree: DesignLayerTree = {
  roots: ["a", "b"],
  nodes: [
    { type: "element", id: "a", tag: "div", attributes: { style: "transform: rotate(2deg)" }, children: ["c"] },
    { type: "element", id: "c", tag: "h1", attributes: {}, children: ["t"] },
    { type: "text", id: "t", text: "Title" },
    { type: "element", id: "b", tag: "section", attributes: {}, children: [] },
  ],
};

function frame(overrides: Partial<DesignFrame> = {}): DesignFrame {
  return {
    id: "f1",
    title: "Hero",
    x: 10,
    y: 20,
    width: 300,
    height: 200,
    revision: 1,
    layers: tree,
    ...overrides,
  };
}

function page(frames: DesignFrame[] = [frame()]): CanvasPage {
  return {
    id: "page-1",
    title: "Page 1",
    viewport: { x: 0, y: 0, zoom: 1 },
    comments: [],
    frames,
  };
}

function makeContext(overrides: Partial<CanvasCommandContext> = {}) {
  const executed: Array<Parameters<CanvasCommandContext["execute"]>[0]> = [];
  const selections: unknown[] = [];
  const tools: string[] = [];
  const clipboardText = { value: "" };
  let counter = 0;
  const ctx: CanvasCommandContext = {
    work: {
      version: 1,
      id: "work-1",
      title: "Work",
      createdAt: 1,
      updatedAt: 1,
      pages: [page()],
    },
    page: page(),
    selection: { frameIds: [], layerIds: ["a"], activeFrameId: "f1" },
    tool: "select",
    history: createCanvasHistory(),
    clipboard: {
      readText: async () => clipboardText.value,
      writeText: async (text: string) => {
        clipboardText.value = text;
      },
    },
    createId: () => `new-${(counter += 1)}`,
    execute: async (input) => {
      executed.push(input);
    },
    undo: vi.fn(async () => {}),
    redo: vi.fn(async () => {}),
    setSelection: (selection) => {
      selections.push(selection);
    },
    setTool: (tool) => {
      tools.push(tool);
    },
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    zoomFit: vi.fn(),
    zoom100: vi.fn(),
    ...overrides,
  };
  return { ctx, executed, selections, tools, clipboardText };
}

describe("canvas commands", () => {
  it("builds delete and undo inserts for sibling layers", () => {
    const action = buildDeleteLayersAction(frame(), ["a", "b"]);
    expect(action?.removedIds).toEqual(["a", "b"]);
    expect(action?.redo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        { op: "delete", layerId: "a" },
        { op: "delete", layerId: "b" },
      ],
    });
    expect(action?.undo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        {
          op: "insert_layers",
          parentId: null,
          beforeId: null,
          layers: {
            roots: ["a"],
            nodes: [
              { type: "element", id: "a", tag: "div", attributes: { style: "transform: rotate(2deg)" }, children: ["c"] },
              { type: "element", id: "c", tag: "h1", attributes: {}, children: ["t"] },
              { type: "text", id: "t", text: "Title" },
            ],
          },
        },
        {
          op: "insert_layers",
          parentId: null,
          beforeId: null,
          layers: {
            roots: ["b"],
            nodes: [{ type: "element", id: "b", tag: "section", attributes: {}, children: [] }],
          },
        },
      ],
    });
  });

  it("duplicates layers with remapped ids and an undo delete", () => {
    let counter = 0;
    const action = buildDuplicateLayersAction(frame(), ["a"], () => `dup-${(counter += 1)}`);
    expect(action?.newRootIds).toHaveLength(1);
    const redo = action?.redo;
    expect(redo?.kind).toBe("layer_edits");
    if (redo?.kind === "layer_edits") {
      const insert = redo.operations[0];
      expect(insert.op).toBe("insert_layers");
      if (insert.op === "insert_layers") {
        expect(insert.parentId).toBeNull();
        expect(insert.beforeId).toBe("b");
        expect(insert.layers.roots[0]).not.toBe("a");
        expect(insert.layers.nodes.map((node) => node.id)).not.toContain("a");
      }
    }
    expect(action?.undo).toMatchObject({
      kind: "layer_edits",
      operations: [{ op: "delete", layerId: action?.newRootIds[0] }],
    });
  });

  it("nudges frames through layout and layers through transform styles", () => {
    const frameNudge = buildNudgeAction(
      page(),
      { frameIds: ["f1"], layerIds: [], activeFrameId: "f1" },
      5,
      -3,
    );
    expect(frameNudge?.redo).toEqual({
      kind: "layout",
      frames: [{ frameId: "f1", x: 15, y: 17 }],
    });
    expect(frameNudge?.undo).toEqual({
      kind: "layout",
      frames: [{ frameId: "f1", x: 10, y: 20 }],
    });
    const layerNudge = buildNudgeAction(
      page(),
      { frameIds: [], layerIds: ["a"], activeFrameId: "f1" },
      4,
      0,
    );
    expect(layerNudge?.redo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        {
          op: "set_styles",
          layerId: "a",
          styles: { transform: "translate(4px, 0px) rotate(2deg)" },
        },
      ],
    });
    expect(layerNudge?.undo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        {
          op: "set_styles",
          layerId: "a",
          styles: { transform: "rotate(2deg)" },
        },
      ],
    });
  });

  it("builds text edit actions with inverse text", () => {
    const action = buildTextEditAction(frame(), "t", "Updated");
    expect(action?.redo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [{ op: "set_text", layerId: "t", text: "Updated" }],
    });
    expect(action?.undo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [{ op: "set_text", layerId: "t", text: "Title" }],
    });
    expect(buildTextEditAction(frame(), "t", "Title")).toBeNull();
    expect(buildTextEditAction(frame(), "a", "nope")).toBeNull();
  });

  it("runs delete, duplicate, copy, paste and select-all through the context", async () => {
    const { ctx, executed, selections } = makeContext();
    await runCanvasCommand("delete", ctx);
    expect(executed).toHaveLength(1);
    expect(executed[0].label).toBe("Delete layer");

    await runCanvasCommand("duplicate", ctx);
    expect(executed).toHaveLength(2);
    expect(executed[1].label).toBe("Duplicate layer");

    const copyCtx = makeContext();
    await runCanvasCommand("copy", copyCtx.ctx);
    expect(copyCtx.clipboardText.value).toContain("vibegrid-canvas-clipboard");
    await runCanvasCommand("paste", copyCtx.ctx);
    expect(copyCtx.executed).toHaveLength(1);
    expect(copyCtx.executed[0].label).toBe("Paste layers");

    const selectCtx = makeContext({
      selection: { frameIds: [], layerIds: [], activeFrameId: "f1" },
    });
    await runCanvasCommand("select-all", selectCtx.ctx);
    expect(selectCtx.selections[0]).toEqual({
      frameIds: ["f1"],
      layerIds: [],
      activeFrameId: "f1",
    });

    const layerSelectCtx = makeContext({
      selection: { frameIds: [], layerIds: ["a"], activeFrameId: "f1" },
    });
    await runCanvasCommand("select-all", layerSelectCtx.ctx);
    expect(layerSelectCtx.selections[0]).toMatchObject({
      layerIds: ["a", "c", "t", "b"],
    });
    expect(selections).toEqual([]);
  });

  it("deletes selected frames with a restore-based undo", async () => {
    const { ctx, executed } = makeContext({
      page: page([frame(), frame({ id: "f2", x: 400 })]),
      selection: { frameIds: ["f2"], layerIds: [] },
    });
    await runCanvasCommand("delete", ctx);
    expect(executed[0]).toMatchObject({
      label: "Delete frame",
      redo: { kind: "frames", removeFrameIds: ["f2"] },
      selectionAfter: { frameIds: [], activeFrameId: "f1" },
    });
    const undo = executed[0].undo;
    expect(undo.kind === "frames" && undo.frames?.[0].id).toBe("f2");
  });

  it("delegates undo/redo/zoom/tool commands and reports state", async () => {
    const { ctx, tools } = makeContext();
    await runCanvasCommand("undo", ctx);
    await runCanvasCommand("redo", ctx);
    await runCanvasCommand("zoom-in", ctx);
    await runCanvasCommand("tool-rect", ctx);
    expect(ctx.undo).toHaveBeenCalledTimes(1);
    expect(ctx.redo).toHaveBeenCalledTimes(1);
    expect(ctx.zoomIn).toHaveBeenCalledTimes(1);
    expect(tools).toEqual(["rect"]);
    const state = canvasCommandState({
      selection: { frameIds: ["f1"], layerIds: [] },
      history: createCanvasHistory(),
      page: page(),
    });
    expect(state).toEqual({
      canUndo: false,
      canRedo: false,
      canDelete: true,
      canDuplicate: true,
      canCopy: true,
      canCut: true,
      canPaste: true,
    });
  });

  it("keeps plain rich text edits as set_text and batches formatted edits", () => {
    const base = emptyRichTextFormat();
    const plain = buildRichTextEditAction(
      frame(),
      "c",
      [{ ...base, text: "New title" }],
      base,
      () => "new",
    );
    expect(plain?.redo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [{ op: "set_text", layerId: "t", text: "New title" }],
    });
    expect(plain?.undo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [{ op: "set_text", layerId: "t", text: "Title" }],
    });
    expect(plain?.selectionAfter).toEqual({
      frameIds: [],
      layerIds: ["t"],
      activeFrameId: "f1",
    });

    let counter = 0;
    const formatted = buildRichTextEditAction(
      frame(),
      "c",
      [
        { ...base, text: "New " },
        { ...base, bold: true, text: "title" },
      ],
      base,
      () => `gen-${(counter += 1)}`,
    );
    expect(formatted?.redo.kind).toBe("layer_edits");
    const redo = formatted?.redo.kind === "layer_edits" ? formatted.redo.operations : [];
    expect(redo[0]).toEqual({ op: "delete", layerId: "t" });
    expect(redo[1]).toMatchObject({ op: "insert_layers", parentId: "c", beforeId: null });
    expect(formatted?.selectionAfter).toEqual({
      frameIds: [],
      layerIds: ["c"],
      activeFrameId: "f1",
    });
    const undo = formatted?.undo.kind === "layer_edits" ? formatted.undo.operations : [];
    expect(undo.filter((operation) => operation.op === "delete")).toHaveLength(2);
    expect(undo[undo.length - 1]).toMatchObject({
      op: "insert_layers",
      parentId: "c",
    });
  });

  it("clears rich text with set_text and returns null for unchanged or empty blocks", () => {
    const base = emptyRichTextFormat();
    const cleared = buildRichTextEditAction(frame(), "c", [], base, () => "gen");
    expect(cleared?.redo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [{ op: "set_text", layerId: "t", text: "" }],
    });
    expect(
      buildRichTextEditAction(frame(), "c", [{ ...base, text: "Title" }], base, () => "gen"),
    ).toBeNull();
    expect(buildRichTextEditAction(frame(), "b", [], base, () => "gen")).toBeNull();
    expect(buildRichTextEditAction(frame(), "missing", [], base, () => "gen")).toBeNull();
  });

  it("builds multi-layer style edits with inverse patches", () => {
    const action = buildStyleEditsAction(
      frame(),
      new Map([
        [
          "a",
          {
            "background-color": "#ffffff",
            transform: "rotate(2deg)",
            color: null,
          },
        ],
        ["missing", { color: "#000000" }],
      ]),
    );
    expect(action?.redo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        {
          op: "set_styles",
          layerId: "a",
          styles: { "background-color": "#ffffff" },
        },
      ],
    });
    expect(action?.undo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        {
          op: "set_styles",
          layerId: "a",
          styles: { "background-color": null },
        },
      ],
    });
    expect(
      buildStyleEditsAction(frame(), new Map([["a", { transform: "rotate(2deg)" }]])),
    ).toBeNull();
    expect(buildStyleEditsAction(frame(), new Map([["missing", { color: "red" }]]))).toBeNull();
  });

  it("builds frame-root style edits through set_frame_styles", () => {
    const action = buildFrameStyleEditAction(frame({ style: "background-color: #000000" }), {
      "background-color": "#111111",
      color: null,
      opacity: "0.5",
    });
    expect(action?.redo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        {
          op: "set_frame_styles",
          styles: { "background-color": "#111111", opacity: "0.5" },
        },
      ],
    });
    expect(action?.undo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        {
          op: "set_frame_styles",
          styles: { "background-color": "#000000", opacity: null },
        },
      ],
    });
    expect(
      buildFrameStyleEditAction(frame({ style: "background-color: #000000" }), {
        "background-color": "#000000",
      }),
    ).toBeNull();
  });

  it("renames and hides layers through set_attributes with an inverse", () => {
    const rename = buildLayerAttributeAction(frame(), "c", {
      "data-name": "Headline",
    });
    expect(rename?.redo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        {
          op: "set_attributes",
          layerId: "c",
          attributes: { "data-name": "Headline" },
        },
      ],
    });
    expect(rename?.undo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        {
          op: "set_attributes",
          layerId: "c",
          attributes: { "data-name": null },
        },
      ],
    });

    const hide = buildLayerAttributeAction(frame(), "a", { hidden: "" });
    expect(hide?.redo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [{ op: "set_attributes", layerId: "a", attributes: { hidden: "" } }],
    });
    expect(hide?.undo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [{ op: "set_attributes", layerId: "a", attributes: { hidden: null } }],
    });

    const hiddenFrame = frame({
      layers: {
        roots: ["a"],
        nodes: [
          {
            type: "element",
            id: "a",
            tag: "div",
            attributes: { hidden: "", "data-name": "Hero" },
            children: [],
          },
        ],
      },
    });
    const show = buildLayerAttributeAction(hiddenFrame, "a", { hidden: null });
    expect(show?.undo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [{ op: "set_attributes", layerId: "a", attributes: { hidden: "" } }],
    });
    const clearName = buildLayerAttributeAction(hiddenFrame, "a", {
      "data-name": null,
    });
    expect(clearName?.undo).toEqual({
      kind: "layer_edits",
      frameId: "f1",
      operations: [
        { op: "set_attributes", layerId: "a", attributes: { "data-name": "Hero" } },
      ],
    });
    // Text layers have no attributes and unchanged values produce no action.
    expect(
      buildLayerAttributeAction(frame(), "t", { "data-name": "Title" }),
    ).toBeNull();
    expect(
      buildLayerAttributeAction(hiddenFrame, "a", { "data-name": "Hero" }),
    ).toBeNull();
    expect(
      buildLayerAttributeAction(hiddenFrame, "a", { hidden: "" }),
    ).toBeNull();
  });

  it("toggles frame hidden, locked and title through layout with an inverse", () => {
    const frames = [
      frame(),
      frame({ id: "f2", hidden: true, locked: true, title: "Mobile" }),
    ];
    const action = buildLayoutAction(frames, [
      { frameId: "f1", hidden: true, locked: true },
      { frameId: "f2", hidden: false, locked: false, title: "Desktop" },
    ]);
    expect(action?.redo).toEqual({
      kind: "layout",
      frames: [
        { frameId: "f1", hidden: true, locked: true },
        { frameId: "f2", hidden: false, locked: false, title: "Desktop" },
      ],
    });
    expect(action?.undo).toEqual({
      kind: "layout",
      frames: [
        { frameId: "f1", hidden: false, locked: false },
        { frameId: "f2", hidden: true, locked: true, title: "Mobile" },
      ],
    });
    expect(buildLayoutAction(frames, [{ frameId: "missing", hidden: true }])).toBeNull();
    expect(buildLayoutAction(frames, [])).toBeNull();
  });

  it("pastes on top and to replace at the requested position", async () => {
    const onTop = makeContext({
      selection: { frameIds: [], layerIds: ["a"], activeFrameId: "f1" },
    });
    await runCanvasCommand("copy", onTop.ctx);
    await runCanvasCommand("paste-on-top", onTop.ctx);
    expect(onTop.executed[0].label).toBe("Paste on top");
    const topRedo = onTop.executed[0].redo;
    expect(topRedo.kind).toBe("layer_edits");
    if (topRedo.kind === "layer_edits") {
      expect(topRedo.operations[0]).toMatchObject({
        op: "insert_layers",
        parentId: null,
        beforeId: null,
      });
    }

    const replace = makeContext({
      selection: { frameIds: [], layerIds: ["a"], activeFrameId: "f1" },
    });
    await runCanvasCommand("copy", replace.ctx);
    await runCanvasCommand("paste-replace", replace.ctx);
    expect(replace.executed[0].label).toBe("Paste to replace");
    const replaceRedo = replace.executed[0].redo;
    if (replaceRedo.kind === "layer_edits") {
      expect(replaceRedo.operations[0]).toEqual({ op: "delete", layerId: "a" });
      expect(replaceRedo.operations[1]).toMatchObject({
        op: "insert_layers",
        parentId: null,
        beforeId: "b",
      });
    }
  });

  it("pastes HTML and SVG through the insertHtml hook", async () => {
    const insertHtml = vi.fn(async () => {});
    const html = makeContext({
      clipboard: { readText: async () => '<div style="color: red">Hi</div>', writeText: async () => {} },
      insertHtml,
    });
    await runCanvasCommand("paste", html.ctx);
    expect(insertHtml).toHaveBeenCalledWith('<div style="color: red">Hi</div>', "default");

    const svg = makeContext({
      clipboard: {
        readText: async () => "<svg xmlns='http://www.w3.org/2000/svg'><rect/></svg>",
        writeText: async () => {},
      },
      insertHtml,
    });
    await runCanvasCommand("paste-replace", svg.ctx);
    expect(insertHtml).toHaveBeenLastCalledWith(
      "<svg xmlns='http://www.w3.org/2000/svg'><rect/></svg>",
      "replace",
    );

    const plain = makeContext({
      clipboard: { readText: async () => "just words", writeText: async () => {} },
      insertHtml,
    });
    await runCanvasCommand("paste", plain.ctx);
    expect(plain.executed[0].label).toBe("Paste text");
  });

  it("ungroups a container into its parent", async () => {
    const { ctx, executed } = makeContext({
      selection: { frameIds: [], layerIds: ["a"], activeFrameId: "f1" },
    });
    await runCanvasCommand("ungroup", ctx);
    expect(executed[0].label).toBe("Ungroup");
    const redo = executed[0].redo;
    if (redo.kind === "layer_edits") {
      expect(redo.operations[0]).toEqual({
        op: "move",
        layerId: "c",
        parentId: null,
        beforeId: "a",
      });
      expect(redo.operations[1]).toEqual({ op: "delete", layerId: "a" });
    }
    expect(executed[0].selectionAfter.layerIds).toEqual(["c"]);
  });

  it("keeps an inline SVG whole for select, paste and ungroup", async () => {
    const svgTree: DesignLayerTree = {
      roots: ["card"],
      nodes: [
        {
          type: "element",
          id: "card",
          tag: "div",
          attributes: {},
          children: ["icon", "label"],
        },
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
        { type: "text", id: "label", text: "Go" },
      ],
    };
    const svgPage = page([frame({ layers: svgTree })]);

    // Enter on the SVG selects nothing (its shapes are not layers).
    const childrenCtx = makeContext({
      page: svgPage,
      selection: { frameIds: [], layerIds: ["icon"], activeFrameId: "f1" },
    });
    await runCanvasCommand("select-children", childrenCtx.ctx);
    expect(childrenCtx.selections).toEqual([]);

    // Selecting children of the parent skips the SVG's inner shape.
    const parentChildren = makeContext({
      page: svgPage,
      selection: { frameIds: [], layerIds: ["card"], activeFrameId: "f1" },
    });
    await runCanvasCommand("select-children", parentChildren.ctx);
    expect(parentChildren.selections[0]).toMatchObject({
      layerIds: ["icon", "label"],
    });

    // Shift+Enter on the SVG selects its parent container.
    const parentCtx = makeContext({
      page: svgPage,
      selection: { frameIds: [], layerIds: ["icon"], activeFrameId: "f1" },
    });
    await runCanvasCommand("select-parent", parentCtx.ctx);
    expect(parentCtx.selections[0]).toMatchObject({ layerIds: ["card"] });

    // Ungroup leaves the SVG whole.
    const ungroupCtx = makeContext({
      page: svgPage,
      selection: { frameIds: [], layerIds: ["icon"], activeFrameId: "f1" },
    });
    await runCanvasCommand("ungroup", ungroupCtx.ctx);
    expect(ungroupCtx.executed).toHaveLength(0);

    // Pasting with the SVG selected adds a sibling instead of nesting inside it.
    const payload = serializeCanvasClipboard({
      layers: {
        roots: ["p"],
        nodes: [{ type: "element", id: "p", tag: "div", attributes: {}, children: [] }],
      },
    });
    const pasteCtx = makeContext({
      page: svgPage,
      selection: { frameIds: [], layerIds: ["icon"], activeFrameId: "f1" },
      clipboard: {
        readText: async () => payload,
        writeText: async () => {},
      },
    });
    await runCanvasCommand("paste", pasteCtx.ctx);
    const redo = pasteCtx.executed[0]?.redo;
    expect(redo?.kind).toBe("layer_edits");
    if (redo?.kind === "layer_edits") {
      expect(redo.operations[0]).toMatchObject({
        op: "insert_layers",
        parentId: "card",
      });
    }
  });

  it("wraps, adds and removes flex layout", async () => {
    const wrapped = makeContext({
      selection: { frameIds: [], layerIds: ["a", "b"], activeFrameId: "f1" },
      layerRects: [
        { frameId: "f1", layerId: "a", rect: { x: 20, y: 30, width: 100, height: 40 } },
        { frameId: "f1", layerId: "b", rect: { x: 140, y: 30, width: 80, height: 40 } },
      ],
    });
    await runCanvasCommand("wrap-flex", wrapped.ctx);
    expect(wrapped.executed[0].label).toBe("Wrap in flex");
    const wrapRedo = wrapped.executed[0].redo;
    if (wrapRedo.kind === "layer_edits") {
      const insert = wrapRedo.operations[0];
      expect(insert.op).toBe("insert_layers");
      if (insert.op === "insert_layers") {
        const container = insert.layers.nodes[0];
        expect(container.type === "element" && container.attributes?.style).toContain(
          "display: flex",
        );
      }
      expect(wrapRedo.operations.slice(1)).toEqual([
        { op: "move", layerId: "a", parentId: "new-1", beforeId: null },
        { op: "move", layerId: "b", parentId: "new-1", beforeId: null },
      ]);
    }

    const addFlex = makeContext({
      selection: { frameIds: [], layerIds: ["b"], activeFrameId: "f1" },
    });
    await runCanvasCommand("add-flex", addFlex.ctx);
    expect(addFlex.executed[0].label).toBe("Add flex");
    expect(addFlex.executed[0].redo).toMatchObject({
      kind: "layer_edits",
      operations: [
        {
          op: "set_styles",
          layerId: "b",
          styles: { display: "flex", "flex-direction": "row" },
        },
      ],
    });

    const flexFrame = frame({
      layers: {
        roots: ["a"],
        nodes: [
          {
            type: "element",
            id: "a",
            tag: "div",
            attributes: { style: "display: flex; gap: 12px; padding: 8px" },
            children: [],
          },
        ],
      },
    });
    const removeFlex = makeContext({
      page: page([flexFrame]),
      selection: { frameIds: [], layerIds: ["a"], activeFrameId: "f1" },
    });
    await runCanvasCommand("remove-flex", removeFlex.ctx);
    expect(removeFlex.executed[0].label).toBe("Remove flex");
    expect(removeFlex.executed[0].redo).toMatchObject({
      kind: "layer_edits",
      operations: [
        { op: "set_styles", layerId: "a", styles: { display: null, gap: null } },
      ],
    });
  });

  it("frames the selection and resizes to hug or fill", async () => {
    const framed = makeContext({
      selection: { frameIds: [], layerIds: ["a"], activeFrameId: "f1" },
      layerRects: [
        { frameId: "f1", layerId: "a", rect: { x: 30, y: 50, width: 100, height: 40 } },
      ],
    });
    await runCanvasCommand("frame-selection", framed.ctx);
    expect(framed.executed[0].label).toBe("Frame selection");
    const redo = framed.executed[0].redo;
    expect(redo.kind).toBe("batch");
    if (redo.kind === "batch") {
      const frames = redo.actions[0];
      expect(frames.kind).toBe("frames");
      if (frames.kind === "frames") {
        expect(frames.frames?.[0]).toMatchObject({
          x: 30,
          y: 50,
          width: 100,
          height: 40,
          title: "Frame 2",
        });
      }
      expect(redo.actions[1]).toMatchObject({
        kind: "layer_edits",
        operations: [{ op: "delete", layerId: "a" }],
      });
    }

    const hug = makeContext({
      selection: { frameIds: [], layerIds: ["b"], activeFrameId: "f1" },
    });
    await runCanvasCommand("hug-content", hug.ctx);
    expect(hug.executed[0].label).toBe("Hug content");
    expect(hug.executed[0].redo).toMatchObject({
      kind: "layer_edits",
      operations: [
        {
          op: "set_styles",
          layerId: "b",
          styles: { width: "fit-content", height: "fit-content" },
        },
      ],
    });

    const fill = makeContext({
      selection: { frameIds: [], layerIds: ["b"], activeFrameId: "f1" },
    });
    await runCanvasCommand("fill-parent", fill.ctx);
    expect(fill.executed[0].label).toBe("Fill parent");
    expect(fill.executed[0].redo).toMatchObject({
      kind: "layer_edits",
      operations: [
        { op: "set_styles", layerId: "b", styles: { width: "100%", height: "100%" } },
      ],
    });
  });

  it("adjusts text alignment, size, weight and formats", async () => {
    const align = makeContext({
      selection: { frameIds: [], layerIds: ["t"], activeFrameId: "f1" },
    });
    await runCanvasCommand("text-align-center", align.ctx);
    expect(align.executed[0].label).toBe("Adjust text");
    expect(align.executed[0].redo).toMatchObject({
      kind: "layer_edits",
      operations: [
        { op: "set_styles", layerId: "c", styles: { "text-align": "center" } },
      ],
    });

    const size = makeContext({
      selection: { frameIds: [], layerIds: ["t"], activeFrameId: "f1" },
    });
    await runCanvasCommand("text-size-up", size.ctx);
    expect(size.executed[0].redo).toMatchObject({
      kind: "layer_edits",
      operations: [
        { op: "set_styles", layerId: "c", styles: { "font-size": "17px" } },
      ],
    });

    const weight = makeContext({
      selection: { frameIds: [], layerIds: ["t"], activeFrameId: "f1" },
    });
    await runCanvasCommand("text-weight-up", weight.ctx);
    expect(weight.executed[0].redo).toMatchObject({
      kind: "layer_edits",
      operations: [{ op: "set_styles", layerId: "c", styles: { "font-weight": "500" } }],
    });

    const bold = makeContext({
      selection: { frameIds: [], layerIds: ["t"], activeFrameId: "f1" },
    });
    await runCanvasCommand("text-bold", bold.ctx);
    expect(bold.executed[0].label).toBe("Adjust text");
    const redo = bold.executed[0].redo;
    expect(redo.kind).toBe("layer_edits");
    if (redo.kind === "layer_edits") {
      expect(redo.operations[0]).toEqual({ op: "delete", layerId: "t" });
      expect(redo.operations[1]).toMatchObject({
        op: "insert_layers",
        parentId: "c",
      });
    }
  });

  it("copies and pastes layer styles between layers", async () => {
    resetCopiedCanvasStyles();
    const copyCtx = makeContext({
      selection: { frameIds: [], layerIds: ["a"], activeFrameId: "f1" },
    });
    await runCanvasCommand("copy-styles", copyCtx.ctx);
    expect(canPasteCanvasStyles()).toBe(true);
    const pasteCtx = makeContext({
      selection: { frameIds: [], layerIds: ["b"], activeFrameId: "f1" },
    });
    await runCanvasCommand("paste-styles", pasteCtx.ctx);
    expect(pasteCtx.executed[0]).toMatchObject({
      redo: {
        kind: "layer_edits",
        operations: [
          {
            op: "set_styles",
            layerId: "b",
            styles: { transform: "rotate(2deg)" },
          },
        ],
      },
    });
    resetCopiedCanvasStyles();
  });

  it("calls the library hook", async () => {
    const openLibrary = vi.fn();
    const { ctx } = makeContext({ openLibrary });
    await runCanvasCommand("library", ctx);
    expect(openLibrary).toHaveBeenCalledTimes(1);
  });
});
