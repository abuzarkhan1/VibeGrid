import { useQuietSignature } from "../../themes/signature/effects";
import { memo, useSyncExternalStore } from "react";
import { useActiveTheme } from "../../themes/library";
import { SIGNATURE_ID } from "../../themes/signature/definition";
import { ThinkingOrb, type OrbState } from "thinking-orbs";
import {
  isLightScheme,
  SCHEME_CHANGE_EVENT,
} from "../../settings/model/appearance";
import { useWorkspaceStyle } from "../../settings/model/workspaceStyle";
import type { ActivityPhaseKind } from "../model/transcriptActivity";

export const activityOrbs = {
  research: "searching",
  edit: "shaping",
  run: "working",
  agent: "weaving",
  other: "connecting",
  think: "solving",
  note: "breathing",
} satisfies Record<ActivityPhaseKind, OrbState>;

const reduce = "(prefers-reduced-motion: reduce)";
function subscribe(change: () => void) {
  const media = window.matchMedia?.(reduce);
  media?.addEventListener?.("change", change);
  window.addEventListener(SCHEME_CHANGE_EVENT, change);
  return () => {
    media?.removeEventListener?.("change", change);
    window.removeEventListener(SCHEME_CHANGE_EVENT, change);
  };
}
const reduced = () => !!window.matchMedia?.(reduce)?.matches;

export const ActivityOrb = memo(function ActivityOrb({
  state,
  large = false,
}: {
  state: OrbState;
  large?: boolean;
}) {
  const light = useSyncExternalStore(subscribe, isLightScheme, () => false);
  const systemReduced = useSyncExternalStore(subscribe, reduced, () => true);
  const { motion } = useWorkspaceStyle();
  const quiet = useQuietSignature();
  const paused = quiet || state === "listening" || motion === "reduced" || systemReduced;
  const theme = useActiveTheme();
  if (theme?.id === SIGNATURE_ID) {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 48 24"
        width={large ? 48 : 28}
        height={large ? 24 : 16}
        className="vg-signal shrink-0 text-accent"
        data-orb={state}
        data-paused={paused}
        fill="none"
      >
        <path
          d="M4 18Q14 18 17 12T24 6T31 12T44 18"
          pathLength="48"
          stroke="currentColor"
          opacity=".35"
          strokeWidth="1.5"
        />
        {!paused && (
          <path
            className="vg-pulse"
            d="M4 18Q14 18 17 12T24 6T31 12T44 18"
            pathLength="48"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray="9 55"
          />
        )}
        <circle cx="4" cy="18" r="3" fill="currentColor" />
        <circle cx="24" cy="6" r="4" fill="var(--color-skill)" />
        <circle cx="44" cy="18" r="3" fill="var(--color-state-done)" />
      </svg>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="activity-orb"
      data-orb={state}
      data-paused={paused}
    >
      <ThinkingOrb
        state={state}
        theme={light ? "light" : "dark"}
        paused={paused}
        size={large ? 64 : 20}
        speed={0.88}
        dotSize={large ? 1.35 : 1.1}
        style={large ? { width: 48, height: 48 } : undefined}
      />
    </span>
  );
});
