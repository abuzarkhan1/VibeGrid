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
  const start = () => {
    for (const event of events) window.removeEventListener(event, onInput);
    if (settleTimer !== undefined) window.clearTimeout(settleTimer);
    settleTimer = undefined;
    schedule();
  };
  const onInput = () => start();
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
