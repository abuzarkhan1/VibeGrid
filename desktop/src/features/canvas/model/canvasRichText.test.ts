import { describe, expect, it } from "vitest";
import {
  applyRichTextStyle,
  applyRichTextTextChange,
  buildRichTextOperations,
  extractLayerSubtrees,
  flattenRichText,
  frameRichTextInfo,
  isPlainRichText,
  plainTextFromRuns,
  replaceRichTextRange,
  richTextBlockIdForLayer,
  richTextFormatAt,
  richTextRangeState,
  richTextRunsEqual,
  richTextSpanStyle,
  richTextToLayerTree,
  toggleRichTextFormat,
  type RichTextRun,
} from "./canvasRichText";
import { applyLayerEditsOptimistic } from "./canvasWorkCache";
import { findLayer } from "./canvasSelection";
import type { CanvasWork, DesignFrame, DesignLayerTree } from "./types";

const tree: DesignLayerTree = {
  roots: ["block"],
  nodes: [
    {
      type: "element",
      id: "block",
      tag: "p",
      attributes: { style: "font-size: 16px; color: #111111" },
      children: ["t1", "strong", "t2", "em"],
    },
    { type: "text", id: "t1", text: "Hello " },
    { type: "element", id: "strong", tag: "strong", attributes: {}, children: ["t3"] },
    { type: "text", id: "t3", text: "bold" },
    { type: "text", id: "t2", text: " and " },
    {
      type: "element",
      id: "em",
      tag: "em",
      attributes: { style: "color: #ff0000" },
      children: ["t4"],
    },
    { type: "text", id: "t4", text: "red" },
  ],
};

function frameWith(treeValue: DesignLayerTree): DesignFrame {
  return {
    id: "frame-1",
    title: "Rich",
    x: 0,
    y: 0,
    width: 320,
    height: 200,
    revision: 1,
    layers: treeValue,
  };
}

function workWith(frame: DesignFrame): CanvasWork {
  return {
    version: 1,
    kind: "work",
    id: "work-1",
    title: "Work",
    createdAt: 1,
    updatedAt: 1,
    pages: [
      {
        id: "page-1",
        title: "Page 1",
        viewport: { x: 0, y: 0, zoom: 1 },
        comments: [],
        frames: [frame],
      },
    ],
  };
}

function idFactory(prefix = "new") {
  let counter = 0;
  return () => `${prefix}-${(counter += 1)}`;
}

describe("flattenRichText", () => {
  it("resolves block ids from text or element layers", () => {
    expect(richTextBlockIdForLayer(tree, "t3")).toBe("strong");
    expect(richTextBlockIdForLayer(tree, "strong")).toBe("strong");
    expect(richTextBlockIdForLayer(tree, "block")).toBe("block");
    expect(richTextBlockIdForLayer(tree, "missing")).toBeNull();
  });

  it("flattens nested inline formatting into runs", () => {
    const info = flattenRichText(tree, "block");
    expect(info).not.toBeNull();
    expect(info!.blockId).toBe("block");
    expect(info!.text).toBe("Hello bold and red");
    expect(info!.layerIds).toEqual(["t1", "t3", "t2", "t4"]);
    expect(info!.base).toMatchObject({
      bold: false,
      italic: false,
      underline: false,
      strike: false,
      color: "#111111",
      fontSize: "16px",
    });
    expect(info!.runs).toHaveLength(4);
    expect(info!.runs[0]).toMatchObject({ text: "Hello ", bold: false, italic: false, color: "#111111" });
    expect(info!.runs[1]).toMatchObject({ text: "bold", bold: true, italic: false });
    expect(info!.runs[2]).toMatchObject({ text: " and ", bold: false });
    expect(info!.runs[3]).toMatchObject({ text: "red", italic: true, color: "#ff0000" });
  });

  it("reads inline style declarations and tag formats", () => {
    const styled: DesignLayerTree = {
      roots: ["p"],
      nodes: [
        { type: "element", id: "p", tag: "p", attributes: {}, children: ["s"] },
        {
          type: "element",
          id: "s",
          tag: "span",
          attributes: {
            style:
              "font-weight: 600; font-style: italic; text-decoration-line: underline line-through; letter-spacing: 1px",
          },
          children: ["t"],
        },
        { type: "text", id: "t", text: "Styled" },
      ],
    };
    const info = flattenRichText(styled, "p")!;
    expect(info.runs[0]).toMatchObject({
      text: "Styled",
      bold: true,
      italic: true,
      underline: true,
      strike: true,
    });
    expect(info.runs[0].extra).toEqual({ "letter-spacing": "1px" });
  });

  it("keeps unmodelled typography declarations through the rich-text rebuild", () => {
    const styled: DesignLayerTree = {
      roots: ["p"],
      nodes: [
        {
          type: "element",
          id: "p",
          tag: "p",
          attributes: { style: "letter-spacing: 0.02em" },
          children: ["s"],
        },
        {
          type: "element",
          id: "s",
          tag: "span",
          attributes: {
            style:
              "font-weight: 700; color: #2F6F4E; letter-spacing: 0.1em; line-height: 28px; text-transform: uppercase",
          },
          children: ["t"],
        },
        { type: "text", id: "t", text: "Speed" },
      ],
    };
    const info = flattenRichText(styled, "p")!;
    expect(info.base.extra).toEqual({ "letter-spacing": "0.02em" });
    expect(info.runs[0].extra).toEqual({
      "letter-spacing": "0.1em",
      "line-height": "28px",
      "text-transform": "uppercase",
    });
    const style = richTextSpanStyle(info.runs[0], info.base)!;
    expect(style).toContain("font-weight: 700");
    expect(style).toContain("color: #2F6F4E");
    expect(style).toContain("letter-spacing: 0.1em");
    expect(style).toContain("line-height: 28px");
    expect(style).toContain("text-transform: uppercase");
    expect(richTextSpanStyle({ ...info.base, extra: undefined }, info.base)).toBe(
      "letter-spacing: initial",
    );

    const built = richTextToLayerTree(info.runs, info.base, idFactory("ex"));
    const span = built.tree.nodes.find(
      (node) => node.type === "element" && node.id === built.rootIds[0],
    );
    expect(span?.type).toBe("element");
    if (span?.type === "element") {
      expect(span.attributes?.style).toContain("letter-spacing: 0.1em");
      expect(span.attributes?.style).toContain("line-height: 28px");
      expect(span.attributes?.style).toContain("text-transform: uppercase");
    }

    // A complex decoration stays verbatim instead of being reduced to a flag.
    const complex: DesignLayerTree = {
      roots: ["p"],
      nodes: [
        { type: "element", id: "p", tag: "p", attributes: {}, children: ["s"] },
        {
          type: "element",
          id: "s",
          tag: "span",
          attributes: { style: "text-decoration: underline dotted #ff0000" },
          children: ["t"],
        },
        { type: "text", id: "t", text: "Dotted" },
      ],
    };
    const complexInfo = flattenRichText(complex, "p")!;
    expect(complexInfo.runs[0].underline).toBe(false);
    expect(complexInfo.runs[0].extra).toEqual({
      "text-decoration": "underline dotted #ff0000",
    });
    expect(richTextSpanStyle(complexInfo.runs[0], complexInfo.base)).toBe(
      "text-decoration: underline dotted #ff0000",
    );
  });

  it("returns null for missing layers and plain-text detection works", () => {
    expect(flattenRichText(tree, "missing")).toBeNull();
    const plainTree: DesignLayerTree = {
      roots: ["p"],
      nodes: [
        { type: "element", id: "p", tag: "p", attributes: {}, children: ["t"] },
        { type: "text", id: "t", text: "Plain" },
      ],
    };
    const plain = flattenRichText(plainTree, "p")!;
    expect(isPlainRichText(plain.runs, plain.base)).toBe(true);
    expect(isPlainRichText(flattenRichText(tree, "block")!.runs)).toBe(false);
  });
});

describe("range state and toggles", () => {
  const runs = flattenRichText(tree, "block")!.runs;

  it("aggregates formatting across a range", () => {
    expect(richTextRangeState(runs, 0, 5)).toMatchObject({
      bold: false,
      italic: false,
      color: "#111111",
      fontSize: "16px",
    });
    expect(richTextRangeState(runs, 6, 10)).toMatchObject({
      bold: true,
      italic: false,
      color: "#111111",
    });
    expect(richTextRangeState(runs, 15, 18)).toMatchObject({
      bold: false,
      italic: true,
      color: "#ff0000",
    });
    expect(richTextRangeState(runs, 0, 10)).toMatchObject({
      bold: "mixed",
      color: "#111111",
    });
    expect(richTextRangeState(runs, 4, 4)).toBeNull();
  });

  it("toggles bold on and off over a range", () => {
    const disabled = toggleRichTextFormat(runs, 6, 10, "bold");
    expect(disabled.map((run) => run.text).join("")).toBe("Hello bold and red");
    expect(plainTextFromRuns(disabled)).toBe("Hello bold and red");
    // The un-bolded run merges with the surrounding plain runs.
    expect(disabled).toHaveLength(2);
    expect(disabled[0]).toMatchObject({ text: "Hello bold and ", bold: false });
    expect(disabled[1]).toMatchObject({ text: "red", italic: true });

    const enabled = toggleRichTextFormat(runs, 0, 6, "bold");
    expect(enabled[0]).toMatchObject({ text: "Hello bold", bold: true });

    // Mixed range becomes fully enabled.
    const mixed = toggleRichTextFormat(runs, 3, 8, "underline");
    expect(mixed.find((run) => run.text === "lo ")?.underline).toBe(true);
    expect(mixed.find((run) => run.text === "bo")?.underline).toBe(true);
  });

  it("applies and clears style fields on a range", () => {
    const recolored = applyRichTextStyle(runs, 6, 10, { color: "#00ff00", fontSize: "20px" });
    expect(recolored.find((run) => run.text === "bold")).toMatchObject({
      color: "#00ff00",
      fontSize: "20px",
      bold: true,
    });
    const cleared = applyRichTextStyle(recolored, 6, 10, { color: "" });
    expect(cleared.find((run) => run.text === "bold")?.color).toBeUndefined();
    expect(cleared.find((run) => run.text === "bold")?.fontSize).toBe("20px");
    const clearedSize = applyRichTextStyle(recolored, 6, 10, { fontSize: undefined });
    expect(clearedSize.find((run) => run.text === "bold")?.fontSize).toBeUndefined();
  });
});

describe("text replacement", () => {
  const runs = flattenRichText(tree, "block")!.runs;

  it("keeps the formatting of the run at the replaced range", () => {
    const replaced = replaceRichTextRange(runs, 6, 10, "stronger");
    expect(plainTextFromRuns(replaced)).toBe("Hello stronger and red");
    expect(replaced.find((run) => run.text === "stronger")).toMatchObject({ bold: true });
  });

  it("diffs a textarea edit and keeps surrounding styles", () => {
    const typed = applyRichTextTextChange(runs, "Hello bold! and red");
    expect(plainTextFromRuns(typed)).toBe("Hello bold! and red");
    expect(typed.find((run) => run.text.includes("bold!"))?.bold).toBe(true);

    const deleted = applyRichTextTextChange(runs, "Hello and red");
    expect(plainTextFromRuns(deleted)).toBe("Hello and red");
    const deletedAll = applyRichTextTextChange(runs, "");
    expect(deletedAll).toEqual([]);
  });

  it("inserts into the middle of a formatted run", () => {
    const boldOnly: RichTextRun[] = [
      { bold: true, italic: false, underline: false, strike: false, text: "abc" },
    ];
    const edited = applyRichTextTextChange(boldOnly, "abXc");
    expect(plainTextFromRuns(edited)).toBe("abXc");
    expect(edited.every((run) => run.bold)).toBe(true);
  });
});

describe("run to layer tree conversion", () => {
  const info = flattenRichText(tree, "block")!;

  it("emits style declarations only for differences from the base", () => {
    expect(richTextSpanStyle(info.base, info.base)).toBeNull();
    expect(
      richTextSpanStyle({ ...info.base, bold: true }, info.base),
    ).toBe("font-weight: 700");
    expect(
      richTextSpanStyle(
        { ...info.base, italic: true, underline: true, strike: true },
        info.base,
      ),
    ).toBe("font-style: italic; text-decoration-line: underline line-through");
    expect(
      richTextSpanStyle({ ...info.base, color: "#ff0000" }, info.base),
    ).toBe("color: #ff0000");
  });

  it("builds text layers for plain runs and span wrappers for styled runs", () => {
    const runs: RichTextRun[] = [
      { bold: false, italic: false, underline: false, strike: false, text: "Plain " },
      { bold: true, italic: false, underline: false, strike: false, text: "bold" },
    ];
    const base = { bold: false, italic: false, underline: false, strike: false };
    const built = richTextToLayerTree(runs, base, idFactory("rt"));
    expect(built.tree.roots).toEqual(["rt-1", "rt-2"]);
    expect(built.tree.nodes).toEqual([
      { type: "text", id: "rt-1", text: "Plain " },
      {
        type: "element",
        id: "rt-2",
        tag: "span",
        attributes: { style: "font-weight: 700" },
        children: ["rt-3"],
      },
      { type: "text", id: "rt-3", text: "bold" },
    ]);
  });

  it("extracts ordered subtrees", () => {
    const extracted = extractLayerSubtrees(tree, ["em", "t1"]);
    expect(extracted.roots).toEqual(["em", "t1"]);
    expect(extracted.nodes.map((node) => node.id)).toEqual(["t1", "em", "t4"]);
  });
});

describe("buildRichTextOperations", () => {
  it("replaces inline children in one batch and inverts cleanly", () => {
    const info = flattenRichText(tree, "block")!;
    const nextRuns = toggleRichTextFormat(info.runs, 6, 10, "bold");
    const ops = buildRichTextOperations(
      tree,
      info.blockId,
      nextRuns,
      info.base,
      idFactory("rt"),
    );
    expect(ops).not.toBeNull();
    expect(ops!.redo.map((edit) => edit.op)).toEqual([
      "delete",
      "delete",
      "delete",
      "delete",
      "insert_layers",
    ]);
    const insert = ops!.redo[4];
    expect(insert).toMatchObject({ op: "insert_layers", parentId: "block", beforeId: null });
    expect(ops!.rootIds).toHaveLength(2);
    expect(ops!.undo.map((edit) => edit.op)).toEqual([
      "delete",
      "delete",
      "insert_layers",
    ]);

    // Optimistic application mirrors what the Rust edit layer does.
    const work = workWith(frameWith(tree));
    const applied = applyLayerEditsOptimistic(work, "page-1", "frame-1", ops!.redo);
    expect(applied.applied).toBe(true);
    const frameAfter = applied.work.pages[0].frames[0];
    const blockAfter = findLayer(frameAfter.layers, "block");
    expect(blockAfter?.type).toBe("element");
    if (blockAfter?.type === "element") {
      expect(blockAfter.children).toEqual(ops!.rootIds);
    }
    const infoAfter = frameRichTextInfo(frameAfter, "block")!;
    expect(infoAfter.text).toBe("Hello bold and red");
    expect(infoAfter.runs[0]).toMatchObject({ text: "Hello bold and ", bold: false });
    expect(infoAfter.runs.find((run) => run.text === "red")?.italic).toBe(true);

    const undone = applyLayerEditsOptimistic(applied.work, "page-1", "frame-1", ops!.undo);
    expect(undone.applied).toBe(true);
    const frameUndone = undone.work.pages[0].frames[0];
    const blockUndone = findLayer(frameUndone.layers, "block");
    if (blockUndone?.type === "element") {
      expect(blockUndone.children).toEqual(["t1", "strong", "t2", "em"]);
    }
    expect(frameRichTextInfo(frameUndone, "block")!.text).toBe("Hello bold and red");
    expect(frameRichTextInfo(frameUndone, "block")!.runs.find((run) => run.text === "bold")?.bold).toBe(
      true,
    );
  });

  it("returns null when the block is missing or the runs are empty", () => {
    const info = flattenRichText(tree, "block")!;
    expect(buildRichTextOperations(tree, "missing", info.runs, info.base, idFactory())).toBeNull();
    expect(buildRichTextOperations(tree, "block", [], info.base, idFactory())).toBeNull();
  });

  it("resolves formatting at an offset and compares run lists", () => {
    const base = { bold: false, italic: false, underline: false, strike: false };
    const runs: RichTextRun[] = [
      { ...base, text: "Hello " },
      { ...base, text: "bold", bold: true },
      { ...base, text: " end", italic: true },
    ];
    expect(richTextFormatAt(runs, 0)).toMatchObject({ bold: false, italic: false });
    expect(richTextFormatAt(runs, 6)).toMatchObject({ bold: true });
    expect(richTextFormatAt(runs, 9)).toMatchObject({ bold: true });
    expect(richTextFormatAt(runs, 11)).toMatchObject({ italic: true });
    expect(richTextFormatAt(runs, 0)).not.toHaveProperty("text");
    expect(richTextFormatAt([], 0)).toBeNull();
    expect(richTextRunsEqual(runs, runs.map((run) => ({ ...run })))).toBe(true);
    expect(richTextRunsEqual(runs, runs.slice(0, 2))).toBe(false);
    expect(
      richTextRunsEqual(runs, [{ ...runs[0], bold: true }, runs[1], runs[2]]),
    ).toBe(false);
    expect(richTextRunsEqual([], [])).toBe(true);
  });
});
