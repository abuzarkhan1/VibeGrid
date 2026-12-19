import type { Block } from "./session";

export const REPLY_PREVIEW_MAX_LENGTH = 240;

export const REPLY_PREVIEW_READ_CHARS = REPLY_PREVIEW_MAX_LENGTH * 3;

const FENCE = /```[^\n]*\n?([\s\S]*?)```/g;
const ESCAPE = /\\([\\`*_{}[\]()#+\-.!~>|])/g;
const INLINE_CODE = /`([^`\n]+)`/g;
const IMAGE = /!\[[^\]]*\]\([^)]*\)/g;
const LINK = /\[([^\]]*)\]\([^)]*\)/g;
const HEADING = /^\s{0,3}#{1,6}\s+/gm;
const QUOTE = /^\s{0,3}>\s?/gm;
const LIST_MARKER = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/gm;
const EMPHASIS_MARKERS = /\*\*|__|~~|\*/g;
const UNDERSCORE_DELIM = /(^|[^0-9A-Za-z_])_|_([^0-9A-Za-z_]|$)/g;
const PLACEHOLDER = /\u0000(\d+)\u0000/g;

function graphemeSegmenter(): Intl.Segmenter | null {
  return typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;
}

function truncateGraphemes(value: string, budget: number): string {
  const segmenter = graphemeSegmenter();
  if (segmenter) {
    let used = 0;
    let end = 0;
    for (const { segment, index } of segmenter.segment(value)) {
      const width = [...segment].length;
      if (used + width > budget) break;
      used += width;
      end = index + segment.length;
    }
    return value.slice(0, end);
  }
  return [...value].slice(0, budget).join("");
}

export function replyPreviewText(markdown: string): string {
  const guarded: string[] = [];
  const guard = (value: string) => `\u0000${guarded.push(value) - 1}\u0000`;

  let text = markdown
    .replace(FENCE, (_match, body: string) => guard(body))
    .replace(ESCAPE, (_match, char: string) => guard(char))
    .replace(INLINE_CODE, (_match, code: string) => guard(code))
    .replace(IMAGE, "")
    .replace(LINK, "$1")
    .replace(HEADING, "")
    .replace(QUOTE, "")
    .replace(LIST_MARKER, "· ")
    .replace(EMPHASIS_MARKERS, "")
    .replace(UNDERSCORE_DELIM, "$1$2");

  for (let pass = 0; pass < 10 && text.includes("\u0000"); pass++) {
    text = text.replace(
      PLACEHOLDER,
      (_match, index: string) => guarded[Number(index)] ?? "",
    );
  }
  text = text
    .replace(/\u0000\d+\u0000/g, "")
    .split("\u0000")
    .join("")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if ([...text].length <= REPLY_PREVIEW_MAX_LENGTH) return text;
  const cut = truncateGraphemes(text, REPLY_PREVIEW_MAX_LENGTH - 1);
  return `${cut.trimEnd()}…`;
}

export function latestReplyPreview(blocks: readonly Block[]): string | undefined {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block.role !== "assistant") continue;
    const preview = replyPreviewText(
      block.text.slice(0, REPLY_PREVIEW_READ_CHARS),
    );
    if (preview) return preview;
  }
  return undefined;
}
