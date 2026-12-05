// FILE: composerAttachments.ts
// Purpose: Attachments handed to a session's composer from outside it — a
//          routed screenshot today. The bridge holds them until the composer
//          consumes them, so the handoff works across mounts and tabs.
// Layer: Sessions (external store)

import type { Attachment } from "./session";

const pending = new Map<string, Attachment[]>();
const listeners = new Set<() => void>();

function announce(): void {
  for (const listener of listeners) listener();
}

/** Queue attachments for a composer; the composer consumes them on sight. */
export function pushPendingComposerAttachments(
  sessionId: string,
  attachments: readonly Attachment[],
): void {
  if (attachments.length === 0) return;
  const existing = pending.get(sessionId) ?? [];
  pending.set(sessionId, [...existing, ...attachments]);
  announce();
}

/** Stable snapshot for `useSyncExternalStore`. */
export function peekPendingComposerAttachments(
  sessionId: string | null | undefined,
): Attachment[] {
  if (!sessionId) return EMPTY;
  return pending.get(sessionId) ?? EMPTY;
}

/** Take (and clear) everything queued for this composer. */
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
