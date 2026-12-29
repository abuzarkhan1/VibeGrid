import { useState } from "react";
import { Group, Row } from "../../settings/ui/settingsPrimitives";
import {
  CREW_SHORTCUT_SPECS,
  formatKeyEventToBinding,
  loadCrewShortcuts,
  saveCrewShortcut,
  type CrewShortcutAction,
} from "../model/crewShortcuts";
export function CrewShortcutEditor({ query = "" }: { query?: string }) {
  const [shortcuts, setShortcuts] = useState(() => loadCrewShortcuts());
  const [recordingAction, setRecordingAction] =
    useState<CrewShortcutAction | null>(null);
  const [error, setError] = useState("");
  const specs = CREW_SHORTCUT_SPECS.filter((spec) =>
    ("crew " + spec.label + " " + shortcuts[spec.action])
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  if (!specs.length) return null;
  return (
    <>
      {" "}
      {error && <p role="alert">{error}</p>}
      <Group title="Crew keyboard shortcuts">
        {specs.map((spec) => {
          const isRecording = recordingAction === spec.action;
          return (
            <Row
              key={spec.action}
              id={spec.action}
              label={spec.label}
              description=""
            >
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="h-8 rounded-lg border border-stroke bg-surface px-2.5 font-mono text-[12px] text-content hover:border-content/25"
                  onClick={() =>
                    setRecordingAction(isRecording ? null : spec.action)
                  }
                  onKeyDown={(e) => {
                    if (!isRecording) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setError("");
                    if (e.key === "Escape") {
                      setRecordingAction(null);
                      return;
                    }
                    const combo = formatKeyEventToBinding(e.nativeEvent);
                    if (["Shift", "Meta", "Alt", "Control"].includes(e.key))
                      return;
                    if (combo && combo.includes("+")) {
                      const conflict = CREW_SHORTCUT_SPECS.find(
                        (other) =>
                          other.action !== spec.action &&
                          shortcuts[other.action] === combo,
                      );
                      if (conflict) {
                        setError("Already assigned to " + conflict.label);
                        return;
                      }
                      saveCrewShortcut(spec.action, combo);
                      setShortcuts(loadCrewShortcuts());
                      setRecordingAction(null);
                    }
                  }}
                >
                  {isRecording ? "Press keys… (Esc)" : shortcuts[spec.action]}
                </button>
                {shortcuts[spec.action] !== spec.defaultBinding ? (
                  <button
                    type="button"
                    className="text-[11.5px] text-content-muted hover:text-content"
                    onClick={() => {
                      saveCrewShortcut(spec.action, null);
                      setShortcuts(loadCrewShortcuts());
                    }}
                  >
                    Reset
                  </button>
                ) : null}
              </div>
            </Row>
          );
        })}
      </Group>
    </>
  );
}
