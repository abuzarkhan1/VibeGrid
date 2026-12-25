import { convertFileSrc } from "@tauri-apps/api/core";
import type { Block, Attachment } from "../../sessions/model/session";
import { attachmentPreviewSrc } from "../../sessions/model/attachments";
import { blockTime } from "./teammateThread.logic";
import type { TeammateDelegation, TeammateTask, TeammateWatch } from "./types";

export type LibraryKind = "media" | "link" | "file" | "artifact";
export type LibraryFilter = "all" | "media" | "links" | "files";
export type LibrarySort = "newest" | "oldest";

export type LibraryItem = {
  readonly id: string;
  readonly kind: LibraryKind;
  readonly blockId: string;
  readonly at: number;
  readonly title: string;
  readonly subtitle?: string;
  readonly url?: string;
  readonly path?: string;
  readonly src?: string;
  readonly artifactKind?: string;
};

const MARKDOWN_LINK_RE = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
const BARE_URL_RE = /https?:\/\/[^\s<>()[\]"]+/g;

function stripUrlPunctuation(raw: string): string {
  return raw.replace(/[.,;:!?'"`]+$/u, "");
}

function linkDomain(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function faviconUrl(url: string): string | undefined {
  try {
    return `${new URL(url).origin}/favicon.ico`;
  } catch {
    return undefined;
  }
}

function mediaSrc(att: Attachment): string | undefined {
  const preview = attachmentPreviewSrc(att);
  if (preview) return preview;
  if (att.data && att.data.startsWith("data:")) return att.data;
  if (att.path) return convertFileSrc(att.path);
  return undefined;
}

function looksLikeFilePath(value: string): boolean {
  if (value.startsWith("http://") || value.startsWith("https://")) return false;
  if (/\s/.test(value.trim())) return false;
  return value.includes("/") && value.length > 2 && value.length < 260;
}

export function extractLibraryItems(
  blocks: readonly Block[],
  now = Date.now(),
): LibraryItem[] {
  const out: LibraryItem[] = [];
  const seenLinks = new Set<string>();
  const linkIndexByUrl = new Map<string, number>();
  const seenFiles = new Set<string>();
  const seenArtifacts = new Set<string>();

  blocks.forEach((block, index) => {
    if (block.internal || block.draft) return;
    const at = blockTime(block, now - index);
    for (const att of block.attachments ?? []) {
      if (att.kind === "image") {
        const src = mediaSrc(att);
        out.push({
          id: `media:${block.id}:${att.id}`,
          kind: "media",
          blockId: block.id,
          at,
          title: att.name,
          ...(src ? { src } : {}),
        });
      } else if (att.path && !seenFiles.has(att.path)) {
        seenFiles.add(att.path);
        out.push({
          id: `file:${block.id}:${att.id}`,
          kind: "file",
          blockId: block.id,
          at,
          title: att.name,
          path: att.path,
          subtitle: att.path,
        });
      }
    }

    for (const card of block.artifactCards ?? []) {
      if (seenArtifacts.has(card.id)) continue;
      seenArtifacts.add(card.id);
      out.push({
        id: `artifact:${card.id}`,
        kind: "artifact",
        blockId: block.id,
        at,
        title: card.title,
        subtitle: card.kind,
        artifactKind: card.kind,
      });
    }

    for (const toolPath of block.tool?.paths ?? []) {
      if (!toolPath || seenFiles.has(toolPath) || toolPath.startsWith("http")) continue;
      seenFiles.add(toolPath);
      const name = toolPath.split("/").filter(Boolean).pop() ?? toolPath;
      out.push({
        id: `file:${block.id}:${toolPath}`,
        kind: "file",
        blockId: block.id,
        at,
        title: name,
        path: toolPath,
        subtitle: toolPath,
      });
    }

    if (!block.tool && block.text) {
      for (const match of block.text.matchAll(MARKDOWN_LINK_RE)) {
        const label = (match[1] ?? "").trim();
        const url = stripUrlPunctuation(match[2] ?? "");
        if (!url) continue;
        const existingIndex = linkIndexByUrl.get(url);
        if (existingIndex !== undefined) {
          const existing = out[existingIndex];
          if (
            label &&
            existing &&
            (existing.title === url || existing.title === linkDomain(url))
          ) {
            out[existingIndex] = { ...existing, title: label, subtitle: linkDomain(url) };
          }
          continue;
        }
        seenLinks.add(url);
        linkIndexByUrl.set(url, out.length);
        out.push({
          id: `link:${url}`,
          kind: "link",
          blockId: block.id,
          at,
          title: label || url,
          subtitle: linkDomain(url),
          url,
        });
      }
      for (const match of block.text.matchAll(BARE_URL_RE)) {
        const url = stripUrlPunctuation(match[0] ?? "");
        if (!url || seenLinks.has(url)) continue;
        seenLinks.add(url);
        linkIndexByUrl.set(url, out.length);
        out.push({
          id: `link:${url}`,
          kind: "link",
          blockId: block.id,
          at,
          title: linkDomain(url),
          subtitle: url,
          url,
        });
      }
      if (block.role === "assistant") {
        for (const code of block.text.matchAll(/`([^`\n]+)`/g)) {
          const candidate = (code[1] ?? "").trim();
          if (!looksLikeFilePath(candidate) || seenFiles.has(candidate)) continue;
          seenFiles.add(candidate);
          const name = candidate.split("/").filter(Boolean).pop() ?? candidate;
          out.push({
            id: `file:${block.id}:${candidate}`,
            kind: "file",
            blockId: block.id,
            at,
            title: name,
            path: candidate,
            subtitle: candidate,
          });
        }
      }
    }
  });

  return out;
}

export function filterLibraryItems(
  items: readonly LibraryItem[],
  input: { readonly query: string; readonly filter: LibraryFilter; readonly sort: LibrarySort },
): LibraryItem[] {
  const q = input.query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (input.filter === "media" && item.kind !== "media") return false;
    if (input.filter === "links" && item.kind !== "link") return false;
    if (input.filter === "files" && item.kind !== "file" && item.kind !== "artifact") return false;
    if (!q) return true;
    return (
      item.title.toLowerCase().includes(q) ||
      (item.subtitle ?? "").toLowerCase().includes(q) ||
      (item.url ?? "").toLowerCase().includes(q) ||
      (item.path ?? "").toLowerCase().includes(q)
    );
  });
  const sorted = [...filtered].sort((a, b) =>
    input.sort === "newest" ? b.at - a.at : a.at - b.at,
  );
  return sorted;
}

export function groupTasksByAge(
  tasks: readonly TeammateTask[],
  now = Date.now(),
): { readonly thisWeek: TeammateTask[]; readonly older: TeammateTask[] } {
  const cutoff = now - 7 * 86_400_000;
  const sorted = [...tasks].sort((a, b) => b.updatedAt - a.updatedAt);
  return {
    thisWeek: sorted.filter((t) => t.createdAt >= cutoff || t.updatedAt >= cutoff),
    older: sorted.filter((t) => t.createdAt < cutoff && t.updatedAt < cutoff),
  };
}

export function handoffsForTeammate(
  delegations: readonly TeammateDelegation[],
  teammateId: string,
): TeammateDelegation[] {
  return delegations
    .filter((d) => d.fromTeammateId === teammateId || d.toTeammateId === teammateId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function watchesForTeammate(
  watches: readonly TeammateWatch[],
  teammateId: string,
): TeammateWatch[] {
  return watches
    .filter((w) => w.teammateId === teammateId)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function watchRunsForTeammate(
  watches: readonly TeammateWatch[],
  teammateId: string,
): TeammateWatch[] {
  return watchesForTeammate(watches, teammateId).filter((w) => !!w.lastRunAt || !!w.lastOutcome);
}
