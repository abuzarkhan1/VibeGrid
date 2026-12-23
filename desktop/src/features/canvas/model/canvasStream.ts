// Tool JSON arrives in arbitrary chunks, including in the middle of an
// escape sequence. Only read complete scalar fields and the live HTML prefix.
export function draftInput(raw: string) {
  if (raw.length > 256 * 1024) return null;
  const fields: Record<string, string> = Object.create(null);
  const pattern = /"(workId|pageId|frameId|title|html|css|group)"\s*:\s*"/g;
  let hit: RegExpExecArray | null;
  while ((hit = pattern.exec(raw))) {
    const start = pattern.lastIndex;
    let i = start;
    for (; i < raw.length; i++) {
      if (raw[i] === "\\") {
        i++;
        continue;
      }
      if (raw[i] === '"') break;
    }
    const key = hit[1];
    if (i >= raw.length && key !== "html") break;
    try {
      fields[key] = JSON.parse('"' + raw.slice(start, i) + '"');
    } catch {
      break;
    }
    pattern.lastIndex = i + 1;
  }
  if (!fields.workId || !fields.pageId) return null;
  return fields;
}

export const streamEvent = "vibegrid:canvas-draft";
export function publishDraft(tool: {
  name: string;
  partialJson: string;
  id: string;
}) {
  if (
    typeof window === "undefined" ||
    !/(^|__)canvas_(put_view|edit_layers)$/.test(tool.name)
  )
    return;
  window.dispatchEvent(
    new CustomEvent(streamEvent, {
      detail: { raw: tool.partialJson, id: tool.id },
    }),
  );
}

// Read complete operations and the current text/markup prefix. This is only
// for the isolated preview. The bridge requires a complete validated batch.
export function draftOperations(raw: string) {
  if (raw.length > 256 * 1024) return [];
  const match = /"operations"\s*:\s*\[/.exec(raw);
  if (!match) return [];
  const ops: unknown[] = [];
  let depth = 0,
    start = 0,
    quoted = false,
    quoteStart = 0;
  for (let i = match.index + match[0].length; i < raw.length; i++) {
    const c = raw[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') {
      quoted = true;
      quoteStart = i;
    } else if (c === "{") {
      if (depth++ === 0) start = i;
    } else if (c === "}" && --depth === 0) {
      try {
        ops.push(JSON.parse(raw.slice(start, i + 1)));
      } catch {
        return ops;
      }
    } else if (c === "]" && !depth) return ops;
  }
  if (
    depth === 1 &&
    quoted &&
    /"(html|text)"\s*:\s*$/.test(raw.slice(start, quoteStart))
  ) {
    try {
      const op = JSON.parse(raw.slice(start) + '"}');
      if (["set_text", "insert_html", "replace_html"].includes(op.op))
        ops.push(op);
    } catch {
      /* An incomplete escape will be resolved on the next chunk. */
    }
  }
  return ops;
}
