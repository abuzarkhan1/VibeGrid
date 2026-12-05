import { useEffect, useState } from "react";

/** How long the preparing placeholder shows before the pane picker animates in. */
export const PANES_REVEAL_DELAY_MS = 900;

/**
 * Gate the pane picker behind a short preparing beat once a harness is picked.
 * The beat is presentation-only — launching itself stays event-driven. Picking
 * a different harness while the picker is shown never restarts it; deselecting
 * rewinds the gate so the next pick replays the beat.
 */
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
