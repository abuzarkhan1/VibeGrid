export function startHealthBeat(
  tick: () => Promise<unknown>,
  intervalMs: number,
): () => void {
  const timer = window.setInterval(() => {
    void tick().catch(console.error);
  }, intervalMs);
  return () => window.clearInterval(timer);
}
