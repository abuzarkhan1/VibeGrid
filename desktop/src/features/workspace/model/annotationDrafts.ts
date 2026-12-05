// FILE: annotationDrafts.ts
// Purpose: Captured annotations per session, held outside React so the pane
//          chrome, the picker poll, and a banner can share one list.
// Layer: Workspace (external store)

import type { BrowserAnnotation } from "../../../platform/tauri/browserAnnotations";

const drafts = new Map<string, BrowserAnnotation[]>();
const listeners = new Set<() => void>();
const EMPTY: BrowserAnnotation[] = [];

function announce(): void {
  for (const listener of listeners) listener();
}

/** Stable snapshot per store version — required by `useSyncExternalStore`. */
export function annotationDrafts(
  sessionId: string | null | undefined,
): BrowserAnnotation[] {
  if (!sessionId) return EMPTY;
  return drafts.get(sessionId) ?? EMPTY;
}

export function addAnnotationDrafts(
  sessionId: string,
  incoming: readonly BrowserAnnotation[],
): BrowserAnnotation[] {
  if (incoming.length === 0) return annotationDrafts(sessionId);
  const existing = drafts.get(sessionId) ?? [];
  const seen = new Set(existing.map((annotation) => annotation.id));
  const next = [...existing];
  for (const annotation of incoming) {
    if (seen.has(annotation.id)) continue;
    seen.add(annotation.id);
    next.push(annotation);
  }
  drafts.set(sessionId, next);
  announce();
  return next;
}

export function removeAnnotationDraft(
  sessionId: string,
  id: string,
): BrowserAnnotation[] {
  const next = (drafts.get(sessionId) ?? []).filter(
    (annotation) => annotation.id !== id,
  );
  drafts.set(sessionId, next);
  announce();
  return next;
}

export function clearAnnotationDrafts(sessionId: string): BrowserAnnotation[] {
  drafts.delete(sessionId);
  announce();
  return [];
}

export function subscribeAnnotationDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Marker projection payload for the in-page badges, keyed oldest-first. */
export function annotationMarkers(
  sessionId: string | null | undefined,
): { selector: string; comment: string; index: number }[] {
  return annotationDrafts(sessionId).map((annotation, index) => ({
    selector: annotation.selector,
    comment: annotation.comment.slice(0, 80),
    index: index + 1,
  }));
}
