// Clipboard format for copied Design Canvas layers and frames.
//
// The payload is plain JSON and untrusted on paste: it is validated here and
// still passes through the normal server `insert_layers` / `restore_frames`
// validation path, which re-checks limits, ids and tree shape.

import type { DesignFrame, DesignLayer, DesignLayerTree } from "./types";

export const CANVAS_CLIPBOARD_FORMAT = "vibegrid-canvas-clipboard";
export const CANVAS_CLIPBOARD_VERSION = 1;

export interface CanvasClipboardPayload {
  format: typeof CANVAS_CLIPBOARD_FORMAT;
  version: typeof CANVAS_CLIPBOARD_VERSION;
  layers?: DesignLayerTree;
  frames?: DesignFrame[];
}

const MAX_CLIPBOARD_BYTES = 2 * 1024 * 1024;
const MAX_CLIPBOARD_NODES = 5000;

function cloneNode(node: DesignLayer): DesignLayer {
  return node.type === "element"
    ? {
        ...node,
        attributes: { ...(node.attributes ?? {}) },
        children: node.children ? [...node.children] : [],
      }
    : { ...node };
}

/** Copies the selected layers (with descendants) into a standalone tree. */
export function extractLayersForClipboard(
  tree: DesignLayerTree,
  layerIds: readonly string[],
): DesignLayerTree | null {
  const selected = new Set(layerIds);
  if (selected.size === 0) return null;

  // Drop ids whose ancestor is also selected; keep document order.
  const parents = new Map<string, string>();
  for (const node of tree.nodes) {
    if (node.type !== "element" || !node.children) continue;
    for (const child of node.children) parents.set(child, node.id);
  }
  const hasSelectedAncestor = (id: string): boolean => {
    let current = parents.get(id);
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      if (selected.has(current)) return true;
      seen.add(current);
      current = parents.get(current);
    }
    return false;
  };

  const ordered: string[] = [];
  const visit = (id: string) => {
    if (selected.has(id) && !hasSelectedAncestor(id)) ordered.push(id);
    const node = tree.nodes.find((entry) => entry.id === id);
    if (node && node.type === "element") {
      for (const child of node.children ?? []) visit(child);
    }
  };
  for (const root of tree.roots) visit(root);
  if (ordered.length === 0) return null;

  const include = new Set<string>();
  const collect = (id: string) => {
    if (include.has(id)) return;
    include.add(id);
    const node = tree.nodes.find((entry) => entry.id === id);
    if (node && node.type === "element") {
      for (const child of node.children ?? []) collect(child);
    }
  };
  for (const id of ordered) collect(id);

  const nodes: DesignLayer[] = [];
  for (const node of tree.nodes) {
    if (include.has(node.id)) nodes.push(cloneNode(node));
  }
  return { roots: ordered, nodes };
}

/**
 * Rebuilds a tree with fresh ids. Returns the new tree and the old -> new id
 * map so callers can select or undo the pasted layers.
 */
export function remapLayerTree(
  tree: DesignLayerTree,
  createId: () => string,
): { tree: DesignLayerTree; idMap: Record<string, string> } {
  const idMap: Record<string, string> = {};
  const taken = new Set<string>();
  for (const node of tree.nodes) {
    let next = createId();
    while (taken.has(next)) next = createId();
    taken.add(next);
    idMap[node.id] = next;
  }
  const mapId = (id: string) => idMap[id] ?? id;
  const nodes: DesignLayer[] = tree.nodes.map((node) =>
    node.type === "element"
      ? {
          ...cloneNode(node),
          id: mapId(node.id),
          children: (node.children ?? []).map(mapId),
        }
      : { ...node, id: mapId(node.id) },
  ) as DesignLayer[];
  return {
    tree: { roots: tree.roots.map(mapId), nodes },
    idMap,
  };
}

/** Clones frames with fresh ids, offset position and an optional title suffix. */
export function cloneFramesForClipboard(
  frames: readonly DesignFrame[],
  createId: () => string,
  offset = { x: 24, y: 24 },
): DesignFrame[] {
  return frames.map((frame) => {
    const nodes = frame.layers.nodes.map((node) =>
      node.type === "element"
        ? {
            ...cloneNode(node),
            attributes: { ...(node.attributes ?? {}) },
            children: node.children ? [...node.children] : [],
          }
        : { ...node },
    );
    return {
      ...frame,
      id: createId(),
      x: frame.x + offset.x,
      y: frame.y + offset.y,
      revision: 0,
      layers: { roots: [...frame.layers.roots], nodes },
      lastLayerEdit: undefined,
    };
  });
}

export function serializeCanvasClipboard(
  payload: Omit<CanvasClipboardPayload, "format" | "version">,
): string {
  return JSON.stringify({
    format: CANVAS_CLIPBOARD_FORMAT,
    version: CANVAS_CLIPBOARD_VERSION,
    ...payload,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseLayerTree(raw: unknown): DesignLayerTree | null {
  if (!isRecord(raw)) return null;
  const roots = raw.roots;
  const nodes = raw.nodes;
  if (!Array.isArray(roots) || !Array.isArray(nodes)) return null;
  if (roots.length === 0 || nodes.length > MAX_CLIPBOARD_NODES) return null;
  if (!roots.every((id) => typeof id === "string" && id.length > 0)) return null;
  const parsed: DesignLayer[] = [];
  for (const entry of nodes) {
    if (!isRecord(entry)) return null;
    if (typeof entry.id !== "string" || !entry.id) return null;
    if (entry.type === "text") {
      if (typeof entry.text !== "string") return null;
      parsed.push({ type: "text", id: entry.id, text: entry.text });
    } else if (entry.type === "element") {
      if (typeof entry.tag !== "string" || !entry.tag) return null;
      const attributes: Record<string, string> = {};
      if (entry.attributes != null) {
        if (!isRecord(entry.attributes)) return null;
        for (const [key, value] of Object.entries(entry.attributes)) {
          if (typeof value === "string") attributes[key] = value;
        }
      }
      const children = Array.isArray(entry.children)
        ? entry.children.filter((id): id is string => typeof id === "string")
        : [];
      parsed.push({
        type: "element",
        id: entry.id,
        tag: entry.tag,
        attributes,
        children,
      });
    } else {
      return null;
    }
  }
  const ids = new Set(parsed.map((node) => node.id));
  if (!roots.every((id) => ids.has(id))) return null;
  return { roots: [...(roots as string[])], nodes: parsed };
}

function parseFrames(raw: unknown): DesignFrame[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const frames: DesignFrame[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) return null;
    if (typeof entry.id !== "string" || !entry.id) return null;
    if (typeof entry.title !== "string") return null;
    if (
      typeof entry.x !== "number" ||
      typeof entry.y !== "number" ||
      typeof entry.width !== "number" ||
      typeof entry.height !== "number"
    ) {
      return null;
    }
    const layers = parseLayerTree(entry.layers ?? { roots: [], nodes: [] });
    if (!layers) return null;
    frames.push({
      id: entry.id,
      title: entry.title,
      x: entry.x,
      y: entry.y,
      width: entry.width,
      height: entry.height,
      revision: typeof entry.revision === "number" ? entry.revision : 0,
      ...(typeof entry.style === "string" ? { style: entry.style } : {}),
      ...(entry.hidden === true ? { hidden: true } : {}),
      ...(entry.locked === true ? { locked: true } : {}),
      layers,
    });
  }
  return frames;
}

export function parseCanvasClipboard(text: string): CanvasClipboardPayload | null {
  if (!text || text.length > MAX_CLIPBOARD_BYTES) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  if (raw.format !== CANVAS_CLIPBOARD_FORMAT) return null;
  if (raw.version !== CANVAS_CLIPBOARD_VERSION) return null;
  const layers = raw.layers == null ? undefined : parseLayerTree(raw.layers);
  const frames = raw.frames == null ? undefined : parseFrames(raw.frames);
  if (!layers && !frames) return null;
  return {
    format: CANVAS_CLIPBOARD_FORMAT,
    version: CANVAS_CLIPBOARD_VERSION,
    ...(layers ? { layers } : {}),
    ...(frames ? { frames } : {}),
  };
}

// ---------------------------------------------------------------------------
// HTML clipboard flavour
//
// Copy writes the layers' HTML source as `text/html` together with a base64
// JSON payload in a comment, so a paste after a reload or in another window
// still recreates the layers. Pasted payloads stay untrusted and go through
// the same validation as plain-text clipboard JSON.
// ---------------------------------------------------------------------------

export const CANVAS_CLIPBOARD_EMBED_PREFIX = "<!--vibegrid-canvas:v1:";
const CANVAS_CLIPBOARD_EMBED_PATTERN =
  /<!--vibegrid-canvas:v1:([A-Za-z0-9+/=]+)-->/;
const MAX_CLIPBOARD_HTML_CHARS = 4 * 1024 * 1024;

const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replace(/"/g, "&quot;");
}

function layerTreeToHtml(tree: DesignLayerTree): string {
  const byId = new Map(tree.nodes.map((node) => [node.id, node]));
  const render = (id: string): string => {
    const node = byId.get(id);
    if (!node) return "";
    if (node.type === "text") return escapeHtmlText(node.text);
    const attrs = Object.entries(node.attributes ?? {})
      .map(([name, value]) => ` ${name}="${escapeHtmlAttribute(value)}"`)
      .join("");
    const tag = node.tag.toLowerCase();
    if (VOID_HTML_TAGS.has(tag)) return `<${tag}${attrs}>`;
    const children = (node.children ?? []).map(render).join("");
    return `<${tag}${attrs}>${children}</${node.tag}>`;
  };
  return tree.roots.map(render).join("");
}

function framesToHtml(frames: readonly DesignFrame[]): string {
  return frames
    .map((frame) => {
      const attrs = [
        `data-vg-frame="${escapeHtmlAttribute(frame.title || "Frame")}"`,
        `style="position:relative;width:${frame.width}px;height:${frame.height}px;${escapeHtmlAttribute(frame.style ?? "")}"`,
      ].join(" ");
      return `<div ${attrs}>${layerTreeToHtml(frame.layers)}</div>`;
    })
    .join("");
}

/** Encodes UTF-8 text as base64 (browser and test environments). */
export function encodeClipboardBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  if (typeof btoa === "function") return btoa(binary);
  const buffer = (globalThis as { Buffer?: { from(data: Uint8Array): { toString(enc: string): string } } })
    .Buffer;
  if (buffer) return buffer.from(bytes).toString("base64");
  throw new Error("No base64 encoder available");
}

/** Decodes base64 UTF-8 text; returns null on malformed input. */
export function decodeClipboardBase64(encoded: string): string | null {
  try {
    let binary: string;
    if (typeof atob === "function") {
      binary = atob(encoded);
    } else {
      const buffer = (globalThis as {
        Buffer?: { from(data: string, enc: string): { toString(enc: string): string } };
      }).Buffer;
      if (!buffer) return null;
      binary = buffer.from(encoded, "base64").toString("binary");
    }
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/** Builds the `text/html` clipboard flavour for a serialized payload. */
export function serializeCanvasClipboardHtml(
  payload: Omit<CanvasClipboardPayload, "format" | "version">,
): string {
  const json = serializeCanvasClipboard(payload);
  const body = payload.frames
    ? framesToHtml(payload.frames)
    : payload.layers
      ? layerTreeToHtml(payload.layers)
      : "";
  return `<!doctype html><meta charset="utf-8">${CANVAS_CLIPBOARD_EMBED_PREFIX}${encodeClipboardBase64(json)}-->${body}`;
}

/** Reads an embedded canvas payload out of an HTML clipboard flavour. */
export function parseCanvasClipboardHtml(html: string): CanvasClipboardPayload | null {
  if (!html || html.length > MAX_CLIPBOARD_HTML_CHARS) return null;
  const match = CANVAS_CLIPBOARD_EMBED_PATTERN.exec(html);
  if (!match) return null;
  const json = decodeClipboardBase64(match[1]!);
  if (!json) return null;
  return parseCanvasClipboard(json);
}

/** True when pasted text looks like HTML source rather than plain text. */
export function isCanvasHtmlSource(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_CLIPBOARD_HTML_CHARS) return false;
  if (!trimmed.endsWith(">")) return false;
  if (!/^<(?:[a-zA-Z][\w:-]*|!--|!doctype)/i.test(trimmed)) return false;
  return /<\/[a-zA-Z][\w:-]*>|<[a-zA-Z][\w:-]*\s*\/?>/.test(trimmed);
}

/**
 * Extracts a standalone SVG document from pasted text (optional XML prolog,
 * comments and doctype, then one `<svg>` root). Returns null when the text
 * carries anything outside that single document.
 */
export function extractCanvasSvgDocument(text: string): string | null {
  let rest = text.trim();
  if (!rest) return null;
  const prefix = /^(?:<\?xml[^>]*\?>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*/i;
  rest = rest.replace(prefix, "").trim();
  if (!/^<svg(?:\s|>)/i.test(rest)) return null;
  if (!/<\/svg>$/i.test(rest)) return null;
  return rest;
}

export type CanvasClipboardContent =
  | { kind: "payload"; payload: CanvasClipboardPayload }
  | { kind: "svg"; svg: string }
  | { kind: "html"; html: string }
  | { kind: "text"; text: string }
  | { kind: "empty" };

/**
 * Classifies clipboard content in paste order: embedded tree (HTML flavour),
 * clipboard JSON, SVG document, HTML source, then plain text.
 */
export function parseClipboardContent(
  text: string,
  html?: string | null,
): CanvasClipboardContent {
  if (html) {
    const embedded = parseCanvasClipboardHtml(html);
    if (embedded) return { kind: "payload", payload: embedded };
  }
  const trimmed = text.trim();
  if (!trimmed) return { kind: "empty" };
  const payload = parseCanvasClipboard(trimmed);
  if (payload) return { kind: "payload", payload };
  const svg = extractCanvasSvgDocument(trimmed);
  if (svg) return { kind: "svg", svg };
  if (isCanvasHtmlSource(trimmed)) return { kind: "html", html: trimmed };
  return { kind: "text", text: trimmed };
}
