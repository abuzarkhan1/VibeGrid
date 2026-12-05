// The worker-health ladder has to keep running while the window is hidden: a
// stuck worker that needs the user is exactly the case where nobody is
// watching the app.
export function startHealthBeat(
  tick: () => Promise<unknown>,
  intervalMs: number,
): () => void {
  const timer = window.setInterval(() => {
    void tick().catch(console.error);
  }, intervalMs);
  return () => window.clearInterval(timer);
}
