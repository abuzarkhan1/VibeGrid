// FILE: composerMarkdown.ts
// Purpose: Splits a composer draft into markdown-styled runs for the highlight
//          layer that sits under the transparent textarea. Every part keeps
//          its exact source characters so the overlay stays in lockstep with
//          the textarea's caret, selection and wrapping.
// Layer: Sessions model (pure text parsing)

export type ComposerMarkdownKind =
  | "plain"
  | "heading-marker"
  | "heading"
  | "bold-marker"
  | "bold"
  | "italic-marker"
  | "italic"
  | "strike-marker"
  | "strike"
  | "code-marker"
  | "code"
  | "fence-marker"
  | "code-lang"
  | "fence-line"
  | "quote-marker"
  | "quote"
  | "list-marker"
  | "link-marker"
  | "link-label"
  | "link-url"
  | "hr";

export type ComposerMarkdownPart = {
  text: string;
  kind: ComposerMarkdownKind;
};

/** CSS class applied to each non-plain part in the highlight layer. */
export const COMPOSER_MARKDOWN_CLASSES: Record<
  Exclude<ComposerMarkdownKind, "plain">,
  string
> = {
  "heading-marker": "composer-md-heading-marker",
  heading: "composer-md-heading",
  "bold-marker": "composer-md-marker",
  bold: "composer-md-bold",
  "italic-marker": "composer-md-marker",
  italic: "composer-md-italic",
  "strike-marker": "composer-md-marker",
  strike: "composer-md-strike",
  "code-marker": "composer-md-marker",
  code: "composer-md-code",
  "fence-marker": "composer-md-marker",
  "code-lang": "composer-md-code-lang",
  "fence-line": "composer-md-fence-line",
  "quote-marker": "composer-md-quote-marker",
  quote: "composer-md-quote",
  "list-marker": "composer-md-list-marker",
  "link-marker": "composer-md-marker",
  "link-label": "composer-md-link-label",
  "link-url": "composer-md-link-url",
  hr: "composer-md-hr",
};

/**
 * Skill, mention and MCP tokens only make sense in prose runs. Code, fenced
 * lines, quotes and URLs stay literal, matching the previous behaviour where
 * blockquotes never resolved `@file` or `/skill` tokens.
 */
export function composerMarkdownAllowsTokens(
  kind: ComposerMarkdownKind,
): boolean {
  return (
    kind === "plain" ||
    kind === "heading" ||
    kind === "bold" ||
    kind === "italic" ||
    kind === "strike" ||
    kind === "link-label"
  );
}

type Push = (text: string, kind: ComposerMarkdownKind) => void;

const MAX_INLINE_DEPTH = 4;
/** Very long drafts skip styling so typing and pasting stay instant. */
const MAX_STYLED_CHARS = 50_000;
/** One enormous line skips inline scanning to avoid repeated delimiter scans. */
const MAX_INLINE_CHARS = 4_000;
const ESCAPABLE = /[\\`*_{}\[\]()#+\-.!~>|]/;
const WORD_CHAR = /[A-Za-z0-9]/;

/**
 * Tokenizes one composer draft into styled runs. Concatenating every part's
 * `text` reproduces the input exactly, so the overlay never drifts from the
 * textarea underneath.
 */
export function composerMarkdownParts(text: string): ComposerMarkdownPart[] {
  const parts: ComposerMarkdownPart[] = [];
  if (!text) return parts;
  if (text.length > MAX_STYLED_CHARS) return [{ text, kind: "plain" }];
  const push: Push = (value, kind) => {
    if (!value) return;
    const last = parts[parts.length - 1];
    if (last && last.kind === kind) {
      last.text += value;
      return;
    }
    parts.push({ text: value, kind });
  };

  const lines = text.split("\n");
  let fence: { char: "`" | "~"; length: number } | null = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    const newline = index < lines.length - 1;

    if (fence) {
      const close = line.match(/^(\s*)(`{3,}|~{3,})([ \t]*)$/);
      if (
        close &&
        close[2]![0] === fence.char &&
        close[2]!.length >= fence.length
      ) {
        push(close[1]!, "plain");
        push(close[2]!, "fence-marker");
        push(close[3]!, "plain");
        fence = null;
      } else {
        push(line, "fence-line");
      }
      if (newline) push("\n", "plain");
      continue;
    }

    const openFence = line.match(/^(\s*)(`{3,}|~{3,})(.*)$/);
    if (openFence && !(openFence[2]![0] === "`" && openFence[3]!.includes("`"))) {
      push(openFence[1]!, "plain");
      push(openFence[2]!, "fence-marker");
      const info = openFence[3]!;
      const language = info.match(/^([ \t]*)(\S+)([ \t]*)$/);
      if (language) {
        push(language[1]!, "plain");
        push(language[2]!, "code-lang");
        push(language[3]!, "plain");
      } else {
        push(info, "plain");
      }
      fence = {
        char: openFence[2]![0] as "`" | "~",
        length: openFence[2]!.length,
      };
      if (newline) push("\n", "plain");
      continue;
    }

    if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
      push(line, "hr");
      if (newline) push("\n", "plain");
      continue;
    }

    const heading = line.match(/^( {0,3})(#{1,6})([ \t]+|$)(.*)$/);
    if (heading) {
      push(heading[1]!, "plain");
      push(heading[2]!, "heading-marker");
      push(heading[3]!, "plain");
      parseInline(heading[4]!, "heading", push, 0);
      if (newline) push("\n", "plain");
      continue;
    }

    const quote = line.match(/^( {0,3})(>+)([ \t]?)(.*)$/);
    if (quote) {
      push(quote[1]!, "plain");
      push(quote[2]!, "quote-marker");
      push(quote[3]!, "plain");
      // Quoted excerpts stay literal: no nested markdown, mentions or skills.
      push(quote[4]!, "quote");
      if (newline) push("\n", "plain");
      continue;
    }

    const list = line.match(/^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/);
    if (list) {
      push(list[1]!, "plain");
      push(list[2]!, "list-marker");
      push(list[3]!, "plain");
      const task = list[4]!.match(/^(\[[ xX]\])([ \t]+|$)(.*)$/);
      if (task) {
        push(task[1]!, "list-marker");
        push(task[2]!, "plain");
        parseInline(task[3]!, "plain", push, 0);
      } else {
        parseInline(list[4]!, "plain", push, 0);
      }
      if (newline) push("\n", "plain");
      continue;
    }

    parseInline(line, "plain", push, 0);
    if (newline) push("\n", "plain");
  }

  return parts;
}

function parseInline(
  text: string,
  base: ComposerMarkdownKind,
  push: Push,
  depth: number,
) {
  if (!text) return;
  if (text.length > MAX_INLINE_CHARS) {
    push(text, base);
    return;
  }
  let cursor = 0;
  let buffer = "";
  const flush = () => {
    if (!buffer) return;
    push(buffer, base);
    buffer = "";
  };

  while (cursor < text.length) {
    const char = text[cursor]!;

    if (
      char === "\\" &&
      cursor + 1 < text.length &&
      ESCAPABLE.test(text[cursor + 1]!)
    ) {
      buffer += text.slice(cursor, cursor + 2);
      cursor += 2;
      continue;
    }

    if (char === "`") {
      const ticks = runLength(text, cursor, "`");
      const close = findClosingBackticks(text, cursor + ticks, ticks);
      if (close > cursor + ticks) {
        flush();
        const marker = "`".repeat(ticks);
        push(marker, "code-marker");
        push(text.slice(cursor + ticks, close), "code");
        push(marker, "code-marker");
        cursor = close + ticks;
        continue;
      }
      buffer += text.slice(cursor, cursor + ticks);
      cursor += ticks;
      continue;
    }

    if (
      (char === "*" || char === "_") &&
      text[cursor + 1] === char &&
      depth < MAX_INLINE_DEPTH
    ) {
      const run = runLength(text, cursor, char);
      if (run >= 3) {
        const triple = char.repeat(3);
        const close = findClosingBold(text, cursor + 3, char, 3);
        if (close > cursor + 3) {
          flush();
          push(triple, "bold-marker");
          parseInline(text.slice(cursor + 3, close), "bold", push, depth + 1);
          push(triple, "bold-marker");
          cursor = close + 3;
          continue;
        }
      }
      if (run >= 2) {
        const double = char.repeat(2);
        if (canOpenBold(text, cursor, char)) {
          const close = findClosingBold(text, cursor + 2, char, 2);
          if (close > cursor + 2) {
            flush();
            push(double, "bold-marker");
            parseInline(text.slice(cursor + 2, close), "bold", push, depth + 1);
            push(double, "bold-marker");
            cursor = close + 2;
            continue;
          }
        }
        buffer += text.slice(cursor, cursor + run);
        cursor += run;
        continue;
      }
    }

    if (
      char === "~" &&
      text[cursor + 1] === "~" &&
      depth < MAX_INLINE_DEPTH
    ) {
      const close = findClosingTildes(text, cursor + 2);
      if (close > cursor + 2) {
        flush();
        push("~~", "strike-marker");
        parseInline(text.slice(cursor + 2, close), "strike", push, depth + 1);
        push("~~", "strike-marker");
        cursor = close + 2;
        continue;
      }
      buffer += "~~";
      cursor += 2;
      continue;
    }

    if (
      (char === "*" || char === "_") &&
      depth < MAX_INLINE_DEPTH &&
      canOpenItalic(text, cursor, char)
    ) {
      const close = findClosingItalic(text, cursor + 1, char);
      if (close > cursor + 1) {
        flush();
        push(char, "italic-marker");
        parseInline(text.slice(cursor + 1, close), "italic", push, depth + 1);
        push(char, "italic-marker");
        cursor = close + 1;
        continue;
      }
    }

    if (char === "[" && depth < MAX_INLINE_DEPTH) {
      const link = matchLink(text, cursor);
      if (link) {
        flush();
        push("[", "link-marker");
        parseInline(link.label, "link-label", push, depth + 1);
        push("](", "link-marker");
        push(link.url, "link-url");
        push(")", "link-marker");
        cursor = link.end;
        continue;
      }
    }

    buffer += char;
    cursor += 1;
  }

  flush();
}

function runLength(text: string, start: number, char: string): number {
  let end = start;
  while (end < text.length && text[end] === char) end += 1;
  return end - start;
}

function findClosingBackticks(
  text: string,
  from: number,
  length: number,
): number {
  let cursor = from;
  while (cursor < text.length) {
    const hit = text.indexOf("`", cursor);
    if (hit < 0) return -1;
    const run = runLength(text, hit, "`");
    if (run === length) return hit;
    cursor = hit + run;
  }
  return -1;
}

function canOpenBold(text: string, index: number, char: string): boolean {
  const next = text[index + 2];
  if (!next || /\s/.test(next)) return false;
  if (char !== "_") return true;
  const previous = text[index - 1];
  return !previous || !WORD_CHAR.test(previous);
}

function findClosingBold(
  text: string,
  from: number,
  char: string,
  length: number,
): number {
  const marker = char.repeat(length);
  let cursor = from;
  while (cursor < text.length) {
    const hit = text.indexOf(marker, cursor);
    if (hit < 0) return -1;
    const run = runLength(text, hit, char);
    const before = text[hit - 1];
    const after = text[hit + run];
    const cleanRun = run === length;
    const boundary =
      char !== "_" || (!after || !WORD_CHAR.test(after));
    if (cleanRun && boundary && before && !/\s/.test(before)) return hit;
    cursor = hit + run;
  }
  return -1;
}

function findClosingTildes(text: string, from: number): number {
  let cursor = from;
  while (cursor < text.length) {
    const hit = text.indexOf("~~", cursor);
    if (hit < 0) return -1;
    const before = text[hit - 1];
    const after = text[hit + 2];
    if (before && !/\s/.test(before) && after !== "~") return hit;
    cursor = hit + 2;
  }
  return -1;
}

function canOpenItalic(text: string, index: number, char: string): boolean {
  const next = text[index + 1];
  if (!next || /\s/.test(next) || next === char) return false;
  if (char === "*") {
    const previous = text[index - 1];
    return previous !== "*";
  }
  const previous = text[index - 1];
  return !previous || !WORD_CHAR.test(previous);
}

function findClosingItalic(
  text: string,
  from: number,
  char: string,
): number {
  let cursor = from;
  while (cursor < text.length) {
    const hit = text.indexOf(char, cursor);
    if (hit < 0) return -1;
    const run = runLength(text, hit, char);
    const before = text[hit - 1];
    const after = text[hit + run];
    const validRun = run === 1;
    const boundary =
      char !== "_" || !after || !WORD_CHAR.test(after);
    if (validRun && boundary && before && !/\s/.test(before)) return hit;
    cursor = hit + run;
  }
  return -1;
}

function matchLink(
  text: string,
  start: number,
): { label: string; url: string; end: number } | null {
  let depth = 0;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (char === "\\") {
      index += 1;
      continue;
    }
    if (char === "[") depth += 1;
    if (char === "]") {
      depth -= 1;
      if (depth !== 0) continue;
      if (text[index + 1] !== "(") return null;
      let cursor = index + 2;
      while (
        cursor < text.length &&
        text[cursor] !== ")" &&
        !/\s/.test(text[cursor]!)
      ) {
        cursor += 1;
      }
      if (text[cursor] !== ")") return null;
      const label = text.slice(start + 1, index);
      const url = text.slice(index + 2, cursor);
      if (!label || !url) return null;
      return { label, url, end: cursor + 1 };
    }
  }
  return null;
}
