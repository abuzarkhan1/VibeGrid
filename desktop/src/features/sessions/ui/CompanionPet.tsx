import { useWorkspaceStyle } from "../../settings/model/workspaceStyle";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  COMPANION_PET_DEFAULT,
  loadCompanionPet,
  subscribeCompanionPet,
} from "../../settings/model/appearance";
import {
  CLIMB_SEQUENCE_MS,
  ComposerClimbMascot,
} from "./ComposerClimbMascot";

export const PEEK_INITIAL_DELAY_MS = 1_500;
export const PEEK_INTERVAL_MS = 10 * 1_000;
export const PEEK_DURATION_MS = CLIMB_SEQUENCE_MS;

function useCompanionPetEnabled() {
  return useSyncExternalStore(
    subscribeCompanionPet,
    loadCompanionPet,
    () => COMPANION_PET_DEFAULT,
  );
}

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Composer climb-and-wave companion positioned at the top-right edge of the composer.
 * Plays the 5-act climbing sequence on entry and every interval (10s for preview),
 * staying strictly clear of the text input area.
 */
export function ComposerPeekPet() {
  const { motion } = useWorkspaceStyle();
  const enabled = useCompanionPetEnabled() && motion !== "reduced";
  const [peeking, setPeeking] = useState(false);
  const [cycle, setCycle] = useState(0);

  useEffect(() => {
    if (!enabled || prefersReducedMotion()) {
      setPeeking(false);
      return;
    }

    let peekEndTimer = 0;
    let nextPeekTimer = 0;

    const scheduleNext = (delay: number) => {
      window.clearTimeout(nextPeekTimer);
      nextPeekTimer = window.setTimeout(triggerPeek, delay);
    };

    const triggerPeek = () => {
      if (typeof document !== "undefined" && document.hidden) {
        scheduleNext(PEEK_INTERVAL_MS);
        return;
      }
      setCycle((n) => n + 1);
      setPeeking(true);
      window.clearTimeout(peekEndTimer);
      peekEndTimer = window.setTimeout(() => {
        setPeeking(false);
        scheduleNext(PEEK_INTERVAL_MS);
      }, PEEK_DURATION_MS);
    };

    scheduleNext(PEEK_INITIAL_DELAY_MS);

    return () => {
      window.clearTimeout(nextPeekTimer);
      window.clearTimeout(peekEndTimer);
    };
  }, [enabled]);

  if (!enabled) return null;

  return (
    <div
      data-companion-pet="composer"
      data-companion-state={peeking ? "peeking" : "hidden"}
      aria-hidden="true"
      className="pointer-events-none absolute right-5 bottom-[calc(100%-34px)] z-25 select-none"
    >
      {peeking ? <ComposerClimbMascot key={cycle} active={peeking} /> : null}
    </div>
  );
}
