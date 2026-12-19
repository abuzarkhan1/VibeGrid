type RevealHandler = (line: number, column?: number) => void;

const handlers = new Map<string, RevealHandler>();
const pending = new Map<string, { line: number; column?: number }>();

export function registerEditorReveal(
  path: string,
  handler: RevealHandler,
): () => void {
  handlers.set(path, handler);
  const waiting = pending.get(path);
  pending.delete(path);
  if (waiting) handler(waiting.line, waiting.column);
  return () => {
    if (handlers.get(path) === handler) handlers.delete(path);
  };
}

export function requestEditorReveal(
  path: string,
  line: number,
  column?: number,
): boolean {
  const handler = handlers.get(path);
  if (handler) {
    handler(line, column);
    return true;
  }
  pending.set(path, { line, column });
  return false;
}

export function resetEditorReveal(): void {
  handlers.clear();
  pending.clear();
}
