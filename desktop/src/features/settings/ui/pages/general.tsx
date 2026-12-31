import { IslandSettings } from "../../../teammates/island/IslandSettings";
import {
  downloadFraction,
  updateFailureMessage,
  updateKind,
  updateProgressLabel,
} from "../../../../app/model/updateProgress";
import { UpdateGlyph } from "../../../../app/shell/UpdateGlyph";
import { useEffect, useState } from "react";
import {
  analyticsAvailable,
  analyticsEnabled,
  costSharingEnabled,
  crashReportingEnabled,
  setCrashReportingEnabled,
  setCostSharingEnabled,
  deleteSharedAnalytics,
  hasAnalyticsIdentity,
  setAnalyticsEnabled,
} from "../../../telemetry/telemetry";
import { SecondaryButton } from "../../../../shared/ui/SecondaryButton";
import { Segmented } from "../../../../shared/ui/Segmented";
import { AppSnapSettings } from "../AppSnapSettings";
import { ComputerUseSettings } from "../ComputerUseSettings";
import { copyText } from "../../../../platform/tauri/clipboard";
import {
  exportDiagnostics,
  pickExportFolder,
} from "../../../../platform/tauri/diagnostics";
import { diagnosticsStateSnapshot } from "../../model/diagnosticsState";
import { IS_MAC, IS_WIN } from "../../../../platform/tauri/platform";
import {
  loadCanvasEnabled,
  loadCanvasQaStrict,
  loadCloseToTray,
  loadFileTabMode,
  loadLiveAgentsEnabled,
  loadNotesEnabled,
  loadQuickComposerEnabled,
  loadQuickComposerShortcut,
  loadTabAnimationsEnabled,
  saveCanvasEnabled,
  saveCanvasQaStrict,
  saveCloseToTray,
  saveFileTabMode,
  saveLiveAgentsEnabled,
  saveNotesEnabled,
  saveQuickComposerEnabled,
  saveTabAnimationsEnabled,
  type FileTabMode,
} from "../../model/settings";
import { CANVAS_INCLUDED } from "../../../canvas/model/canvasFeature";
import { loadCueVolume, saveCueVolume, loadSoundsEnabled, saveSoundsEnabled } from "../../model/sounds";
import { Group, Row, Toggle } from "../settingsPrimitives";
import { setQuickComposerShortcut } from "../../../quick-composer/model/quickComposer";
import { quickComposerShortcutLabel } from "../../../quick-composer/model/quickComposerShortcut";
import {
  cachedNotificationPermission,
  loadNotificationsEnabled,
  openNotificationSettings,
  probeNotificationPermission,
  requestNotificationPermission,
  saveNotificationsEnabled,
  type NotificationPermission,
} from "../../../notifications/model/notifications";
import {
  packageManagerHint,
  runUpdateFlow,
  showUpdateDialog,
  updateIsBusy,
  useUpdater,
  type UpdaterSnapshot,
} from "../../../../app/model/updater";

export function GeneralPage({
  onOpenWhatsNew,
  onOpenFeedback,
  onReplayTour,
}: {
  onOpenWhatsNew: (version: string) => void;
  onOpenFeedback: () => void;
  onReplayTour?: () => void;
}) {
  const [analyticsOn, setAnalyticsOn] = useState(analyticsEnabled);
  const [costSharing, setCostSharing] = useState(costSharingEnabled);
  const [analyticsReady, setAnalyticsReady] = useState(false);
  const [analyticsIdentity, setAnalyticsIdentity] =
    useState(hasAnalyticsIdentity);
  const [analyticsDeleting, setAnalyticsDeleting] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  useEffect(() => {
    void analyticsAvailable()
      .then(setAnalyticsReady)
      .catch(() => setAnalyticsReady(false));
    const sync = () => {
      setAnalyticsOn(analyticsEnabled());
      setCostSharing(costSharingEnabled());
      setAnalyticsIdentity(hasAnalyticsIdentity());
    };
    window.addEventListener("vibegrid:analytics-change", sync);
    return () =>
      window.removeEventListener("vibegrid:analytics-change", sync);
  }, []);
  const [crashSharing, setCrashSharing] = useState(false);
  const [crashError, setCrashError] = useState<string | null>(null);
  useEffect(() => {
    void crashReportingEnabled().then(setCrashSharing);
  }, []);
  const [cueVolume, setCueVolume] = useState(loadCueVolume);
  const [soundsEnabled, setSoundsEnabled] = useState(loadSoundsEnabled);
  const [notificationsEnabled, setNotificationsEnabled] = useState(
    loadNotificationsEnabled,
  );
  const [notificationPermission, setNotificationPermission] =
    useState<NotificationPermission>(cachedNotificationPermission);
  const [notesEnabled, setNotesEnabled] = useState(loadNotesEnabled);
  const [canvasEnabled, setCanvasEnabled] = useState(loadCanvasEnabled);
  const [canvasQaStrict, setCanvasQaStrict] = useState(loadCanvasQaStrict);
  const [liveAgentsEnabled, setLiveAgentsEnabled] = useState(
    loadLiveAgentsEnabled,
  );
  const [fileTabMode, setFileTabMode] = useState<FileTabMode>(loadFileTabMode);
  const [tabAnimationsEnabled, setTabAnimationsEnabled] = useState(
    loadTabAnimationsEnabled,
  );
  const [closeToTray, setCloseToTray] = useState(loadCloseToTray);
  const [quickComposerEnabled, setQuickComposerEnabled] = useState(
    loadQuickComposerEnabled,
  );
  const [quickComposerError, setQuickComposerError] = useState<string | null>(
    null,
  );
  const [diagnosticsExport, setDiagnosticsExport] = useState<{
    busy: boolean;
    path?: string;
    error?: string;
  }>({ busy: false });

  const onExportDiagnostics = async () => {
    setDiagnosticsExport({ busy: true });
    try {
      const folder = await pickExportFolder();
      if (!folder) {
        setDiagnosticsExport({ busy: false });
        return;
      }
      const path = await exportDiagnostics(folder, diagnosticsStateSnapshot());
      setDiagnosticsExport({ busy: false, path });
    } catch (error) {
      setDiagnosticsExport({
        busy: false,
        error: typeof error === "string" ? error : String(error),
      });
    }
  };

  useEffect(() => {
    if (!notificationsEnabled) return;
    const refresh = () => {
      void probeNotificationPermission().then(setNotificationPermission);
    };
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [notificationsEnabled]);

  const onSoundsEnabled = (next: boolean) => {
    saveSoundsEnabled(next);
    setSoundsEnabled(next);
  };

  const onNotificationsEnabled = (next: boolean) => {
    saveNotificationsEnabled(next);
    setNotificationsEnabled(next);
    if (!next) return;
    void requestNotificationPermission().then(setNotificationPermission);
  };

  const onNotesEnabled = (next: boolean) => {
    saveNotesEnabled(next);
    setNotesEnabled(next);
  };

  const onCanvasEnabled = (next: boolean) => {
    saveCanvasEnabled(next);
    setCanvasEnabled(next);
  };

  const onCanvasQaStrict = (next: boolean) => {
    if (CANVAS_INCLUDED) {
      saveCanvasQaStrict(next);
      setCanvasQaStrict(next);
      void import("../../../canvas/model/canvasApi")
        .then((module) => module.canvasSetQaStrict(next))
        .catch(() => undefined);
    }
  };

  const onQuickComposerEnabled = (next: boolean) => {
    saveQuickComposerEnabled(next);
    setQuickComposerEnabled(next);
    setQuickComposerError(null);
    void setQuickComposerShortcut(next).catch((error: unknown) => {
      setQuickComposerError(String(error));
    });
  };

  const onLiveAgentsEnabled = (next: boolean) => {
    saveLiveAgentsEnabled(next);
    setLiveAgentsEnabled(next);
  };

  const onFileTabMode = (next: FileTabMode) => {
    saveFileTabMode(next);
    setFileTabMode(next);
  };

  const onTabAnimationsEnabled = (next: boolean) => {
    saveTabAnimationsEnabled(next);
    setTabAnimationsEnabled(next);
  };

  const onCloseToTray = (next: boolean) => {
    saveCloseToTray(next);
    setCloseToTray(next);
  };

  return (
    <>
      <Group title="Updates">
        <UpdateRow onOpenWhatsNew={onOpenWhatsNew} />
      </Group>

      <Group title="Alerts">
        <Row
          id="sounds"
          label="Sounds"
          description="Cues for activity, completed turns, errors, updates and controls."
        >
          <Toggle
            label="Sounds"
            on={soundsEnabled}
            onChange={onSoundsEnabled}
          />
        </Row>
        {soundsEnabled && (
          <Row label="In-app volume" description="System notification volume is managed separately.">
            <label className="flex items-center gap-3 text-xs tabular-nums">
              <input type="range" aria-label="In-app volume" min={0} max={100}
                value={Math.round(cueVolume * 100)}
                className="w-28 accent-accent"
                onChange={(event) => {
                  const volume = event.currentTarget.valueAsNumber / 100;
                  saveCueVolume(volume);
                  setCueVolume(volume);
                }} />
              <span className="w-9 text-right">{Math.round(cueVolume * 100)}%</span>
            </label>
          </Row>
        )}
        <Row
          id="notifications"
          label="Notifications"
          description="Alerts for reminders and agents in other sessions or while VibeGrid is in the background."
        >
          {notificationsEnabled && notificationPermission === "denied" ? (
            <NotificationsBlocked />
          ) : null}
          {notificationsEnabled && notificationPermission === "unsupported" ? (
            <span className="text-[12px] text-content-muted">
              Not available on this platform
            </span>
          ) : null}
          <Toggle
            label="Notifications"
            on={notificationsEnabled}
            onChange={onNotificationsEnabled}
          />
        </Row>
      </Group>

      <IslandSettings />
      <Group title="Workspace">
        <Row id="file-tabs" label="File tabs">
          <Segmented
            label="File tabs"
            value={fileTabMode}
            options={[
              { value: "pane", label: "Beside chat" },
              { value: "workspace", label: "Top bar" },
            ]}
            onChange={onFileTabMode}
          />
        </Row>
        <Row id="tab-animations" label="Tab animations">
          <Toggle
            label="Tab animations"
            on={tabAnimationsEnabled}
            onChange={onTabAnimationsEnabled}
          />
        </Row>
        <Row
          id="notes"
          label="Notes"
          description="A shared notebook on the project rail. Mention notes with @note."
        >
          <Toggle label="Notes" on={notesEnabled} onChange={onNotesEnabled} />
        </Row>
        {CANVAS_INCLUDED ? (
          <>
            <Row
              id="canvas-enabled"
              label="Design Canvas"
              description="Design surfaces the agent can create and edit beside the chat, with a visual editor, comments and code export."
            >
              <Toggle
                label="Design Canvas"
                on={canvasEnabled}
                onChange={onCanvasEnabled}
              />
            </Row>
            {canvasEnabled ? (
              <Row
                id="canvas-qa-strict"
                label="Strict design QA"
                description="Design Canvas write results carry a notice when contrast, overflow, tap-target or focus issues are found, so the agent fixes them before continuing."
              >
                <Toggle
                  label="Strict design QA"
                  on={canvasQaStrict}
                  onChange={onCanvasQaStrict}
                />
              </Row>
            ) : null}
          </>
        ) : null}
        {IS_MAC && (
          <Row
            id="quick-composer"
            label="Quick composer"
            description={`Open from any app with ${quickComposerShortcutLabel(loadQuickComposerShortcut())}. Change the shortcut in Keybindings.`}
          >
            {quickComposerError ? (
              <span className="text-[12px] text-content-muted">
                {quickComposerError}
              </span>
            ) : null}
            <Toggle
              label="Quick composer"
              on={quickComposerEnabled}
              onChange={onQuickComposerEnabled}
            />
          </Row>
        )}
        {IS_MAC && <AppSnapSettings />}
        <ComputerUseSettings />
        <Row
          id="working-agents"
          label="Working agents"
          description="Show active agents on the project rail when multiple chats are running."
        >
          <Toggle
            label="Working agents"
            on={liveAgentsEnabled}
            onChange={onLiveAgentsEnabled}
          />
        </Row>
        {IS_WIN && (
          <Row
            id="close-to-tray"
            label="Close to tray"
            description="Keep agents running when the window closes. Quit from the tray menu."
          >
            <Toggle
              label="Close to tray"
              on={closeToTray}
              onChange={onCloseToTray}
            />
          </Row>
        )}
      </Group>

      <Group title="Privacy">
        <Row
          id="anonymous-analytics"
          label="Anonymous analytics"
          description={
            analyticsError ??
            (analyticsReady
              ? "Share a random installation ID, app version, platform, processor type, OS version, app language, feature usage, provider/model token counts and error categories. Turning this on also shares your daily token totals from the last 28 days. Prompts, code and credentials are not sent. Turning this off clears unsent events; previously shared data can be deleted below."
              : "Unavailable in this build.")
          }
        >
          <Toggle
            label="Anonymous analytics"
            on={analyticsOn}
            disabled={!analyticsReady && !analyticsOn}
            onChange={(next) => {
              void setAnalyticsEnabled(next)
                .then(() => {
                  setAnalyticsOn(next);
                  setCostSharing(costSharingEnabled());
                  setAnalyticsIdentity(hasAnalyticsIdentity());
                  setAnalyticsError(null);
                })
                .catch(() =>
                  setAnalyticsError("Could not change analytics settings."),
                );
            }}
          />
        </Row>
        {analyticsOn && <Row id="reported-cost-analytics" label="Share reported AI costs" description="Optional: share provider-reported amounts by model for usage started after enabling this setting. Coverage is incomplete. Turning this off stops future sharing; delete shared analytics below to remove past reports.">
          <Toggle label="Share reported AI costs" on={costSharing} onChange={(next) => { try { setCostSharingEnabled(next); setCostSharing(next); setAnalyticsError(null); } catch { setAnalyticsError("Could not change cost sharing."); } }} />
        </Row>}
        <Row
          id="crash-reports"
          label="Crash reports"
          description={
            crashError ??
            "If the app panics (a Rust crash), send a normalized backtrace on the next launch. Panic messages, prompts, code and user file paths are stripped. Off until you turn it on, independent of analytics, and never sent after you turn it off."
          }
        >
          <Toggle
            label="Crash reports"
            on={crashSharing}
            onChange={(next) => {
              void setCrashReportingEnabled(next)
                .then(() => {
                  setCrashSharing(next);
                  setCrashError(null);
                })
                .catch(() =>
                  setCrashError("Could not change crash report sharing."),
                );
            }}
          />
        </Row>
        {analyticsIdentity && (
          <Row
            label="Shared analytics"
            description="Delete shared analytics for this installation. A revocation record remains to block late uploads."
          >
            <SecondaryButton
              disabled={analyticsDeleting}
              onClick={() => {
                if (
                  !window.confirm(
                    "Delete shared analytics for this installation?",
                  )
                )
                  return;
                setAnalyticsDeleting(true);
                void deleteSharedAnalytics()
                  .then(() => {
                    setAnalyticsOn(false);
                    setAnalyticsIdentity(false);
                    setAnalyticsError(null);
                  })
                  .catch(() =>
                    setAnalyticsError(
                      "Could not delete shared analytics. Check your connection and try again.",
                    ),
                  )
                  .finally(() => setAnalyticsDeleting(false));
              }}
            >
              {analyticsDeleting ? "Deleting…" : "Delete data"}
            </SecondaryButton>
          </Row>
        )}
      </Group>

      <Group title="About">
        <Row id="feature-tour" label="Feature tour">
          <SecondaryButton onClick={() => onReplayTour?.()}>
            Replay tour
          </SecondaryButton>
        </Row>
        <Row
          id="diagnostics"
          label="Diagnostics"
          description={
            diagnosticsExport.error
              ? `Export failed: ${diagnosticsExport.error}`
              : diagnosticsExport.path
                ? `Exported to ${diagnosticsExport.path}`
                : "Write a local bundle of app, provider, setup, and error details to a folder you choose. Nothing is uploaded."
          }
        >
          <SecondaryButton
            disabled={diagnosticsExport.busy}
            onClick={() => void onExportDiagnostics()}
          >
            {diagnosticsExport.busy ? "Exporting…" : "Export bundle"}
          </SecondaryButton>
          {diagnosticsExport.path ? (
            <SecondaryButton
              onClick={() => void copyText(diagnosticsExport.path!)}
            >
              Copy path
            </SecondaryButton>
          ) : null}
        </Row>
        <Row
          id="feedback"
          label="Feedback"
          description="Send a bug report or feedback. Reports include app and session details, but never prompts, messages, paths, or logs."
        >
          <SecondaryButton onClick={onOpenFeedback}>
            Share feedback
          </SecondaryButton>
        </Row>
      </Group>
    </>
  );
}

function updateRowStatus(snapshot: UpdaterSnapshot): string {
  switch (snapshot.phase) {
    case "checking":
      return "Checking for updates…";
    case "current":
      return "You’re up to date.";
    case "available":
      return snapshot.restartRequired
        ? `Version ${snapshot.availableVersion} is ready. Restart to finish.`
        : `Version ${snapshot.availableVersion} is available.`;
    case "downloading":
    case "installing":
    case "restarting":
      return updateProgressLabel(snapshot);
    case "error": {
      const { title, description } = updateFailureMessage(snapshot);
      return `${title}. ${description}`;
    }
    default:
      return snapshot.packageManaged
        ? packageManagerHint(snapshot.packageManaged)
        : (snapshot.unavailable ??
            "Get new VibeGrid releases without leaving the app.");
  }
}

function UpdateRow({
  onOpenWhatsNew,
}: {
  onOpenWhatsNew: (version: string) => void;
}) {
  const { snapshot } = useUpdater();
  const kind = updateKind(snapshot);
  const checking = snapshot.phase === "checking";
  const glyph =
    kind ??
    (checking
      ? "checking"
      : snapshot.phase === "current"
        ? "current"
        : snapshot.phase === "error"
          ? "failed"
          : "idle");
  const action = kind
    ? updateIsBusy(snapshot)
      ? "View progress"
      : snapshot.restartRequired
        ? "Restart to finish"
        : kind === "failed"
          ? "Review update"
          : `Update to ${snapshot.availableVersion}`
    : null;

  return (
    <Row
      id="update"
      label={
        <span className="update-setting update-setting-status">
          <UpdateGlyph kind={glyph} fraction={downloadFraction(snapshot)} />
          <span className="flex flex-wrap items-baseline gap-x-2">
            Software update
            <span className="text-ui-sm font-normal tabular-nums text-content-muted">
              {snapshot.currentVersion}
            </span>
          </span>
        </span>
      }
      description={updateRowStatus(snapshot)}
    >
      <div className="update-setting flex flex-wrap items-center justify-end gap-2">
        <SecondaryButton
          onClick={() => onOpenWhatsNew(snapshot.currentVersion)}
          disabled={snapshot.currentVersion === "…"}
        >
          What's new
        </SecondaryButton>
        {action ? (
          <button
            type="button"
            data-tone={updateIsBusy(snapshot) ? undefined : "primary"}
            onClick={showUpdateDialog}
            className="update-button update-swap min-h-8 px-3.5"
          >
            {action}
          </button>
        ) : (
          <SecondaryButton
            aria-disabled={checking}
            onClick={() => {
              if (!checking) void runUpdateFlow(false);
            }}
          >
            {snapshot.phase === "error" ? "Try again" : "Check for updates"}
          </SecondaryButton>
        )}
      </div>
    </Row>
  );
}

function NotificationsBlocked() {
  return (
    <span className="flex items-center gap-2 text-[12px] text-content-muted">
      Permission needed
      {IS_MAC || IS_WIN ? (
        <SecondaryButton
          onClick={() => {
            void openNotificationSettings().catch(() => {});
          }}
        >
          Open System Settings
        </SecondaryButton>
      ) : null}
    </span>
  );
}
