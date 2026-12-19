import { Change, diff, type DiffConfig } from "@codemirror/merge";

const SURROGATE_START = 0xd800;
const SURROGATE_SIZE = 0x800;
const MAX_LINE_IDS = 0x10000 - SURROGATE_SIZE;

const LINE_PASS: DiffConfig = { scanLimit: 5_000, timeout: 200 };

// EXTERNAL(CodeMirror): CodeMirror's default character-level diff exceeds scanLimit on large
// files with scattered edits and falls back to one coarse chunk, requiring a line-encoded
// DiffConfig.override.
export function lineDiff(a: string, b: string): readonly Change[] {
  const linesA = splitKeepingNewlines(a);
  const linesB = splitKeepingNewlines(b);
  const ids = new Map<string, number>();
  const encodedA = encode(linesA, ids);
  const encodedB = encodedA == null ? null : encode(linesB, ids);
  if (encodedA == null || encodedB == null) return diff(a, b, LINE_PASS);

  const offsetsA = offsets(linesA);
  const offsetsB = offsets(linesB);
  return diff(encodedA, encodedB, LINE_PASS).map(
    (change) =>
      new Change(
        offsetsA[change.fromA],
        offsetsA[change.toA],
        offsetsB[change.fromB],
        offsetsB[change.toB],
      ),
  );
}

export const LINE_DIFF_CONFIG: DiffConfig = { override: lineDiff };

function splitKeepingNewlines(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (;;) {
    const end = text.indexOf("\n", start);
    if (end < 0) break;
    lines.push(text.slice(start, end + 1));
    start = end + 1;
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

function encode(lines: readonly string[], ids: Map<string, number>): string | null {
  const units = new Array<number>(lines.length);
  for (let index = 0; index < lines.length; index += 1) {
    let id = ids.get(lines[index]);
    if (id == null) {
      id = ids.size;
      if (id >= MAX_LINE_IDS) return null;
      ids.set(lines[index], id);
    }
    units[index] = id < SURROGATE_START ? id : id + SURROGATE_SIZE;
  }
  let out = "";
  // EXTERNAL(JS Runtime): Spreading large arrays into String.fromCharCode(...) hits the
  // JavaScript engine's call-stack argument limit, so conversion must be chunked.
  for (let index = 0; index < units.length; index += 8192) {
    out += String.fromCharCode(...units.slice(index, index + 8192));
  }
  return out;
}

function offsets(lines: readonly string[]): number[] {
  const result = new Array<number>(lines.length + 1);
  result[0] = 0;
  for (let index = 0; index < lines.length; index += 1) {
    result[index + 1] = result[index] + lines[index].length;
  }
  return result;
}
