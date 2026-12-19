import { parseInlineStyle } from "./canvasGestures";
import {
  findLayer,
  isInlineSvgLayer,
  isSelectionLayer,
  layerSubtreeIds,
} from "./canvasSelection";
import type {
  DesignFrame,
  DesignLayer,
  DesignLayerEdit,
  DesignLayerTree,
} from "./types";

export type RichTextFormatKey = "bold" | "italic" | "underline" | "strike";

export interface RichTextFormat {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  color?: string;
  fontSize?: string;
  fontFamily?: string;
  extra?: Record<string, string>;
}

export interface RichTextRun extends RichTextFormat {
  text: string;
}

export interface RichTextBlockInfo {
  blockId: string;
  base: RichTextFormat;
  runs: RichTextRun[];
  text: string;
  layerIds: string[];
}

export type RichTextValue<T> = T | "mixed";

export interface RichTextRangeState {
  bold: RichTextValue<boolean>;
  italic: RichTextValue<boolean>;
  underline: RichTextValue<boolean>;
  strike: RichTextValue<boolean>;
  color: RichTextValue<string | null>;
  fontSize: RichTextValue<string | null>;
  fontFamily: RichTextValue<string | null>;
}

export const RICH_TEXT_INLINE_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "cite",
  "code",
  "del",
  "em",
  "i",
  "ins",
  "kbd",
  "mark",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
  "var",
]);

export function emptyRichTextFormat(): RichTextFormat {
  return { bold: false, italic: false, underline: false, strike: false };
}

export function cloneRichTextFormat(format: RichTextFormat): RichTextFormat {
  return format.extra ? { ...format, extra: { ...format.extra } } : { ...format };
}

function sameExtraDeclarations(
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean {
  const left = a ?? {};
  const right = b ?? {};
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => left[key] === right[key]);
}

export function sameRichTextFormat(a: RichTextFormat, b: RichTextFormat): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.strike === b.strike &&
    (a.color ?? "") === (b.color ?? "") &&
    (a.fontSize ?? "") === (b.fontSize ?? "") &&
    (a.fontFamily ?? "") === (b.fontFamily ?? "") &&
    sameExtraDeclarations(a.extra, b.extra)
  );
}

const RICH_TEXT_EXTRA_PROPERTIES = new Set([
  "font",
  "letter-spacing",
  "line-height",
  "text-transform",
  "text-decoration-style",
  "text-decoration-color",
  "text-decoration-thickness",
  "text-decoration-skip-ink",
  "text-underline-offset",
  "text-underline-position",
  "-webkit-text-stroke",
  "-webkit-text-stroke-width",
  "-webkit-text-stroke-color",
  "paint-order",
]);

const SIMPLE_DECORATION_TOKENS = new Set(["none", "underline", "line-through"]);

function isSimpleDecoration(value: string): boolean {
  const tokens = value.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => SIMPLE_DECORATION_TOKENS.has(token));
}

function applyDeclarationFormat(format: RichTextFormat, style: string): RichTextFormat {
  const declarations = parseInlineStyle(style);
  const next: RichTextFormat = cloneRichTextFormat(format);
  const weight = declarations["font-weight"]?.toLowerCase();
  if (weight) {
    if (weight === "bold" || weight === "bolder") next.bold = true;
    else if (weight === "normal" || weight === "lighter") next.bold = false;
    else {
      const numeric = Number.parseFloat(weight);
      if (Number.isFinite(numeric)) next.bold = numeric >= 600;
    }
  }
  const fontStyle = declarations["font-style"]?.toLowerCase();
  if (fontStyle) {
    if (fontStyle === "italic" || fontStyle === "oblique") next.italic = true;
    else if (fontStyle === "normal") next.italic = false;
  }
  const decoration = declarations["text-decoration-line"] ?? declarations["text-decoration"];
  if (decoration && isSimpleDecoration(decoration)) {
    const lower = decoration.toLowerCase();
    if (lower.includes("none")) {
      next.underline = false;
      next.strike = false;
    } else {
      if (lower.includes("underline")) next.underline = true;
      if (lower.includes("line-through")) next.strike = true;
    }
  }
  if (declarations["color"]) next.color = declarations["color"];
  if (declarations["font-size"]) next.fontSize = declarations["font-size"];
  if (declarations["font-family"]) next.fontFamily = declarations["font-family"];
  for (const [property, value] of Object.entries(declarations)) {
    if (
      property === "font-weight" ||
      property === "font-style" ||
      property === "color" ||
      property === "font-size" ||
      property === "font-family"
    ) {
      continue;
    }
    const isDecoration = property === "text-decoration" || property === "text-decoration-line";
    if (isDecoration && isSimpleDecoration(value)) continue;
    if (!isDecoration && !RICH_TEXT_EXTRA_PROPERTIES.has(property)) continue;
    next.extra ??= {};
    next.extra[property] = value;
  }
  return next;
}

function formatForElement(
  base: RichTextFormat,
  layer: Extract<DesignLayer, { type: "element" }>,
): RichTextFormat {
  let next: RichTextFormat = { ...base };
  const tag = layer.tag.toLowerCase();
  if (tag === "strong" || tag === "b") next.bold = true;
  if (tag === "em" || tag === "i") next.italic = true;
  if (tag === "u" || tag === "ins") next.underline = true;
  if (tag === "s" || tag === "del") next.strike = true;
  if (tag === "code" || tag === "kbd" || tag === "samp") {
    next.fontFamily = next.fontFamily ?? "monospace";
  }
  const style = layer.attributes?.style;
  if (style) next = applyDeclarationFormat(next, style);
  return next;
}

function findParent(tree: DesignLayerTree, layerId: string): string | null {
  for (const node of tree.nodes) {
    if (node.type !== "element" || !node.children) continue;
    if (node.children.includes(layerId)) return node.id;
  }
  return null;
}

export function richTextBlockIdForLayer(
  tree: DesignLayerTree,
  layerId: string,
): string | null {
  const layer = findLayer(tree, layerId);
  if (!layer || !isSelectionLayer(tree, layerId) || isInlineSvgLayer(layer)) {
    return null;
  }
  if (layer.type === "text") return findParent(tree, layerId);
  const hasText = layerSubtreeIds(tree, layerId).some((id) => {
    if (!isSelectionLayer(tree, id)) return false;
    const node = findLayer(tree, id);
    return node?.type === "text";
  });
  return hasText ? layerId : null;
}

export function flattenRichText(
  tree: DesignLayerTree,
  layerOrBlockId: string,
): RichTextBlockInfo | null {
  const blockId = richTextBlockIdForLayer(tree, layerOrBlockId);
  if (!blockId) return null;
  const block = findLayer(tree, blockId);
  if (!block || block.type !== "element") return null;
  const base = formatForElement(emptyRichTextFormat(), block);
  const runs: RichTextRun[] = [];
  const layerIds: string[] = [];
  const seen = new Set<string>();

  const visit = (id: string, format: RichTextFormat) => {
    if (seen.has(id)) return;
    seen.add(id);
    const node = findLayer(tree, id);
    if (!node || !isSelectionLayer(tree, id) || isInlineSvgLayer(node)) return;
    if (node.type === "text") {
      layerIds.push(node.id);
      if (node.text.length > 0) runs.push({ ...format, text: node.text });
      return;
    }
    const nextFormat = formatForElement(format, node);
    for (const child of node.children ?? []) visit(child, nextFormat);
  };

  for (const child of block.children ?? []) visit(child, base);
  return {
    blockId,
    base,
    runs,
    text: runs.map((run) => run.text).join(""),
    layerIds,
  };
}

function mergeRuns(runs: RichTextRun[]): RichTextRun[] {
  const merged: RichTextRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = merged[merged.length - 1];
    if (last && sameRichTextFormat(last, run)) {
      last.text += run.text;
    } else {
      merged.push({ ...run });
    }
  }
  return merged;
}

export function plainTextFromRuns(runs: readonly RichTextRun[]): string {
  return runs.map((run) => run.text).join("");
}

export function isPlainRichText(runs: readonly RichTextRun[], base?: RichTextFormat): boolean {
  const reference = base ?? emptyRichTextFormat();
  return runs.every((run) => sameRichTextFormat(run, reference));
}

function splitRunsAt(runs: readonly RichTextRun[], offset: number): RichTextRun[] {
  if (offset <= 0) return runs.map((run) => ({ ...run }));
  let cursor = 0;
  const output: RichTextRun[] = [];
  for (const run of runs) {
    const end = cursor + run.text.length;
    if (offset > cursor && offset < end) {
      const local = offset - cursor;
      output.push({ ...run, text: run.text.slice(0, local) });
      output.push({ ...run, text: run.text.slice(local) });
    } else {
      output.push({ ...run });
    }
    cursor = end;
  }
  return output;
}

function clampRange(runs: readonly RichTextRun[], start: number, end: number) {
  const length = runs.reduce((sum, run) => sum + run.text.length, 0);
  const from = Math.max(0, Math.min(length, Math.min(start, end)));
  const to = Math.max(0, Math.min(length, Math.max(start, end)));
  return { start: from, end: to, length };
}

function runOverlaps(
  runs: readonly RichTextRun[],
  start: number,
  end: number,
): Array<{ run: RichTextRun; from: number; to: number }> {
  const output: Array<{ run: RichTextRun; from: number; to: number }> = [];
  let cursor = 0;
  for (const run of runs) {
    const runEnd = cursor + run.text.length;
    const from = Math.max(cursor, start);
    const to = Math.min(runEnd, end);
    if (to > from) output.push({ run, from, to });
    cursor = runEnd;
  }
  return output;
}

function aggregateBoolean(values: boolean[]): RichTextValue<boolean> {
  if (values.length === 0) return false;
  const first = values[0];
  return values.every((value) => value === first) ? first : "mixed";
}

function aggregateString(values: Array<string | undefined>): RichTextValue<string | null> {
  if (values.length === 0) return null;
  const first = values[0] ?? null;
  return values.every((value) => (value ?? null) === first) ? first : "mixed";
}

export function richTextRangeState(
  runs: readonly RichTextRun[],
  start: number,
  end: number,
): RichTextRangeState | null {
  const range = clampRange(runs, start, end);
  if (range.end <= range.start) return null;
  const covered = runOverlaps(runs, range.start, range.end).map((entry) => entry.run);
  if (covered.length === 0) return null;
  return {
    bold: aggregateBoolean(covered.map((run) => run.bold)),
    italic: aggregateBoolean(covered.map((run) => run.italic)),
    underline: aggregateBoolean(covered.map((run) => run.underline)),
    strike: aggregateBoolean(covered.map((run) => run.strike)),
    color: aggregateString(covered.map((run) => run.color)),
    fontSize: aggregateString(covered.map((run) => run.fontSize)),
    fontFamily: aggregateString(covered.map((run) => run.fontFamily)),
  };
}

export function toggleRichTextFormat(
  runs: readonly RichTextRun[],
  start: number,
  end: number,
  format: RichTextFormatKey,
): RichTextRun[] {
  const range = clampRange(runs, start, end);
  if (range.end <= range.start) return runs.map((run) => ({ ...run }));
  const split = splitRunsAt(runs, range.start);
  const splitAgain = splitRunsAt(split, range.end);
  const covered = runOverlaps(splitAgain, range.start, range.end);
  const allEnabled = covered.length > 0 && covered.every((entry) => entry.run[format]);
  let cursor = 0;
  const next = splitAgain.map((run) => {
    const runStart = cursor;
    const runEnd = cursor + run.text.length;
    cursor = runEnd;
    if (runStart >= range.start && runEnd <= range.end) {
      return { ...run, [format]: !allEnabled };
    }
    return { ...run };
  });
  return mergeRuns(next);
}

export type RichTextStylePatch = Partial<
  Pick<RichTextRun, "bold" | "italic" | "underline" | "strike" | "color" | "fontSize" | "fontFamily">
>;

export function applyRichTextStyle(
  runs: readonly RichTextRun[],
  start: number,
  end: number,
  styles: RichTextStylePatch,
): RichTextRun[] {
  const range = clampRange(runs, start, end);
  if (range.end <= range.start) return runs.map((run) => ({ ...run }));
  const split = splitRunsAt(runs, range.start);
  const splitAgain = splitRunsAt(split, range.end);
  let cursor = 0;
  const next = splitAgain.map((run) => {
    const runStart = cursor;
    const runEnd = cursor + run.text.length;
    cursor = runEnd;
    if (runStart < range.start || runEnd > range.end) return { ...run };
    const updated: RichTextRun = { ...run };
    if (styles.bold !== undefined) updated.bold = styles.bold;
    if (styles.italic !== undefined) updated.italic = styles.italic;
    if (styles.underline !== undefined) updated.underline = styles.underline;
    if (styles.strike !== undefined) updated.strike = styles.strike;
    if ("color" in styles) {
      if (styles.color) updated.color = styles.color;
      else delete updated.color;
    }
    if ("fontSize" in styles) {
      if (styles.fontSize) updated.fontSize = styles.fontSize;
      else delete updated.fontSize;
    }
    if ("fontFamily" in styles) {
      if (styles.fontFamily) updated.fontFamily = styles.fontFamily;
      else delete updated.fontFamily;
    }
    return updated;
  });
  return mergeRuns(next);
}

export function replaceRichTextRange(
  runs: readonly RichTextRun[],
  start: number,
  end: number,
  replacement: string,
): RichTextRun[] {
  const range = clampRange(runs, start, end);
  const split = splitRunsAt(runs, range.start);
  const splitAgain = splitRunsAt(split, range.end);
  const before: RichTextRun[] = [];
  const middle: RichTextRun[] = [];
  const after: RichTextRun[] = [];
  let cursor = 0;
  for (const run of splitAgain) {
    const runStart = cursor;
    const runEnd = cursor + run.text.length;
    cursor = runEnd;
    if (runEnd <= range.start) before.push(run);
    else if (runStart >= range.end) after.push(run);
    else middle.push(run);
  }
  const formatSource = middle[0] ?? before[before.length - 1] ?? after[0];
  const format: RichTextFormat = formatSource
    ? { ...formatSource }
    : emptyRichTextFormat();
  const output: RichTextRun[] = [...before];
  if (replacement) output.push({ ...format, text: replacement });
  output.push(...after);
  return mergeRuns(output);
}

export function applyRichTextTextChange(
  runs: readonly RichTextRun[],
  nextText: string,
): RichTextRun[] {
  const previous = plainTextFromRuns(runs);
  if (previous === nextText) return runs.map((run) => ({ ...run }));
  let prefix = 0;
  const maxPrefix = Math.min(previous.length, nextText.length);
  while (prefix < maxPrefix && previous[prefix] === nextText[prefix]) prefix += 1;
  let suffix = 0;
  const maxSuffix = Math.min(previous.length - prefix, nextText.length - prefix);
  while (
    suffix < maxSuffix &&
    previous[previous.length - 1 - suffix] === nextText[nextText.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const removeEnd = previous.length - suffix;
  const inserted = nextText.slice(prefix, nextText.length - suffix);
  return replaceRichTextRange(runs, prefix, removeEnd, inserted);
}

export function richTextFormatAt(
  runs: readonly RichTextRun[],
  offset: number,
): RichTextFormat | null {
  if (runs.length === 0) return null;
  let cursor = 0;
  let last: RichTextRun | null = null;
  for (const run of runs) {
    const end = cursor + run.text.length;
    if (offset >= cursor && offset < end) {
      return runFormat(run);
    }
    if (offset === end) last = run;
    cursor = end;
  }
  if (last) return runFormat(last);
  return runFormat(offset <= 0 ? runs[0] : runs[runs.length - 1]);
}

function runFormat(run: RichTextRun): RichTextFormat {
  const format: RichTextFormat = { ...run };
  delete (format as Partial<RichTextRun>).text;
  return format;
}

export function richTextRunsEqual(
  a: readonly RichTextRun[],
  b: readonly RichTextRun[],
): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const left = a[index];
    const right = b[index];
    if (left.text !== right.text) return false;
    if (!sameRichTextFormat(left, right)) return false;
  }
  return true;
}

export function richTextSpanStyle(
  run: RichTextFormat,
  base: RichTextFormat,
): string | null {
  const declarations: string[] = [];
  if (run.bold !== base.bold) declarations.push(`font-weight: ${run.bold ? 700 : 400}`);
  if (run.italic !== base.italic) declarations.push(`font-style: ${run.italic ? "italic" : "normal"}`);
  const runDecoration = [
    run.underline ? "underline" : "",
    run.strike ? "line-through" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const baseDecoration = [
    base.underline ? "underline" : "",
    base.strike ? "line-through" : "",
  ]
    .filter(Boolean)
    .join(" ");
  if (runDecoration !== baseDecoration) {
    declarations.push(`text-decoration-line: ${runDecoration || "none"}`);
  }
  if ((run.color ?? "") !== (base.color ?? "")) {
    declarations.push(`color: ${run.color ?? "initial"}`);
  }
  if ((run.fontSize ?? "") !== (base.fontSize ?? "")) {
    declarations.push(`font-size: ${run.fontSize ?? "initial"}`);
  }
  if ((run.fontFamily ?? "") !== (base.fontFamily ?? "")) {
    declarations.push(`font-family: ${run.fontFamily ?? "initial"}`);
  }
  const runExtra = run.extra ?? {};
  const baseExtra = base.extra ?? {};
  const extraProperties = new Set([...Object.keys(runExtra), ...Object.keys(baseExtra)]);
  for (const property of [...extraProperties].sort()) {
    const value = runExtra[property];
    const baseValue = baseExtra[property];
    if ((value ?? "") === (baseValue ?? "")) continue;
    declarations.push(`${property}: ${value ?? "initial"}`);
  }
  return declarations.length > 0 ? declarations.join("; ") : null;
}

export interface RichTextTreeResult {
  tree: DesignLayerTree;
  rootIds: string[];
}

export function richTextToLayerTree(
  runs: readonly RichTextRun[],
  base: RichTextFormat,
  createId: () => string,
): RichTextTreeResult {
  const merged = mergeRuns(runs.map((run) => ({ ...run })));
  const roots: string[] = [];
  const nodes: DesignLayer[] = [];
  for (const run of merged) {
    const style = richTextSpanStyle(run, base);
    if (!style) {
      const textId = createId();
      roots.push(textId);
      nodes.push({ type: "text", id: textId, text: run.text });
      continue;
    }
    const spanId = createId();
    const textId = createId();
    roots.push(spanId);
    nodes.push({
      type: "element",
      id: spanId,
      tag: "span",
      attributes: { style },
      children: [textId],
    });
    nodes.push({ type: "text", id: textId, text: run.text });
  }
  return { tree: { roots, nodes }, rootIds: [...roots] };
}

export function extractLayerSubtrees(
  tree: DesignLayerTree,
  childIds: readonly string[],
): DesignLayerTree {
  const wanted = new Set<string>();
  const roots: string[] = [];
  for (const id of childIds) {
    if (!findLayer(tree, id) || wanted.has(id)) continue;
    roots.push(id);
    for (const descendant of layerSubtreeIds(tree, id)) wanted.add(descendant);
  }
  const nodes: DesignLayer[] = [];
  for (const node of tree.nodes) {
    if (!wanted.has(node.id)) continue;
    nodes.push(
      node.type === "element"
        ? {
            ...node,
            attributes: { ...(node.attributes ?? {}) },
            children: node.children ? [...node.children] : [],
          }
        : { ...node },
    );
  }
  return { roots, nodes };
}

export interface RichTextOperations {
  redo: DesignLayerEdit[];
  undo: DesignLayerEdit[];
  rootIds: string[];
}

export function buildRichTextOperations(
  tree: DesignLayerTree,
  blockId: string,
  runs: readonly RichTextRun[],
  base: RichTextFormat,
  createId: () => string,
): RichTextOperations | null {
  const block = findLayer(tree, blockId);
  if (!block || block.type !== "element") return null;
  const oldChildren = [...(block.children ?? [])];
  const oldTree = extractLayerSubtrees(tree, oldChildren);
  const next = richTextToLayerTree(runs, base, createId);
  if (next.tree.nodes.length === 0) return null;
  const redo: DesignLayerEdit[] = [
    ...oldChildren.map((layerId): DesignLayerEdit => ({ op: "delete", layerId })),
    {
      op: "insert_layers",
      parentId: blockId,
      beforeId: null,
      layers: next.tree,
    },
  ];
  const undo: DesignLayerEdit[] = [
    ...next.tree.roots.map((layerId): DesignLayerEdit => ({ op: "delete", layerId })),
    ...(oldTree.nodes.length > 0
      ? [
          {
            op: "insert_layers" as const,
            parentId: blockId,
            beforeId: null,
            layers: oldTree,
          },
        ]
      : []),
  ];
  return { redo, undo, rootIds: next.rootIds };
}

export function frameRichTextInfo(
  frame: DesignFrame,
  layerOrBlockId: string,
): RichTextBlockInfo | null {
  return flattenRichText(frame.layers, layerOrBlockId);
}
