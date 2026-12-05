import { Bot } from "../../../shared/ui/icons";
import { OverlayNav } from "../../../app/shell/TitleBar";
import { WindowControls } from "../../../app/shell/WindowControls";
import { IS_MAC } from "../../../platform/tauri/platform";
import { useEffect, useState, useSyncExternalStore } from "react";
import { HarnessIcon } from "../../sessions/ui/HarnessIcon";
import {
  HARNESS_TITLE,
  HARNESSES,
  type HarnessId,
} from "../../sessions/model/session";
import {
  hasProbedHarnessAvailability,
  harnessUnavailableHint,
  isHarnessAvailable,
  probeHarnessAvailability,
  subscribeHarnessAvailability,
} from "../../../integrations/harness/core/availability";
import { getHarnessAvailabilitySnapshot } from "../../../integrations/harness/core/availabilityState";
import {
  effectiveAutonomy,
  LAUNCH_FLAGS,
} from "../../../integrations/harness/core/launchFlags";
import { saveFleetAutonomous, useFleetAutonomous } from "../model/fleetPrefs";
import { FLEET_MEMORY_NOTICE_PANES } from "../model/fleetTypes";
import { PaneCountSelector } from "./PaneCountSelector";
import { usePaneSectionReveal } from "./usePaneSectionReveal";

/**
 * The Agents launch page: pick an installed harness, a pane count, and an
 * access posture, then run the selected agent in each terminal pane.
 */

export type FleetLaunchRequest = {
  harnessId: HarnessId;
  paneCount: number;
  autonomous: boolean;
};

type Props = {
  tabbed?: boolean;
  besideRail?: boolean;
  compactRail?: boolean;
  cwd?: string;
  onClose: () => void;
  onToggleSidebar?: () => void;
  onLaunchFleet: (request: FleetLaunchRequest) => void | Promise<void>;
};

export function AgentsView({
  tabbed = false,
  besideRail = false,
  compactRail = false,
  cwd,
  onClose,
  onToggleSidebar,
  onLaunchFleet,
}: Props) {
  return (
    <div
      role="region"
      aria-label="Agents"
      data-app-agents
      className="flex min-h-0 min-w-0 flex-1 flex-col text-content"
    >
      {!tabbed ? (
        <div
          data-app-view-header
          className="flex h-9 shrink-0 select-none items-center border-b border-stroke"
          data-tauri-drag-region="deep"
        >
          {IS_MAC && compactRail ? <div className="w-4 shrink-0" /> : null}
          {IS_MAC && !besideRail ? <div className="w-[78px] shrink-0" /> : null}
          {besideRail ? null : (
            <OverlayNav onBack={onClose} onToggleSidebar={onToggleSidebar} />
          )}
          <div className="flex min-w-0 flex-1 items-center gap-2 px-3 text-[13px]">
            <Bot
              className="size-3.5 shrink-0 text-content/45"
              strokeWidth={1.75}
            />
            <span className="min-w-0 truncate text-content">Agents</span>
          </div>
          {IS_MAC ? null : <WindowControls />}
        </div>
      ) : null}
      <AgentsContent cwd={cwd} onLaunchFleet={onLaunchFleet} />
    </div>
  );
}

const PROJECT_LABEL =
  "text-[11px] font-semibold uppercase tracking-wide text-content-muted";

function AgentsContent({
  cwd,
  onLaunchFleet,
}: Pick<Props, "cwd" | "onLaunchFleet">) {
  // The snapshot is a version token: subscribing re-renders on probe results,
  // while the per-harness reads below go through isHarnessAvailable.
  const availabilityVersion = useSyncExternalStore(
    subscribeHarnessAvailability,
    getHarnessAvailabilitySnapshot,
    getHarnessAvailabilitySnapshot,
  );
  const probed = hasProbedHarnessAvailability();
  useEffect(() => {
    void probeHarnessAvailability();
  }, []);

  const [selected, setSelected] = useState<HarnessId | null>(null);
  const [count, setCount] = useState(4);
  // The switch reads the selected harness's sticky mode; before a pick it
  // follows a fixed harness so the hook keeps a stable subscription.
  const toggleAutonomous = useFleetAutonomous(selected ?? "claude");
  const panesReady = usePaneSectionReveal(selected !== null);
  // Orca rule: the launch stays gated until the picker has revealed, so the
  // click always launches the posture the user actually sees.
  const revealPending = selected !== null && !panesReady;

  // A harness that disappears between renders (uninstalled while open)
  // must not stay selected.
  useEffect(() => {
    if (selected && !isHarnessAvailable(selected)) setSelected(null);
  }, [availabilityVersion, selected]);

  const launch = () => {
    if (!selected) return;
    void onLaunchFleet({
      harnessId: selected,
      paneCount: count,
      autonomous: effectiveAutonomy(selected, toggleAutonomous),
    });
  };

  const flags = selected ? LAUNCH_FLAGS[selected] : null;
  const label = selected ? HARNESS_TITLE[selected] : "";
  const autonomousOn = flags?.mode === "always" ? true : toggleAutonomous;
  const statusLine = !flags
    ? ""
    : flags.mode === "flag"
      ? autonomousOn
        ? "The CLI starts with its permission prompts disabled in every pane."
        : "The CLI starts with its normal permission settings in every pane."
      : flags.mode === "always"
        ? `${label} starts in Full access and manages approvals in its own auto mode.`
        : flags.mode === "config"
          ? `${label} uses the permission settings in its own configuration.`
          : `${label} starts with its default permission settings.`;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-10 px-8 pb-24 pt-10">
        <div className="space-y-1">
          <h1 className="text-[15px] font-semibold">Agents</h1>
          <p className="text-[13px] text-content/60">
            Launch coding agents in terminal panes in {projectName(cwd)}.
          </p>
        </div>

        <section className="space-y-3">
          <h2 className={PROJECT_LABEL}>Harnesses</h2>
          {probed ? (
            <div className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3">
              {HARNESSES.map((harnessId) => (
                <HarnessCard
                  key={harnessId}
                  harnessId={harnessId}
                  selected={selected === harnessId}
                  onSelect={() => setSelected(harnessId)}
                />
              ))}
            </div>
          ) : (
            <div
              role="status"
              aria-busy="true"
              aria-label="Checking installed harnesses"
              className="grid w-full grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-3"
            >
              {HARNESSES.map((harnessId) => (
                <div
                  key={harnessId}
                  className="h-13 animate-pulse rounded-md border border-stroke bg-content/5"
                />
              ))}
            </div>
          )}
        </section>

        {selected ? (
          <section className="space-y-3">
            <h2 className={PROJECT_LABEL}>Panes</h2>
            {panesReady ? (
              <div>
                <PaneCountSelector count={count} onCountChange={setCount} />
              </div>
            ) : (
              <div
                role="status"
                aria-busy="true"
                aria-label="Preparing pane picker"
                className="grid w-full max-w-[420px] grid-cols-8 gap-1"
              >
                {Array.from({ length: 16 }, (_, index) => (
                  <div
                    key={index}
                    className="h-8 animate-pulse rounded-md border border-stroke bg-content/5"
                  />
                ))}
              </div>
            )}
          </section>
        ) : null}

        {selected && panesReady ? (
          <section className="space-y-3">
            <h2 className={PROJECT_LABEL}>Permissions</h2>
            <div
              className={`flex items-start justify-between gap-4 rounded-md border px-3 py-2.5 ${
                flags?.mode !== "unverified" &&
                flags?.mode !== "config" &&
                autonomousOn
                  ? "border-state-waiting/40"
                  : "border-stroke"
              }`}
            >
              <div className="min-w-0 space-y-0.5">
                <p className="text-[13px] font-medium">
                  Autonomous — skip permission prompts
                </p>
                <p className="text-xs text-content/60">{statusLine}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-label={`Autonomous mode for ${label}`}
                aria-checked={autonomousOn}
                disabled={!flags || flags.mode !== "flag"}
                onClick={() =>
                  selected && saveFleetAutonomous(selected, !toggleAutonomous)
                }
                className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors duration-150 ease-out active:scale-[0.96] ${
                  autonomousOn ? "bg-accent" : "bg-content/20"
                } ${!flags || flags.mode !== "flag" ? "cursor-default opacity-50" : ""}`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white transition-transform duration-150 ease-out ${
                    autonomousOn ? "translate-x-4" : "translate-x-0"
                  }`}
                />
              </button>
            </div>
          </section>
        ) : null}

        {count >= FLEET_MEMORY_NOTICE_PANES ? (
          <p role="status" className="text-xs text-state-waiting-fg">
            {count} terminals will start {count} agent processes — expect
            roughly {count >= 12 ? "4–6 GB" : "2–3 GB"} of extra RAM.
          </p>
        ) : null}

        <div>
          <button
            type="button"
            disabled={!selected || revealPending}
            onClick={launch}
            className={`inline-flex items-center rounded-md px-4 text-[12px] font-medium transition-colors ${
              selected && !revealPending
                ? "h-8 bg-content text-background-base hover:bg-content/80"
                : "h-8 cursor-default bg-content/10 text-content/50"
            }`}
          >
            {selected
              ? `Launch ${count}× ${HARNESS_TITLE[selected]}`
              : "Select an installed harness to launch"}
          </button>
        </div>
      </div>
    </div>
  );
}

function HarnessCard({
  harnessId,
  selected,
  onSelect,
}: {
  harnessId: HarnessId;
  selected: boolean;
  onSelect: () => void;
}) {
  const title = HARNESS_TITLE[harnessId];
  if (isHarnessAvailable(harnessId)) {
    return (
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className={`flex w-full items-center gap-3 rounded-md border px-3 py-2.5 text-left transition-colors ${
          selected
            ? "border-accent bg-accent/10"
            : "border-stroke hover:bg-content/10"
        }`}
      >
        <HarnessIcon harness={harnessId} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
          {title}
        </span>
        <span className="shrink-0 rounded bg-state-done/15 px-1.5 py-px text-[10px] font-semibold text-state-done">
          Installed
        </span>
      </button>
    );
  }
  // A div, not a disabled button: the hint text inside must stay selectable.
  return (
    <div
      title={harnessUnavailableHint(harnessId)}
      className="flex w-full items-center gap-3 rounded-md border border-stroke px-3 py-2.5 text-left opacity-60"
    >
      <HarnessIcon harness={harnessId} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">{title}</span>
        <span className="block truncate text-[11px] text-content-muted">
          {harnessUnavailableHint(harnessId)}
        </span>
      </span>
    </div>
  );
}

function projectName(cwd?: string): string {
  if (!cwd) return "this project";
  const parts = cwd.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? cwd;
}
