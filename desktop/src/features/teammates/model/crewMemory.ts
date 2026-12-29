import { parseMemoryBullets } from "./memoryEntries";

export type MemoryMeta = {
  pinned?: boolean;
  created?: number;
  prepared?: number;
  expires?: string;
  source?: string;
};
export const projectKey = (cwd: string) =>
  "vibegrid:crew-project-memory:" + cwd;
export function readProjectMemory(cwd: string) {
  try {
    return (cwd && localStorage.getItem(projectKey(cwd))) || "";
  } catch {
    return "";
  }
}
export function memoryKey(scope: string, text: string) {
  const id = parseMemoryBullets("- " + text)[0]?.id;
  return "vibegrid:crew-memory-meta:" + scope + ":" + id;
}
export function readMeta(key: string): MemoryMeta {
  try {
    return JSON.parse(localStorage.getItem(key) || "{}") || {};
  } catch {
    return {};
  }
}
export function updateMeta(key: string, patch: MemoryMeta) {
  localStorage.setItem(key, JSON.stringify({ ...readMeta(key), ...patch }));
}
export function prepareMemory(
  scope: string,
  markdown: string,
  now = Date.now(),
) {
  const bullets = parseMemoryBullets(markdown);
  const lines = markdown.split(/\r?\n/);
  const pinned: string[] = [];
  for (const b of bullets) {
    const key = memoryKey(scope, b.text);
    const meta = readMeta(key);
    if (meta.expires && Date.parse(meta.expires + "T23:59:59.999") < now) {
      lines[b.lineIndex] = "";
      continue;
    }
    if (meta.pinned) {
      pinned.push(lines[b.lineIndex]!);
      lines[b.lineIndex] = "";
    }
    if (!meta.prepared || now - meta.prepared > 60000) {
      try {
        updateMeta(key, { prepared: now });
      } catch {}
    }
  }
  return [...pinned, ...lines].join("\n").trim();
}
