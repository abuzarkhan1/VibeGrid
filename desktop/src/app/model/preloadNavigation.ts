/** Warm navigation code and data after the workspace has painted. */
export function preloadNavigationWhenIdle(
  preloaders: ReadonlyArray<() => Promise<unknown>>,
  {
    waitForInput = false,
    fallbackMs = 2500,
  }: { waitForInput?: boolean; fallbackMs?: number } = {},
): () => void {
  let frame: number;
  let idle: number | undefined;
  let timeout: number | undefined;
  let settleTimer: number | undefined;
  const events = ["pointerdown", "keydown", "wheel"] as const;
  const preload = () => {
    for (const load of preloaders) {
      // A failed warmup must not prevent opening a page on demand.
      void load().catch(() => undefined);
    }
  };
  const schedule = () => {
    if (typeof window.requestIdleCallback === "function") {
      idle = window.requestIdleCallback(preload, { timeout: 1000 });
    } else {
      timeout = window.setTimeout(preload, 0);
    }
  };
  // Warming nine screens competes with the chat the person is opening. Wait
  // for the first sign of use, so the first screen owns the thread.
  const start = () => {
    for (const event of events) window.removeEventListener(event, onInput);
    if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    settleTimer = undefined;
    schedule();
  };
  const onInput = () => start();
  // Effects can run before paint; allow the workspace to appear first.
  frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => {
      if (!waitForInput) {
        schedule();
        return;
      }
      for (const event of events)
        window.addEventListener(event, onInput, { passive: true });
      settleTimer = window.setTimeout(start, fallbackMs);
    });
  });
  return () => {
    cancelAnimationFrame(frame);
    if (idle !== undefined) window.cancelIdleCallback(idle);
    if (timeout !== undefined) window.clearTimeout(timeout);
    if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    for (const event of events) window.removeEventListener(event, onInput);
  };
}
