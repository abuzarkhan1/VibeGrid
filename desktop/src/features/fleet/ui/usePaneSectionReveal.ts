import { useEffect, useState } from "react";

export const PANES_REVEAL_DELAY_MS = 900;

export function usePaneSectionReveal(hasSelection: boolean): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!hasSelection) {
      setReady(false);
      return;
    }
    if (ready) return;
    const timer = window.setTimeout(
      () => setReady(true),
      PANES_REVEAL_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [hasSelection, ready]);
  return ready;
}
