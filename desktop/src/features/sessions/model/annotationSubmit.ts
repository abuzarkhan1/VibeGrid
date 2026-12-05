// FILE: annotationSubmit.ts
// Purpose: How the browser pane hands annotated elements to their session's
//          composer path. The pane owns the session id; the session pane owns
//          submit — this tiny registry bridges the two without prop drilling.
// Layer: Shared runtime

type Submitter = (text: string) => void;

const submitters = new Map<string, Submitter>();

export function registerAnnotationSubmitter(
  sessionId: string,
  submitter: Submitter,
): void {
  submitters.set(sessionId, submitter);
}

export function unregisterAnnotationSubmitter(sessionId: string): void {
  if (submitters.get(sessionId)) submitters.delete(sessionId);
}

/** True when a session pane is mounted and can take the message. */
export function canSubmitAnnotations(sessionId: string | null | undefined): boolean {
  return !!sessionId && submitters.has(sessionId);
}

export function submitAnnotationMessage(
  sessionId: string | null | undefined,
  text: string,
): boolean {
  if (!sessionId) return false;
  const submitter = submitters.get(sessionId);
  if (!submitter) return false;
  submitter(text);
  return true;
}
