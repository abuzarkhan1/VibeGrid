import { Segmented } from "../../../shared/ui/Segmented";
import { Group, Row, Toggle } from "../../settings/ui/settingsPrimitives";
import {
  saveIslandPreferences,
  useIslandPreferences,
} from "./islandPreferences";

export function IslandSettings({ shortcut = false }: { shortcut?: boolean }) {
  const prefs = useIslandPreferences();
  const toggle = (
    <Row
      id={shortcut ? "crew-dynamic-island" : "dynamic-island"}
      label="Dynamic Island"
      description={
        shortcut
          ? "Manage Chat and Crew activity in General settings."
          : "Hover to see activity. Select a session to reply from the notch or floating pill."
      }
    >
      <Toggle
        label="Dynamic Island"
        on={prefs.enabled}
        onChange={(enabled) => saveIslandPreferences({ enabled })}
      />
    </Row>
  );
  if (shortcut) return toggle;
  return (
    <Group title="Dynamic Island">
      {toggle}
      {prefs.enabled && (
        <>
          <Row
            label="Shape"
            description="Auto follows the display. Notch attaches to the top edge on macOS."
          >
            <Segmented
              label="Shape"
              value={
                prefs.floating ? "pill" : prefs.forceNotch ? "notch" : "auto"
              }
              options={[
                { value: "auto", label: "Auto" },
                { value: "notch", label: "Notch" },
                { value: "pill", label: "Pill" },
              ]}
              onChange={(shape) =>
                saveIslandPreferences({
                  floating: shape === "pill",
                  forceNotch: shape === "notch",
                })
              }
            />
          </Row>
          <Row
            label="Show when idle"
            description="Keep a small, click-through indicator when there are no visible sessions."
          >
            <Toggle
              label="Show when idle"
              on={!!prefs.showIdle}
              onChange={(showIdle) => saveIslandPreferences({ showIdle })}
            />
          </Row>
          <Row label="Activity sources">
            <Segmented
              label="Activity sources"
              value={prefs.source}
              options={[
                { value: "both", label: "Chat & Crew" },
                { value: "chat", label: "Chat" },
                { value: "crew", label: "Crew" },
              ]}
              onChange={(source) => saveIslandPreferences({ source })}
            />
          </Row>
          <Row
            label="Visibility"
            description="Background hides the session you’re viewing. Needs input also shows failures."
          >
            <Segmented
              label="Island visibility"
              value={prefs.visibility}
              options={[
                { value: "background", label: "Background" },
                { value: "all", label: "All" },
                { value: "attention", label: "Needs input" },
              ]}
              onChange={(visibility) => saveIslandPreferences({ visibility })}
            />
          </Row>
          <Row
            label="Activity details"
            description="Turn off to hide project names, task titles and prompt details when sharing your screen."
          >
            <Toggle
              label="Activity details"
              on={prefs.details}
              onChange={(details) => saveIslandPreferences({ details })}
            />
          </Row>
          <Row
            label="Completion alerts"
            description="Show finished work for four seconds."
          >
            <Toggle
              label="Completion alerts"
              on={prefs.completions}
              onChange={(completions) => saveIslandPreferences({ completions })}
            />
          </Row>
        </>
      )}
    </Group>
  );
}
