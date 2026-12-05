import { useEffect, useState, type ReactNode } from "react";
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
import { playCue } from "../model/sounds";
import { ShortcutEditor } from "./ShortcutEditor";

const settingDomId = (id: string) => `setting-${id}`;

function SnapRow({
  id,
  label,
  description,
  children,
}: {
  id: string;
  label: ReactNode;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div
      id={settingDomId(id)}
      data-setting-id={id}
      className="settings-row flex items-start gap-6 border-b border-content/5 px-4 py-3.5 transition-colors last:border-b-0"
    >
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-content">{label}</div>
        {description ? (
          <p className="mt-1 text-[12px] leading-relaxed text-content-muted">
            {description}
          </p>
        ) : null}
      </div>
      <div className="settings-row-control flex min-w-0 max-w-[60%] shrink-0 flex-wrap items-center justify-end gap-2">
        {children}
      </div>
    </div>
  );
}

function SnapToggle({
  label,
  on,
  onChange,
}: {
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={on}
      onClick={() => {
        onChange(!on);
        playCue("switch");
      }}
      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${
        on ? "bg-accent" : "bg-content/20"
      }`}
    >
      <span
        className={`absolute top-0.5 size-4 rounded-full bg-white transition-[left] ${
          on ? "left-4.5" : "left-0.5"
        }`}
      />
    </button>
  );
}

function RowButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="rounded-md border border-content/10 px-2 py-1 text-content/70 hover:bg-content/10 hover:text-content"
    >
      {label}
    </button>
  );
}

const MIC_LABELS: Record<AppSnapStatus["microphone"], string> = {
  granted: "Granted",
  denied: "Denied",
  not_determined: "Not requested",
};

/**
 * AppSnap controls on the General page: opt-in capture shortcut, the audio
 * trail switch, excluded bundle ids, and the two macOS permission rows.
 */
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
    // Validate before the native call so a chord settings would reject never
    // ends up registered with the OS.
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
      <SnapRow
        id="appsnap"
        label="App window capture"
        description={`Attach the frontmost window with ${quickComposerShortcutLabel(shortcut)} or from the composer. VibeGrid cannot capture itself.`}
      >
        {error ? (
          <span className="text-[12px] text-content-muted">{error}</span>
        ) : null}
        <SnapToggle
          label="App window capture"
          on={enabled}
          onChange={(next) => void onEnabled(next)}
        />
      </SnapRow>
      <SnapRow id="appsnap-shortcut" label="Capture shortcut">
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
      </SnapRow>
      <SnapRow
        id="appsnap-audio-levels"
        label="Audio levels only"
        description="Microphone levels are displayed during capture, never stored or sent."
      >
        <SnapToggle
          label="Audio levels only"
          on={audioLevels}
          onChange={onAudioLevels}
        />
      </SnapRow>
      <SnapRow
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
          className="h-14 w-56 resize-none rounded-md border border-content/10 bg-transparent px-2 py-1 font-mono text-[11px] leading-5 text-content/80 outline-none placeholder:text-content-muted focus:border-accent"
        />
      </SnapRow>
      <SnapRow id="appsnap-screen-recording" label="Screen Recording">
        <span className="text-[12px] text-content/45">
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
      </SnapRow>
      <SnapRow
        id="appsnap-microphone"
        label="Microphone"
        description="Used only for the level trail during capture."
      >
        <span className="text-[12px] text-content/45">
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
      </SnapRow>
    </>
  );
}
