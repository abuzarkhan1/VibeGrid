import { useEffect, useState } from "react";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import { HARNESS_TITLE } from "../../sessions/model/session";
import { fleetStatusCounts } from "../model/fleetLifecycle";
import type { FleetState } from "../model/fleetTypes";

/**
 * Full-tab cover for a fleet that is still spawning. It is opaque on purpose:
 * a fleet pane's first seconds are a raw shell receiving the launch command,
 * and that bootstrap (terminal, echoed command, prompt, CLI startup) must not
 * be what the user sees after pressing Launch.
 */

/** Hold the cover after the last pane is ready so the CLI can paint first. */
export const FLEET_COVER_GRACE_MS = 1000;
/** Mirrors the `duration-300` fade below; the timer unmounts after it. */
export const FLEET_COVER_FADE_MS = 300;

type Stage = "covered" | "revealing" | "retired";

export function FleetLaunchCover({ fleet }: { fleet: FleetState }) {
  const counts = fleetStatusCounts(fleet.panes);
  const ready = counts.total - counts.ready;
  const done = counts.ready === 0;
  // A tab that mounts an already-settled fleet (switching back later) must
  // not flash the cover again.
  const [stage, setStage] = useState<Stage>(done ? "retired" : "covered");

  useEffect(() => {
    if (!done || stage !== "covered") return;
    const timer = window.setTimeout(
      () => setStage("revealing"),
      FLEET_COVER_GRACE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [done, stage]);

  useEffect(() => {
    if (stage !== "revealing") return;
    const timer = window.setTimeout(
      () => setStage("retired"),
      FLEET_COVER_FADE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [stage]);

  if (stage === "retired") return null;

  const harness = fleet.config.harnessId;
  const label = HARNESS_TITLE[harness];

  return (
    <div
      data-fleet-launch-cover
      data-fleet-cover-stage={stage}
      role="status"
      aria-live="polite"
      aria-busy={!done}
      className={`absolute inset-0 z-30 flex items-center justify-center bg-background-base px-8 transition-opacity duration-300 ease-out ${
        stage === "revealing" ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      <div className="flex w-full max-w-xs flex-col items-center text-center">
        <div className="relative mb-5 flex size-14 items-center justify-center rounded-2xl border border-stroke bg-content/5">
          <span className="absolute inset-0 animate-pulse rounded-2xl bg-accent/10" />
          <HarnessIcon harness={harness} className="relative size-7" />
        </div>
        <p className="text-[14px] font-medium text-content">
          Launching {counts.total}× {label}
        </p>
        <p className="mt-1 font-mono text-[11px] tabular-nums text-content/50">
          {ready === 0 ? "launching…" : `${ready}/${counts.total} ready`}
        </p>
        <div className="mt-4 flex w-full gap-1" aria-hidden>
          {Array.from({ length: counts.total }, (_, index) => (
            <span
              key={index}
              className={`h-1 flex-1 rounded-full transition-colors duration-300 ${
                index < ready ? "bg-accent" : "animate-pulse bg-content/10"
              }`}
              style={
                index < ready
                  ? undefined
                  : { animationDelay: `${(index % 4) * 150}ms` }
              }
            />
          ))}
        </div>
        <span className="mt-5 rounded-full border border-stroke px-2 py-0.5 text-[10px] font-medium text-content/45">
          {fleet.config.autonomous ? "Autonomous" : "Approval mode"}
        </span>
      </div>
    </div>
  );
}
