import { trackFeatureAction } from "../../telemetry/telemetry";
import { invoke } from "@tauri-apps/api/core";

export type MemoryEntry = {
  readonly id: string;
  readonly text: string;
  readonly lineIndex: number;
};

function stableEntryId(text: string, index: number): string {
  const norm = text.trim().toLowerCase().replace(/\s+/g, " ");
  let hash = 2166136261;
  for (let i = 0; i < norm.length; i += 1) {
    hash ^= norm.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `mem-${(hash >>> 0).toString(36)}-${index}`;
}

export function parseMemoryBullets(markdown: string): MemoryEntry[] {
  const lines = markdown.split(/\r?\n/);
  const entries: MemoryEntry[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^\s*[-*•]\s+(.+?)\s*$/.exec(lines[i]!);
    if (!match) continue;
    const text = match[1]!.trim();
    if (!text) continue;
    entries.push({
      id: stableEntryId(text, entries.length),
      text,
      lineIndex: i,
    });
  }
  return entries;
}

export function normalizeMemoryCandidate(raw: string): string {
  const singleLine = raw
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (singleLine.length <= 280) return singleLine;
  return `${singleLine.slice(0, 277).trimEnd()}…`;
}

export function appendMemoryBullet(markdown: string, rawText: string): string {
  const candidate = normalizeMemoryCandidate(rawText);
  if (!candidate) return markdown;
  const existing = parseMemoryBullets(markdown);
  const needle = candidate.toLowerCase();
  if (existing.some((entry) => entry.text.toLowerCase() === needle)) {
    return markdown;
  }
  const trimmed = markdown.trimEnd();
  if (!trimmed) {
    return `# Memory\n\n- ${candidate}\n`;
  }
  return `${trimmed}\n- ${candidate}\n`;
}

export function removeMemoryBullet(markdown: string, id: string): string {
  const entries = parseMemoryBullets(markdown);
  const target = entries.find((entry) => entry.id === id);
  if (!target) return markdown;
  const lines = markdown.split(/\r?\n/);
  lines.splice(target.lineIndex, 1);
  return `${lines.join("\n").trimEnd()}\n`;
}

export async function readSharedCrewMemoryStrict():Promise<string>{
 const raw=await invoke<unknown>("teammates_read_shared_memory");
 if(typeof raw!=="string")throw new Error("Team memory is unavailable. Retry before saving.");
 return raw;
}
export async function readSharedCrewMemory(): Promise<string> {
  try {
    const raw = await invoke<unknown>("teammates_read_shared_memory");
    return typeof raw === "string" ? raw : "";
  } catch {
    return "";
  }
}

export async function writeSharedCrewMemory(
  content: string,
  action: "memory_saved" | "memory_deleted" = "memory_saved",
): Promise<string> {
  const hash = await invoke<string>("teammates_write_shared_memory", { content });
  trackFeatureAction("memory", action);
  return hash;
}
