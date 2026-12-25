import type { Session } from "../../sessions/model/session";

export type TeammateVisualProof = {
  readonly id: string;
  readonly label: string;
  readonly path: string;
  readonly kind: "before" | "after" | "capture";
  readonly capturedAt: number;
};

const IMAGE_PATH_RE =
  /(?:^|[\s"'(`])((?:\/[^\s"'()`<>]+|[A-Za-z0-9._/-]+)\.(?:png|jpe?g|webp))(?=$|[\s"'`),.;:])/gi;

function inferProofKind(label: string, path: string): TeammateVisualProof["kind"] {
  const hay = `${label} ${path}`.toLowerCase();
  if (/\bbefore\b/.test(hay)) return "before";
  if (/\bafter\b|\bfixed\b|\bverified\b/.test(hay)) return "after";
  return "capture";
}

export function extractVisualProofFromSession(
  session: Session | undefined,
): TeammateVisualProof[] {
  if (!session) return [];
  const out: TeammateVisualProof[] = [];
  const seen = new Set<string>();

  for (const block of session.blocks) {
    const at = block.sentAt ?? block.startedAt ?? Date.now();
    for (const att of block.attachments ?? []) {
      if (att.kind !== "image" || !att.path) continue;
      if (seen.has(att.path)) continue;
      seen.add(att.path);
      out.push({
        id: `vp-${out.length}-${att.id}`,
        label: att.name || "Screenshot",
        path: att.path,
        kind: inferProofKind(att.name, att.path),
        capturedAt: at,
      });
    }
    const sources = [
      block.text,
      block.tool?.detail,
      ...(block.tool?.paths ?? []),
    ].filter(
      (s): s is string => typeof s === "string" && s.length > 0,
    );
    for (const src of sources) {
      let match: RegExpExecArray | null;
      IMAGE_PATH_RE.lastIndex = 0;
      while ((match = IMAGE_PATH_RE.exec(src)) !== null) {
        const candidate = match[1]!.trim();
        if (!candidate || seen.has(candidate)) continue;
        // Skip URLs; keep local screenshot paths captured by browser/tooling.
        if (/^https?:\/\//i.test(candidate)) continue;
        seen.add(candidate);
        const basename = candidate.split("/").pop() ?? "Screenshot";
        out.push({
          id: `vp-${out.length}-${basename}`,
          label: basename,
          path: candidate,
          kind: inferProofKind(block.tool?.title ?? basename, candidate),
          capturedAt: at,
        });
        if (out.length >= 6) return out;
      }
    }
  }
  return out;
}
