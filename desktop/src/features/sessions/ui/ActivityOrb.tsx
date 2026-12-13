import { memo, useSyncExternalStore } from "react";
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

// The transcript announces meaningful activity separately from its animation.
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
  const paused = state === "listening" || motion === "reduced" || systemReduced;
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
