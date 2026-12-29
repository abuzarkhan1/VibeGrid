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
    } catch {}
  }
  return ops;
}

export function canvasMessageStream(turnId: string, emit = publishDraft) {
  const marker = "<<<canvas-preview>>>";
  const end = "<<<end-preview>>>";
  let buffer = "",
    inside = false,
    index = 0,
    oversize = false;
  function pendingPrefix(token: string) {
    for (let n = Math.min(buffer.length, token.length - 1); n > 0; n--)
      if (buffer.endsWith(token.slice(0, n))) return n;
    return 0;
  }
  return (chunk: string | null): string => {
    if (chunk === null) {
      const remainder = inside ? "" : buffer;
      buffer = "";
      inside = false;
      return remainder;
    }
    buffer += chunk;
    let visible = "";
    while (buffer) {
      if (!inside) {
        const at = buffer.indexOf(marker);
        if (at < 0) {
          const cut = buffer.length - pendingPrefix(marker);
          visible += buffer.slice(0, cut);
          buffer = buffer.slice(cut);
          break;
        }
        visible += buffer.slice(0, at);
        buffer = buffer.slice(at + marker.length);
        inside = true;
        oversize = false;
        index++;
      }
      const stop = buffer.indexOf(end);
      const raw = buffer.slice(
        0,
        stop < 0 ? buffer.length - pendingPrefix(end) : stop,
      );
      if (raw.length > 256 * 1024) oversize = true;
      if (!oversize && raw.trimStart().startsWith("{"))
        emit({
          id: turnId + "-" + index,
          name: "canvas_put_view",
          partialJson: raw,
        });
      if (stop < 0) {
        if (oversize) buffer = buffer.slice(raw.length);
        break;
      }
      buffer = buffer.slice(stop + end.length);
      inside = false;
    }
    return visible;
  };
}
