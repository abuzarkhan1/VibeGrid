import type { Attachment } from "./session";

const pending = new Map<string, Attachment[]>();
const listeners = new Set<() => void>();

function announce(): void {
  for (const listener of listeners) listener();
}

export function pushPendingComposerAttachments(
  sessionId: string,
  attachments: readonly Attachment[],
): void {
  if (attachments.length === 0) return;
  const existing = pending.get(sessionId) ?? [];
  pending.set(sessionId, [...existing, ...attachments]);
  announce();
}

export function peekPendingComposerAttachments(
  sessionId: string | null | undefined,
): Attachment[] {
  if (!sessionId) return EMPTY;
  return pending.get(sessionId) ?? EMPTY;
}

export function takePendingComposerAttachments(
  sessionId: string,
): Attachment[] {
  const taken = pending.get(sessionId);
  if (!taken || taken.length === 0) return EMPTY;
  pending.delete(sessionId);
  announce();
  return taken;
}

export function subscribePendingComposerAttachments(
  listener: () => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const EMPTY: Attachment[] = [];
