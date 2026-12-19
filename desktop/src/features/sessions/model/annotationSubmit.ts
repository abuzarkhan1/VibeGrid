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
