import type { Block } from "./session";

/** Longest preview kept for a board card's latest-reply line, ellipsis included. */
export const REPLY_PREVIEW_MAX_LENGTH = 240;

/**
 * Characters of a reply read to build one preview, mirroring the Rust
 * `REPLY_PREVIEW_READ_CHARS` bound so both hosts flatten the same window.
 * Reading a bounded window keeps board projection cheap on long replies; the
 * trade-off is that a cut landing inside a link URL or an unclosed fence can
 * leave a little raw markup, which the residual cleanup below softens.
 */
export const REPLY_PREVIEW_READ_CHARS = REPLY_PREVIEW_MAX_LENGTH * 3;

const FENCE = /```[^\n]*\n?([\s\S]*?)```/g;
const ESCAPE = /\\([\\`*_{}[\]()#+\-.!~>|])/g;
const INLINE_CODE = /`([^`\n]+)`/g;
const IMAGE = /!\[[^\]]*\]\([^)]*\)/g;
const LINK = /\[([^\]]*)\]\([^)]*\)/g;
const HEADING = /^\s{0,3}#{1,6}\s+/gm;
const QUOTE = /^\s{0,3}>\s?/gm;
const LIST_MARKER = /^\s{0,3}(?:[-*+]|\d{1,9}[.)])\s+/gm;
// Asterisk/tilde/double-underscore markers never form identifier characters, so
// they strip freely. A single underscore is different: `snake_case` must keep
// its underscores, so only delimiter underscores (flanked by a non-word
// character or a string boundary) are removed.
const EMPHASIS_MARKERS = /\*\*|__|~~|\*/g;
const UNDERSCORE_DELIM = /(^|[^0-9A-Za-z_])_|_([^0-9A-Za-z_]|$)/g;
const PLACEHOLDER = /\u0000(\d+)\u0000/g;

function graphemeSegmenter(): {
  segment(value: string): Iterable<{ segment: string; index: number }>;
} | null {
  // `Intl.Segmenter` is newer than the ES2020 lib this project types against.
  const ctor = (
    Intl as unknown as {
      Segmenter?: new (
        locale?: string,
        options?: { granularity: "grapheme" },
      ) => { segment(value: string): Iterable<{ segment: string; index: number }> };
    }
  ).Segmenter;
  return ctor ? new ctor(undefined, { granularity: "grapheme" }) : null;
}

// The budget counts Unicode code points, matching the Rust helper's
// `chars().count()`, so an emoji-heavy reply cuts at the same place on both
// hosts. `end` stays a UTF-16 index because String.slice needs one.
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

/** Flatten provider markdown into one readable line for a preview. */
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

  // A guarded span can itself contain an earlier placeholder (inline code
  // holding an escaped character), so restore in a bounded loop until no
  // placeholder remains rather than a single pass that leaks NUL bytes.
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

/** Newest readable assistant reply in a session's stored blocks. */
export function latestReplyPreview(blocks: readonly Block[]): string | undefined {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block.role !== "assistant") continue;
    // Bound the read like the Rust store query so a long reply never makes
    // board projection flatten the whole transcript on every render.
    const preview = replyPreviewText(
      block.text.slice(0, REPLY_PREVIEW_READ_CHARS),
    );
    if (preview) return preview;
  }
  return undefined;
}
