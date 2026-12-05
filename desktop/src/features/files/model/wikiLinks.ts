/** Pure `[[target|label]]` parsing shared by the chat renderer and its tests. */

export type WikiLink = {
  /** Offset of the opening `[[` in the scanned source. */
  start: number;
  /** Offset just past the closing `]]`. */
  end: number;
  /** Target as written, e.g. `dir/a#H2`. */
  target: string;
  /** Workspace-relative path with the Markdown default applied, `dir/a.md`. */
  path: string;
  anchor?: string;
  /** Display text: the label when present, otherwise the target as written. */
  label: string;
};

const WIKI = /^\[\[([^\]\n|]+)(?:\|([^\]\n|]+))?\]\]/;
const ESCAPED_SYNTAX = /\\[\[\]|]/;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const DRIVE = /^[a-z]:[\\/]/i;

/** Resolve the target inside `[[...]]`; URLs and empty targets stay literal. */
export function parseWikiTarget(
  raw: string,
): { path: string; anchor?: string } | undefined {
  let target = raw.trim();
  if (!target) return undefined;
  if (SCHEME.test(target) && !DRIVE.test(target)) return undefined;
  let anchor: string | undefined;
  const hash = target.indexOf("#");
  if (hash >= 0) {
    anchor = target.slice(hash + 1).trim() || undefined;
    target = target.slice(0, hash).trim();
    if (!target) return undefined;
  }
  const path = /\.[^/\\]+$/.test(target) ? target : `${target}.md`;
  return anchor ? { path, anchor } : { path };
}

/** Wiki links in a Markdown source, skipping code, escapes, embeds and URLs. */
export function findWikiLinks(source: string): WikiLink[] {
  const links: WikiLink[] = [];
  let fence: { marker: string; length: number } | undefined;
  let offset = 0;
  for (const line of source.split("\n")) {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1]!.startsWith(fence.marker) &&
        fenceMatch[1]!.length >= fence.length
      ) {
        fence = undefined;
      }
    } else if (fenceMatch) {
      fence = { marker: fenceMatch[1]![0]!, length: fenceMatch[1]!.length };
    } else {
      scanLine(line, offset, links);
    }
    offset += line.length + 1;
  }
  return links;
}

function scanLine(line: string, base: number, out: WikiLink[]) {
  let at = 0;
  while (at < line.length) {
    if (line[at] === "`") {
      const run = backtickRun(line, at);
      const close = closingBackticks(line, at + run, run);
      at = close === -1 ? at + run : close + run;
      continue;
    }
    const match =
      line[at] === "[" && line[at + 1] === "[" ? WIKI.exec(line.slice(at)) : null;
    const escaped =
      at > 0 && line[at - 1] === "!" ? true : isEscaped(line, at);
    if (!match || escaped || ESCAPED_SYNTAX.test(match[0])) {
      at += line[at] === "[" ? 2 : 1;
      continue;
    }
    const target = match[1]!.trim();
    const parsed = parseWikiTarget(target);
    if (parsed) {
      out.push({
        start: base + at,
        end: base + at + match[0].length,
        target,
        path: parsed.path,
        ...(parsed.anchor ? { anchor: parsed.anchor } : {}),
        label: (match[2] ?? target).trim(),
      });
    }
    at += match[0].length;
  }
}

function isEscaped(line: string, at: number): boolean {
  let slashes = 0;
  while (line[--at] === "\\") slashes++;
  return slashes % 2 === 1;
}

function backtickRun(line: string, at: number): number {
  let run = 0;
  while (line[at + run] === "`") run++;
  return run;
}

function closingBackticks(line: string, from: number, length: number): number {
  let at = from;
  while (at < line.length) {
    const next = line.indexOf("`", at);
    if (next === -1) return -1;
    const run = backtickRun(line, next);
    if (run === length) return next;
    at = next + run;
  }
  return -1;
}
