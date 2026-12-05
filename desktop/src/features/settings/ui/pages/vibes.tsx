// FILE: pages/monos.tsx
// Purpose: One Settings page, split out of SettingsView so the shell owns the
//          navigation, the header and search, and each page owns its own rows.
// Layer: Settings UI
// Exports: MonosPage

import { RotateCcw } from "../../../../shared/ui/icons";
import { useMemo, useSyncExternalStore } from "react";
import { IS_MAC } from "../../../../platform/tauri/platform";
import {
  saveRailMonosPinned,
  useRailMonosPinned,
} from "../../model/displayPrefs";
import { ProjectDot } from "../../../projects/ui/ProjectDot";
import {
  defaultVibeName,
  listVibes,
  vibeLook,
  vibeProjectsPhrase,
  vibesSnapshot,
  subscribeVibes,
  updateVibe,
  type Vibe,
} from "../../../vibes/model/vibe";
import { resetVibeDefaults } from "../../../vibes/model/vibeFiles";
import { ConfirmReset } from "../../../vibes/ui/ConfirmReset";
import {
  loadMonosEnabled,
  loadMonoMenuBarIcon,
  saveMonoMenuBarIcon,
  subscribeMonoMenuBarIcon,
  saveMonosEnabled,
  subscribeMonosEnabled,
} from "../../model/settings";
import { Group, Row, Toggle } from "../settingsPrimitives";

/** Monos on or off, and each Mono the user has. */
export function MonosPage() {
  const enabled = useSyncExternalStore(
    subscribeMonosEnabled,
    loadMonosEnabled,
    () => true,
  );
  const menuBarIcon = useSyncExternalStore(
    subscribeMonoMenuBarIcon,
    loadMonoMenuBarIcon,
    () => true,
  );
  const railPinned = useRailMonosPinned();
  const snapshot = useSyncExternalStore(subscribeVibes, vibesSnapshot);
  const monos = useMemo(() => listVibes(), [snapshot]);

  return (
    <>
      <Group title="Vibes">
        <Row id="monos-enabled" label="Show Vibes">
          <Toggle label="Show Vibes" on={enabled} onChange={saveMonosEnabled} />
        </Row>
        <Row id="rail-monos-pinned" label="Pin Vibes to the icon rail">
          <Toggle
            label="Pin Vibes to the icon rail"
            on={railPinned}
            onChange={saveRailMonosPinned}
            disabled={!enabled}
          />
        </Row>
        {IS_MAC && (
          <Row id="mono-menu-bar-icon" label="Menu bar icon">
            <Toggle
              label="Menu bar icon"
              on={menuBarIcon}
              onChange={saveMonoMenuBarIcon}
            />
          </Row>
        )}
      </Group>
      <Group
        id="mono-list"
        title="Your Vibes"
        description="Choose which Vibe sessions appear in the sidebar. Hidden sessions remain available from the Vibe’s chat."
      >
        {monos.length ? (
          monos.map((mono) => <MonoRow key={mono.id} mono={mono} />)
        ) : (
          <p className="px-4 py-3.5 text-[12px] text-content-muted">
            No Vibes yet.
          </p>
        )}
      </Group>
    </>
  );
}

function MonoRow({ mono }: { mono: Vibe }) {
  const look = vibeLook(mono);
  return (
    <Row
      label={
        <span className="flex min-w-0 items-center gap-2">
          <ProjectDot color={look.color} className="size-4 shrink-0" />
          <span className="truncate">{look.name}</span>
        </span>
      }
      description={
        look.projects.length
          ? `Works on ${vibeProjectsPhrase(look.projects)}`
          : "No projects yet"
      }
    >
      <span className="text-[12px] leading-5 text-content-muted">
        Show sessions in sidebar
      </span>
      <Toggle
        label={`Show sessions started by ${look.name} in sidebar`}
        on={mono.showStartedSessionsInSidebar === true}
        onChange={(on) =>
          updateVibe(mono.id, (entry) => ({
            ...entry,
            showStartedSessionsInSidebar: on,
          }))
        }
      />
      <ConfirmReset
        label="Reset Vibe"
        title={`Reset ${look.name} to its defaults?`}
        body={`Its soul goes back to the default and its name to ${defaultVibeName(look.color)}. Changes to its soul can't be recovered.`}
        kept="Its conversation, projects, memory and habits will be kept."
        failure="Could not reset the Vibe."
        onConfirm={() => resetVibeDefaults(mono.id)}
      >
        {(open, ref) => (
          <button
            ref={ref}
            type="button"
            title="Reset to defaults"
            aria-label={`Reset ${look.name} to defaults`}
            onClick={open}
            className="grid size-7 place-items-center rounded-md text-content/40 transition-[background-color,color,border-color,transform] duration-150 hover:bg-content/10 hover:text-content active:scale-[0.96]"
          >
            <RotateCcw className="size-3.5" strokeWidth={1.75} />
          </button>
        )}
      </ConfirmReset>
    </Row>
  );
}
