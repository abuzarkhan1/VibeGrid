export function joinStreamText(existing: string, incoming: string): string {
  if (!incoming) return existing;
  if (!existing) return incoming;
  if (incoming === existing) {
    // EXTERNAL(Markdown): A repeated single '\n' token in a stream can be a Markdown paragraph
    // break rather than a provider resending a completed snapshot, unlike longer exact-repeat
    // chunks.
    return incoming.length <= 1 ? existing + incoming : existing;
  }
  if (incoming.length > existing.length && incoming.startsWith(existing)) {
    return incoming;
  }
  if (
    existing.length > incoming.length &&
    existing.startsWith(incoming) &&
    existing.slice(incoming.length).trim() === ""
  ) {
    return existing;
  }
  return existing + incoming;
}

export function snapshotRemainder(already: string, snapshot: string): string {
  if (!snapshot) return "";
  if (!already) return snapshot;
  if (snapshot === already) return "";
  if (snapshot.startsWith(already)) return snapshot.slice(already.length);
  if (already.startsWith(snapshot)) return "";
  return snapshot;
}

export function streamTextDelta(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export const mergeStream = joinStreamText;
