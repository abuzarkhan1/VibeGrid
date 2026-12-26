import { invoke, isTauri } from "@tauri-apps/api/core";

export type PinnedMessageRecord = {
  readonly id: string;
  readonly scopeKey: string;
  readonly messageId: string;
  readonly snippet: string;
  readonly authorName: string;
  readonly pinnedAt: number;
};

const STORAGE_KEY = "vibegrid:crew-pinned-messages";

function readLocalPins(): Record<string, PinnedMessageRecord[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, PinnedMessageRecord[]>) : {};
  } catch {
    return {};
  }
}

function writeLocalPins(data: Record<string, PinnedMessageRecord[]>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
  }
}

export async function listPinnedMessages(scopeKey: string): Promise<PinnedMessageRecord[]> {
  if (isTauri()) {
    try {
      const rows = await invoke<unknown>("teammates_pins_list", { scopeKey });
      if (Array.isArray(rows)) return rows as PinnedMessageRecord[];
    } catch {
    }
  }
  const all = readLocalPins();
  return [...(all[scopeKey] ?? [])].sort((a, b) => b.pinnedAt - a.pinnedAt);
}

export async function togglePinnedMessage(input: {
  readonly scopeKey: string;
  readonly messageId: string;
  readonly snippet: string;
  readonly authorName: string;
}): Promise<{ readonly pinned: boolean; readonly list: PinnedMessageRecord[] }> {
  if (isTauri()) {
    try {
      const pinned = await invoke<boolean>("teammates_pins_toggle", {
        scopeKey: input.scopeKey,
        messageId: input.messageId,
        snippet: input.snippet,
        authorName: input.authorName,
      });
      const list = await listPinnedMessages(input.scopeKey);
      return { pinned: Boolean(pinned), list };
    } catch {
    }
  }
  const all = readLocalPins();
  const current = all[input.scopeKey] ?? [];
  const exists = current.some((p) => p.messageId === input.messageId);
  let next: PinnedMessageRecord[];
  if (exists) {
    next = current.filter((p) => p.messageId !== input.messageId);
  } else {
    const record: PinnedMessageRecord = {
      id: `pin-${input.scopeKey}-${input.messageId}`,
      scopeKey: input.scopeKey,
      messageId: input.messageId,
      snippet: input.snippet.trim().slice(0, 280),
      authorName: input.authorName,
      pinnedAt: Date.now(),
    };
    next = [record, ...current].slice(0, 100);
  }
  all[input.scopeKey] = next;
  writeLocalPins(all);
  return { pinned: !exists, list: next };
}

export async function removePinnedMessage(
  scopeKey: string,
  messageId: string,
): Promise<PinnedMessageRecord[]> {
  if (isTauri()) {
    try {
      await invoke("teammates_pins_remove", { scopeKey, messageId });
      return await listPinnedMessages(scopeKey);
    } catch {
    }
  }
  const all = readLocalPins();
  const next = (all[scopeKey] ?? []).filter((p) => p.messageId !== messageId);
  all[scopeKey] = next;
  writeLocalPins(all);
  return next;
}
