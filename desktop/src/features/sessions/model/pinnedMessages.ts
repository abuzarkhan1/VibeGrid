import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";

export type PinnedMessage = {
  sessionId: string;
  messageId: string;
  label: string;
  done: boolean;
  createdAt: number;
};

/** Labels are one-line rows in the environment panel. */
/** Auto-labels truncate shorter than the backend's rename cap (Rust 200). */
const LABEL_MAX = 80;
/** Matches LABEL_MAX in the Rust pinned_messages table. */
export const PINNED_LABEL_MAX_LENGTH = 200;
const EMPTY: PinnedMessage[] = [];

const cache = new Map<string, PinnedMessage[]>();
const loading = new Map<string, Promise<PinnedMessage[]>>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribePinnedMessages(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function peekPinnedMessages(sessionId: string): PinnedMessage[] | null {
  return cache.get(sessionId) ?? null;
}

export async function loadPinnedMessages(
  sessionId: string,
): Promise<PinnedMessage[]> {
  const cached = cache.get(sessionId);
  if (cached) return cached;
  const inflight = loading.get(sessionId);
  if (inflight) return inflight;
  const request = invoke<PinnedMessage[]>("pinned_messages_list", {
    sessionId,
  })
    .then((rows) => {
      loading.delete(sessionId);
      cache.set(sessionId, rows);
      emit();
      return rows;
    })
    .catch((error: unknown) => {
      loading.delete(sessionId);
      throw error;
    });
  loading.set(sessionId, request);
  return request;
}

function upsert(sessionId: string, pinned: PinnedMessage) {
  const rows = cache.get(sessionId) ?? [];
  const exists = rows.some((row) => row.messageId === pinned.messageId);
  cache.set(
    sessionId,
    exists
      ? rows.map((row) => (row.messageId === pinned.messageId ? pinned : row))
      : [...rows, pinned],
  );
  emit();
}

export async function pinMessage(
  sessionId: string,
  messageId: string,
  label: string,
): Promise<PinnedMessage> {
  const pinned = await invoke<PinnedMessage>("pinned_messages_add", {
    sessionId,
    messageId,
    label,
  });
  upsert(sessionId, pinned);
  return pinned;
}

export async function unpinMessage(
  sessionId: string,
  messageId: string,
): Promise<void> {
  await invoke("pinned_messages_remove", { sessionId, messageId });
  const rows = cache.get(sessionId);
  if (!rows) return;
  cache.set(
    sessionId,
    rows.filter((row) => row.messageId !== messageId),
  );
  emit();
}

export async function setPinnedMessageDone(
  sessionId: string,
  messageId: string,
  done: boolean,
): Promise<PinnedMessage> {
  const pinned = await invoke<PinnedMessage>("pinned_messages_set_done", {
    sessionId,
    messageId,
    done,
  });
  upsert(sessionId, pinned);
  return pinned;
}

export async function setPinnedMessageLabel(
  sessionId: string,
  messageId: string,
  label: string,
): Promise<PinnedMessage> {
  const pinned = await invoke<PinnedMessage>("pinned_messages_set_label", {
    sessionId,
    messageId,
    label,
  });
  upsert(sessionId, pinned);
  return pinned;
}

/** One readable line from a reply, for the pin's default label. */
export function pinLabelFor(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (!line) return "";
  return line.length <= LABEL_MAX
    ? line
    : `${line.slice(0, LABEL_MAX - 1).trimEnd()}…`;
}

export function usePinnedMessages(sessionId: string | null): PinnedMessage[] {
  const rows = useSyncExternalStore(
    subscribePinnedMessages,
    () => (sessionId ? peekPinnedMessages(sessionId) : null),
    () => null,
  );
  useEffect(() => {
    if (!sessionId) return;
    void loadPinnedMessages(sessionId).catch(() => undefined);
  }, [sessionId]);
  return rows ?? EMPTY;
}
