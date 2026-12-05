import { decodeString } from "micromark-util-decode-string";
import { resolveWorkspaceFileReference } from "../../../shared/lib/paths";
import { findWikiLinks } from "./wikiLinks";

type MarkdownNode = {
  type: string;
  value?: string;
  url?: string;
  title?: string | null;
  children?: MarkdownNode[];
  position?: {
    start: { offset?: number };
    end: { offset?: number };
  };
};

const OPAQUE = ["link", "linkReference", "code", "inlineCode", "html"];

/** Rides on the link title through sanitizing, which keeps ordinary attributes. */
export const WIKI_MARKER = "vibegrid-wiki";

/**
 * Turn `[[target|label]]` text into file links. The escape-aware scan runs on
 * the raw source, so escaping is still visible. GFM autolinks are a micromark
 * extension: they split text before any plugin runs and leave the pieces
 * without positions, so a source cursor is carried across the inline nodes.
 * The link title carries the marker through sanitizing; the rehype pass swaps
 * it for the class. Without a workspace the syntax stays literal.
 */
export function remarkWikiLinks({ cwd }: { cwd?: string } = {}) {
  return (tree: MarkdownNode, file: { value?: unknown }) => {
    if (!cwd) return;
    const workspace = cwd;
    const source =
      typeof file.value === "string" ? file.value : String(file.value ?? "");
    if (!source.includes("[[")) return;
    visit(tree);

    function visit(parent: MarkdownNode) {
      const children = parent.children;
      if (!children?.length) return;
      // A block's first inline node starts at the block itself when the parser
      // could not give it a position.
      let cursor = parent.position?.start.offset;
      let replaced: MarkdownNode[] | undefined;
      children.forEach((node, index) => {
        let split: MarkdownNode[] | undefined;
        let nextCursor: number | undefined;
        if (node.type === "text") {
          const raw = rawText(node, source, cursor);
          if (raw) {
            nextCursor = raw.end;
            split = splitRawText(node.value ?? "", raw.text, workspace);
          }
        }
        if (split) {
          replaced ??= children.slice(0, index);
          replaced.push(...split);
          parent.children = replaced;
          cursor = nextCursor;
        } else {
          if (!OPAQUE.includes(node.type)) visit(node);
          replaced?.push(node);
          cursor = nextCursor ?? advanceCursor(node, source, cursor);
        }
      });
    }
  };
}

/** Raw source for a text node, reconstructed across positionless pieces. */
function rawText(
  node: MarkdownNode,
  source: string,
  cursor: number | undefined,
): { text: string; end: number } | undefined {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (start !== undefined && end !== undefined) {
    return { text: source.slice(start, end), end };
  }
  if (cursor === undefined) return undefined;
  return consumeDecoded(node.value ?? "", source, cursor);
}

/** Move the cursor past an inline node that has no source position. */
function advanceCursor(
  node: MarkdownNode,
  source: string,
  cursor: number | undefined,
): number | undefined {
  const end = node.position?.end.offset;
  if (end !== undefined) return end;
  if (cursor === undefined) return undefined;
  if (node.type !== "link" && node.type !== "linkReference") return undefined;
  let at: number | undefined = cursor;
  for (const child of node.children ?? []) {
    if (child.type !== "text") return undefined;
    const raw = consumeDecoded(child.value ?? "", source, at);
    if (!raw) return undefined;
    at = raw.end;
  }
  return at;
}

const ESCAPE_OR_ENTITY = /\\[!-/:-@[-`{-~]|&(?:#[\da-fx]+|[\da-z]+);/i;

/** Walk raw source until it decodes to `value`, honouring escapes/entities. */
function consumeDecoded(
  value: string,
  source: string,
  start: number,
): { text: string; end: number } | undefined {
  let end = start;
  let matched = 0;
  while (matched < value.length) {
    if (end >= source.length) return undefined;
    const special = ESCAPE_OR_ENTITY.exec(source.slice(end, end + 34));
    if (special && special.index === 0) {
      const decoded = decodeString(special[0]);
      if (decoded !== special[0]) {
        if (!value.startsWith(decoded, matched)) return undefined;
        matched += decoded.length;
        end += special[0].length;
        continue;
      }
    }
    if (source[end] !== value[matched]) return undefined;
    matched += 1;
    end += 1;
  }
  return { text: source.slice(start, end), end };
}

function splitRawText(
  value: string,
  raw: string,
  cwd: string,
): MarkdownNode[] | undefined {
  if (!value.includes("[[")) return undefined;
  // Escapes and entities decode without changing the line structure, so the
  // raw source is still the reliable place to test `[[` escaping.
  if (decodeString(raw) === value) return splitLine(raw, cwd);
  // Blockquote and list markers stay in the source slice but not the text
  // value. Pair the lines, keep the source offsets, and split each line.
  const rawLines = raw.split("\n");
  const valueLines = value.split("\n");
  if (rawLines.length !== valueLines.length) return undefined;
  const parts: MarkdownNode[] = [];
  let changed = false;
  for (let index = 0; index < rawLines.length; index++) {
    const rawLine = rawLines[index]!.replace(/\r$/, "");
    const display = valueLines[index]!;
    const decoded = decodeString(rawLine);
    if (!decoded.endsWith(display)) return undefined;
    const prefix = decoded.length - display.length;
    if (prefix < 0 || !/^[ \t>]*$/.test(rawLine.slice(0, prefix))) {
      return undefined;
    }
    const line = splitLine(rawLine.slice(prefix), cwd);
    changed ||= line !== undefined;
    parts.push(
      ...(line ?? [{ type: "text", value: display }]),
      ...(index < rawLines.length - 1 ? [{ type: "text", value: "\n" }] : []),
    );
  }
  return changed ? parts : undefined;
}

function splitLine(text: string, cwd: string): MarkdownNode[] | undefined {
  const links = findWikiLinks(text);
  if (!links.length) return undefined;
  const parts: MarkdownNode[] = [];
  let cursor = 0;
  for (const link of links) {
    if (link.start > cursor) {
      parts.push({
        type: "text",
        value: decodeString(text.slice(cursor, link.start)),
      });
    }
    const file = resolveWorkspaceFileReference(link.path, cwd);
    if (!file) {
      parts.push({ type: "text", value: text.slice(link.start, link.end) });
      cursor = link.end;
      continue;
    }
    const path = file.path.startsWith("/") ? file.path : `/${file.path}`;
    let href = path.split("/").map(encodeURIComponent).join("/");
    // Preserve a UNC path as a path, not a protocol-relative web origin.
    if (href.startsWith("//")) href = `/%2F${href.slice(2)}`;
    parts.push({
      type: "link",
      url: href,
      title: WIKI_MARKER,
      children: [{ type: "text", value: decodeString(link.label) }],
    });
    cursor = link.end;
  }
  if (cursor < text.length) {
    parts.push({ type: "text", value: decodeString(text.slice(cursor)) });
  }
  return parts;
}

type HastNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
};

/** After sanitizing, mark wiki anchors and drop the marker title. */
export function rehypeWikiLinks() {
  return (tree: HastNode) => {
    visit(tree);

    function visit(node: HastNode) {
      if (node.type === "element" && node.tagName === "a") {
        const properties = node.properties;
        if (properties?.title === WIKI_MARKER) {
          const { title: _title, ...rest } = properties;
          node.properties = { ...rest, className: ["wiki-link"] };
        }
      }
      for (const child of node.children ?? []) visit(child);
    }
  };
}
