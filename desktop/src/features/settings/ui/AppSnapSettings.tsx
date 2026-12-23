import { useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import {
  appsnapOpenPermissionSettings,
  appsnapRequestMicrophone,
  appsnapRequestScreenRecording,
  appsnapSetEnabled,
  appsnapStatus,
  type AppSnapPermissionPane,
  type AppSnapStatus,
} from "../../../platform/tauri/appsnap";
import {
  APPSNAP_COMMAND,
  APPSNAP_DEFAULT_SHORTCUT,
  APPSNAP_ENABLED_DEFAULT,
  loadAppSnapAudioLevels,
  loadAppSnapEnabled,
  loadAppSnapExclusions,
  loadAppSnapShortcut,
  parseAppSnapExclusions,
  saveAppSnapAudioLevels,
  saveAppSnapEnabled,
  saveAppSnapExclusions,
  saveAppSnapShortcut,
  validateKeybindingShortcut,
} from "../model/settings";
import {
  isGlobalShortcut,
  quickComposerShortcutLabel,
} from "../../quick-composer/model/quickComposerShortcut";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { Row, Toggle } from "./settingsPrimitives";
import { ShortcutEditor } from "./ShortcutEditor";

function RowButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <SecondaryButton aria-label={label} onClick={onClick}>
      {label}
    </SecondaryButton>
  );
}

const MIC_LABELS: Record<AppSnapStatus["microphone"], string> = {
  granted: "Granted",
  denied: "Denied",
  not_determined: "Not requested",
};

export function AppSnapSettings() {
  const [enabled, setEnabled] = useState(loadAppSnapEnabled);
  const [shortcut, setShortcut] = useState(loadAppSnapShortcut);
  const [audioLevels, setAudioLevels] = useState(loadAppSnapAudioLevels);
  const [exclusionsText, setExclusionsText] = useState(() =>
    loadAppSnapExclusions().join("\n"),
  );
  const [status, setStatus] = useState<AppSnapStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    void appsnapStatus()
      .then((next) => {
        if (active && next) setStatus(next);
      })
      .catch((reason) => {
        if (active) setError(String(reason));
      });
    return () => {
      active = false;
    };
  }, []);

  const exclusions = () => parseAppSnapExclusions(exclusionsText);

  const onEnabled = async (next: boolean) => {
    setError(null);
    setEnabled(next);
    try {
      await appsnapSetEnabled(next, next ? shortcut : null, exclusions());
      saveAppSnapEnabled(next);
    } catch (reason) {
      setEnabled(!next);
      setError(String(reason));
    }
  };

  const onAudioLevels = (next: boolean) => {
    saveAppSnapAudioLevels(next);
    setAudioLevels(next);
  };

  const onExclusions = (value: string) => {
    setExclusionsText(value);
    saveAppSnapExclusions(parseAppSnapExclusions(value));
  };

  const onExclusionsBlur = () => {
    if (!enabled) return;
    setError(null);
    void appsnapSetEnabled(true, shortcut, exclusions()).catch((reason) =>
      setError(String(reason)),
    );
  };

  const applyShortcut = async (next: string) => {
    if (!isGlobalShortcut(next)) {
      throw new Error("App window capture needs ⌘ or Ctrl as a global hotkey");
    }
    validateKeybindingShortcut(APPSNAP_COMMAND, next);
    if (enabled) await appsnapSetEnabled(true, next, exclusions());
    saveAppSnapShortcut(next);
    setShortcut(next);
  };

  const openPane = (pane: AppSnapPermissionPane) => {
    setError(null);
    void appsnapOpenPermissionSettings(pane).catch((reason) =>
      setError(String(reason)),
    );
  };

  const allowScreenRecording = () => {
    setError(null);
    void appsnapRequestScreenRecording()
      .then((granted) =>
        setStatus((current) =>
          current ? { ...current, screenRecording: granted } : current,
        ),
      )
      .catch((reason) => setError(String(reason)));
  };

  const allowMicrophone = () => {
    setError(null);
    void appsnapRequestMicrophone()
      .then((microphone) =>
        setStatus((current) =>
          current ? { ...current, microphone } : current,
        ),
      )
      .catch((reason) => setError(String(reason)));
  };

  const resetShortcut = async () => {
    validateKeybindingShortcut(APPSNAP_COMMAND, APPSNAP_DEFAULT_SHORTCUT);
    await appsnapSetEnabled(true, APPSNAP_DEFAULT_SHORTCUT, exclusions());
    saveAppSnapShortcut(APPSNAP_DEFAULT_SHORTCUT);
    saveAppSnapEnabled(true);
    setShortcut(APPSNAP_DEFAULT_SHORTCUT);
    setEnabled(true);
  };

  return (
    <>
      <Row
        id="appsnap"
        label="App window capture"
        description={`Attach the frontmost window with ${quickComposerShortcutLabel(shortcut)} or from the composer. VibeGrid cannot capture itself.`}
      >
        {error ? (
          <span className="text-[12px] text-state-danger">{error}</span>
        ) : null}
        <Toggle
          label="App window capture"
          on={enabled}
          onChange={(next) => void onEnabled(next)}
        />
      </Row>
      <Row id="appsnap-shortcut" label="Capture shortcut">
        <ShortcutEditor
          name="app window capture"
          display={enabled ? quickComposerShortcutLabel(shortcut) : null}
          resetVisible={
            enabled !== APPSNAP_ENABLED_DEFAULT ||
            shortcut !== APPSNAP_DEFAULT_SHORTCUT
          }
          onApply={applyShortcut}
          onDisable={async () => {
            await appsnapSetEnabled(false, null, exclusions());
            saveAppSnapEnabled(false);
            setEnabled(false);
          }}
          onReset={resetShortcut}
        />
      </Row>
      <Row
        id="appsnap-audio-levels"
        label="Audio levels only"
        description="Microphone levels are displayed during capture, never stored or sent."
      >
        <Toggle
          label="Audio levels only"
          on={audioLevels}
          onChange={onAudioLevels}
        />
      </Row>
      <Row
        id="appsnap-excluded-apps"
        label="Excluded apps"
        description="Bundle ids that are never captured or listed, one per line."
      >
        <textarea
          aria-label="Excluded bundle ids"
          value={exclusionsText}
          onChange={(event) => onExclusions(event.target.value)}
          onBlur={onExclusionsBlur}
          rows={2}
          spellCheck={false}
          placeholder="com.example.App"
          className="h-14 w-56 resize-none rounded-md border border-stroke bg-content/[0.04] px-2 py-1 font-mono text-[11px] leading-5 text-content outline-none placeholder:text-content-muted focus:border-accent"
        />
      </Row>
      <Row id="appsnap-screen-recording" label="Screen Recording">
        <span className="text-[12px] text-content-muted">
          {status
            ? status.screenRecording
              ? "Granted"
              : "Not granted"
            : "Checking…"}
        </span>
        {status && !status.screenRecording ? (
          <>
            <RowButton
              label="Allow screen recording"
              onClick={allowScreenRecording}
            />
            <RowButton
              label="Open Screen Recording settings"
              onClick={() => openPane("screen-recording")}
            />
          </>
        ) : null}
      </Row>
      <Row
        id="appsnap-microphone"
        label="Microphone"
        description="Used only for the level trail during capture."
      >
        <span className="text-[12px] text-content-muted">
          {status ? MIC_LABELS[status.microphone] : "Checking…"}
        </span>
        {status && status.microphone === "not_determined" ? (
          <RowButton
            label="Allow microphone access"
            onClick={allowMicrophone}
          />
        ) : null}
        {status && status.microphone !== "granted" ? (
          <RowButton
            label="Open microphone settings"
            onClick={() => openPane("microphone")}
          />
        ) : null}
      </Row>
    </>
  );
}
