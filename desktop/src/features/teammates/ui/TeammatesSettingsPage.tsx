import { useState } from "react";
import { SecondaryButton } from "../../../shared/ui/SecondaryButton";
import { Segmented } from "../../../shared/ui/Segmented";
import type { RecentProject } from "../../projects/model/recents";
import {
  Group,
  Row,
  Toggle,
} from "../../settings/ui/settingsPrimitives";
import { Mascot } from "../kit/Mascot";
import { moodForStatus } from "../kit/mood";
import { updateTeammateSettings } from "../model/teammatesActions";
import {
  updateTeammatesState,
  useTeammatesState,
} from "../model/teammatesStore";
import type {
  TeammateRecapMode,
  UpdateTeammateSettingsInput,
} from "../model/types";
import { NewTeammateDialog } from "./NewTeammateDialog";
import { TeammateSheet } from "./TeammateSheet";
import { CrewPacksModal } from "./CrewPacksModal";
import { CrewIntegrationsModal } from "./CrewIntegrationsModal";
import { ProviderRuntimeDrawer } from "./ProviderRuntimeDrawer";
import { invoke, isTauri } from "@tauri-apps/api/core";
import {
  applyCustomThemePalette,
  loadCrewAppearance,
  saveCrewAppearance,
  type CrewBackdropKind,
  type CrewBubbleStyle,
  type CustomThemePaletteRecord,
} from "../model/crewAppearance";
import {
  CREW_LOCALE_OPTIONS,
  useCrewText,
  type CrewLocale,
} from "../model/crewI18n";
import {
  CREW_SHORTCUT_SPECS,
  formatKeyEventToBinding,
  loadCrewShortcuts,
  saveCrewShortcut,
  type CrewShortcutAction,
} from "../model/crewShortcuts";

const PARALLEL_OPTIONS = Array.from({ length: 12 }, (_, index) => index + 1);

export function clampParallelTasks(value: number): number {
  if (!Number.isFinite(value)) return 8;
  return Math.min(12, Math.max(1, Math.round(value)));
}

export function TeammatesSettingsPage({
  recents,
  cwd,
}: {
  recents: readonly RecentProject[];
  cwd?: string | undefined;
}) {
  const state = useTeammatesState();
  const settings = state.settings;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [packsOpen, setPacksOpen] = useState(false);
  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  const { locale, setLocale } = useCrewText();
  const [shortcuts, setShortcuts] = useState(() => loadCrewShortcuts());
  const [recordingAction, setRecordingAction] = useState<CrewShortcutAction | null>(null);
  const [appearance, setAppearance] = useState(() => loadCrewAppearance());
  const [palettes, setPalettes] = useState<CustomThemePaletteRecord[]>([]);
  const [palettesLoaded, setPalettesLoaded] = useState(false);
  const [islandEnabled, setIslandEnabled] = useState(() => {
    try {
      return localStorage.getItem("vibegrid:crew-island-enabled") === "1";
    } catch {
      return false;
    }
  });
  const [dockEnabled, setDockEnabled] = useState(() => {
    try {
      return localStorage.getItem("vibegrid:crew-dock-enabled") === "1";
    } catch {
      return false;
    }
  });
  const [dockEdge, setDockEdge] = useState<"left" | "right">(() => {
    try {
      return localStorage.getItem("vibegrid:crew-dock-edge") === "left" ? "left" : "right";
    } catch {
      return "right";
    }
  });
  const isNonMacDesktop =
    typeof navigator !== "undefined" &&
    /(win|linux)/i.test(navigator.platform || navigator.userAgent);
  const [keepAwake, setKeepAwake] = useState(() => {
    try {
      return localStorage.getItem("vibegrid:crew-keep-awake") === "1";
    } catch {
      return false;
    }
  });
  const [keepAwakeOnBattery, setKeepAwakeOnBattery] = useState(() => {
    try {
      return localStorage.getItem("vibegrid:crew-keep-awake-battery") === "1";
    } catch {
      return false;
    }
  });
  const [launchAtLogin, setLaunchAtLogin] = useState(() => {
    try {
      return localStorage.getItem("vibegrid:crew-launch-at-login") === "1";
    } catch {
      return false;
    }
  });
  const [quitGuard, setQuitGuard] = useState<"working" | "always" | "never">(() => {
    try {
      const v = localStorage.getItem("vibegrid:crew-quit-guard");
      return v === "always" || v === "never" ? v : "working";
    } catch {
      return "working";
    }
  });

  const applyPatch = (patch: UpdateTeammateSettingsInput) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void updateTeammateSettings(patch)
      .then((saved) => {
        updateTeammatesState((prev) => ({
          ...prev,
          settings: saved ?? { ...prev.settings, ...patch },
        }));
      })
      .catch((reason) => {
        setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="pb-8">
      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-stroke bg-surface px-3 py-2 text-ui text-danger-fg"
        >
          {error}
        </div>
      ) : null}
      <Group
        id="crew-roster"
        title="Teammates"
        description="The Lead and specialists in your Crew. Edit their role, model, scope, and watches, or add a new teammate."
        layout="cards"
        action={
          <div className="flex items-center gap-2">
            <SecondaryButton onClick={() => setIntegrationsOpen(true)} disabled={busy}>
              Integrations…
            </SecondaryButton>
            <SecondaryButton onClick={() => setPacksOpen(true)} disabled={busy}>
              Packs…
            </SecondaryButton>
            <SecondaryButton onClick={() => setCreating(true)} disabled={busy}>
              New…
            </SecondaryButton>
          </div>
        }
      >
        {state.profiles.length === 0 ? (
          <div className="rounded-xl border border-stroke bg-surface px-4 py-3 text-ui text-content-muted">
            No teammates yet. Start with the Lead or create a specialist with New…
          </div>
        ) : (
          state.profiles.map((profile) => (
            <div
              key={profile.id}
              data-teammate-card={profile.id}
              className="flex items-center gap-3 rounded-xl border border-stroke bg-surface px-4 py-3"
            >
              <Mascot
                shape={profile.mascot.shape}
                color={profile.mascot.color}
                size="row"
                mood={moodForStatus(profile.status)}
                kind={profile.kind}
                seed={profile.id}
                main={profile.kind === "main"}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-ui font-medium text-content">
                    {profile.name}
                  </span>
                  {profile.kind === "main" ? (
                    <span className="rounded bg-accent/10 px-1.5 py-0.5 text-ui-xs text-accent">
                      Lead
                    </span>
                  ) : null}
                </div>
                <p className="mt-0.5 truncate text-ui-sm text-content-muted">
                  {profile.role || "Teammate"} · {profile.status}
                </p>
              </div>
              <SecondaryButton
                onClick={() => setEditingId(profile.id)}
                aria-label={`Edit ${profile.name}`}
              >
                Edit
              </SecondaryButton>
            </div>
          ))
        )}
      </Group>

      <Group
        title="Crew behavior"
        description="How teammates report finished work, message other chats, verify merges, and run tasks in parallel."
      >
        <Row
          id="crew-recap"
          label="Recap"
          description="Choose whether a finished request lands as one combined recap in chat or a line per completed task."
        >
          <Segmented<TeammateRecapMode>
            label="Recap"
            value={settings.recapMode}
            optionIdPrefix="crew-recap"
            onChange={(value) => applyPatch({ recapMode: value })}
            options={[
              { value: "request", label: "One recap per request" },
              { value: "task", label: "One line per task" },
            ]}
          />
        </Row>
        <Row
          id="crew-control-without-asking"
          label="Control chats without asking"
          description="Let an active human-requested teammate send messages to other chats without a confirmation prompt first."
        >
          <Toggle
            label="Control chats without asking"
            on={settings.controlWithoutAsking}
            disabled={busy}
            onChange={(on) => applyPatch({ controlWithoutAsking: on })}
          />
        </Row>
        <Row
          id="crew-merge-proof"
          label="Merge proof"
          description="Require teammates to record proof from checks and diffs before marking a merge-ready task complete."
        >
          <Toggle
            label="Merge proof"
            on={settings.mergeProofEnabled}
            disabled={busy}
            onChange={(on) => applyPatch({ mergeProofEnabled: on })}
          />
        </Row>
        <Row
          id="crew-parallel-tasks"
          label="Parallel tasks"
          description="How many worker tasks a Crew turn may run at the same time (1–12)."
        >
          <select
            aria-label="Parallel tasks"
            value={clampParallelTasks(settings.maxParallelTasks)}
            disabled={busy}
            onChange={(event) =>
              applyPatch({
                maxParallelTasks: clampParallelTasks(Number(event.target.value)),
              })
            }
            className="h-8 cursor-pointer rounded-lg border border-stroke bg-surface px-2.5 text-ui text-content transition-colors hover:border-content/20 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40"
          >
            {PARALLEL_OPTIONS.map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
        </Row>
        <Row
          id="crew-floating-tray"
          label="Menu bar floating chat"
          description="Show the floating chat icon in the macOS menu bar and include teammates in the floating panel roster."
        >
          <Toggle
            label="Menu bar floating chat"
            on={settings.floatingTrayEnabled}
            disabled={busy}
            onChange={(on) => applyPatch({ floatingTrayEnabled: on })}
          />
        </Row>
        <Row
          id="crew-language"
          label="Crew interface language"
          description="Localization catalog for Crew Mission Control, channels, and thread controls."
        >
          <select
            aria-label="Crew language"
            value={locale}
            onChange={(e) => setLocale(e.target.value as CrewLocale)}
            className="h-8 cursor-pointer rounded-lg border border-stroke bg-surface px-2.5 text-ui text-content"
          >
            {CREW_LOCALE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </Row>
      </Group>

      <Group
        title="Provider runtimes & local models"
        description="Check installed AI CLI runtimes, detect local Ollama or LM Studio servers, and configure custom endpoints."
      >
        <ProviderRuntimeDrawer />
      </Group>

      <Group title="Ambient presence & background reliability">
        <Row
          id="crew-dynamic-island"
          label="Dynamic Island pill"
          description="Show an always-on-top status pill near the top notch with 1-click approvals and quick replies."
        >
          <Toggle
            label="Dynamic Island pill"
            on={islandEnabled}
            onChange={(on) => {
              setIslandEnabled(on);
              try {
                localStorage.setItem("vibegrid:crew-island-enabled", on ? "1" : "0");
              } catch {
              }
              if (isTauri()) void invoke("dynamic_island_set_enabled", { enabled: on }).catch(() => {});
            }}
          />
        </Row>
        <Row
          id="crew-agent-dock"
          label="Screen-edge Agent Dock"
          description="Pin an auto-hiding floating vertical dock on the left or right edge of your display."
        >
          <div className="flex items-center gap-2">
            <select
              aria-label="Agent Dock edge"
              value={dockEdge}
              onChange={(e) => {
                const edge = e.target.value === "left" ? "left" : "right";
                setDockEdge(edge);
                try {
                  localStorage.setItem("vibegrid:crew-dock-edge", edge);
                } catch {
                }
                if (isTauri() && dockEnabled) {
                  void invoke("agent_dock_set_config", {
                    config: { enabled: true, edge, autoHide: true },
                  }).catch(() => {});
                }
              }}
              className="h-8 cursor-pointer rounded-lg border border-stroke bg-surface px-2 text-ui text-content"
            >
              <option value="right">Right edge</option>
              <option value="left">Left edge</option>
            </select>
            <Toggle
              label="Screen-edge Agent Dock"
              on={dockEnabled}
              onChange={(on) => {
                setDockEnabled(on);
                try {
                  localStorage.setItem("vibegrid:crew-dock-enabled", on ? "1" : "0");
                } catch {
                }
                if (isTauri()) {
                  void invoke("agent_dock_set_config", {
                    config: { enabled: on, edge: dockEdge, autoHide: true },
                  }).catch(() => {});
                }
              }}
            />
          </div>
        </Row>
        <Row
          id="crew-screen-ask"
          label="Ask about the screen"
          description={
            isNonMacDesktop
              ? "Screen capture overlay is currently available on macOS only."
              : "Capture any screen region, annotate or redact details, and send directly to a teammate."
          }
        >
          <button
            type="button"
            disabled={isNonMacDesktop}
            className="h-8 rounded-lg border border-stroke bg-surface px-3 text-ui text-content hover:border-content/25 disabled:cursor-not-allowed disabled:opacity-40"
            onClick={() => {
              if (isTauri()) void invoke("screen_ask_open").catch(() => {});
            }}
          >
            {isNonMacDesktop ? "macOS only" : "Launch Screen Ask"}
          </button>
        </Row>
        <Row
          id="crew-keep-awake"
          label="Keep computer awake"
          description="Keep this computer awake while enabled so Crew watches and background tasks are not interrupted by sleep."
        >
          <Toggle
            label="Keep computer awake"
            on={keepAwake}
            onChange={(on) => {
              setKeepAwake(on);
              try {
                localStorage.setItem("vibegrid:crew-keep-awake", on ? "1" : "0");
              } catch {
              }
              if (isTauri()) {
                void invoke("crew_set_keep_awake", {
                  enabled: on,
                  onBattery: keepAwakeOnBattery,
                }).catch(() => {});
              }
            }}
          />
        </Row>
        <Row
          id="crew-keep-awake-battery"
          label="Keep awake on battery"
          description="Allow Keep Awake to hold sleep locks even while running on laptop battery."
        >
          <Toggle
            label="Keep awake on battery"
            on={keepAwakeOnBattery}
            disabled={!keepAwake}
            onChange={(on) => {
              setKeepAwakeOnBattery(on);
              try {
                localStorage.setItem("vibegrid:crew-keep-awake-battery", on ? "1" : "0");
              } catch {
              }
              if (isTauri()) {
                void invoke("crew_set_keep_awake", {
                  enabled: keepAwake,
                  onBattery: on,
                }).catch(() => {});
              }
            }}
          />
        </Row>
        <Row
          id="crew-launch-at-login"
          label="Launch at login"
          description={
            isNonMacDesktop
              ? "macOS LaunchAgent autostart is currently available on macOS only."
              : "Automatically start VibeGrid when you sign in on macOS so Crew watches stay online."
          }
        >
          <Toggle
            label="Launch at login"
            on={launchAtLogin}
            disabled={isNonMacDesktop}
            onChange={(on) => {
              setLaunchAtLogin(on);
              try {
                localStorage.setItem("vibegrid:crew-launch-at-login", on ? "1" : "0");
              } catch {
              }
              if (isTauri()) {
                void invoke("crew_set_launch_at_login", { enabled: on }).catch(() => {});
              }
            }}
          />
        </Row>
        <Row
          id="crew-quit-guard"
          label="Quit guard"
          description="Confirm before quitting when teammates are actively running tasks."
        >
          <select
            aria-label="Quit guard"
            value={quitGuard}
            onChange={(e) => {
              const mode = e.target.value as "working" | "always" | "never";
              setQuitGuard(mode);
              try {
                localStorage.setItem("vibegrid:crew-quit-guard", mode);
              } catch {
              }
              if (isTauri()) void invoke("crew_set_quit_guard", { mode }).catch(() => {});
            }}
            className="h-8 cursor-pointer rounded-lg border border-stroke bg-surface px-2.5 text-ui text-content"
          >
            <option value="working">When teammates are working</option>
            <option value="always">Always confirm</option>
            <option value="never">Never</option>
          </select>
        </Row>
      </Group>

      <Group title="Crew chat appearance">
        <Row
          id="crew-bubble-style"
          label="Message bubble style"
          description="Choose between softly tinted teammate bubbles or minimal flat rows."
        >
          <select
            aria-label="Message bubble style"
            value={appearance.bubbleStyle}
            onChange={(e) =>
              setAppearance(saveCrewAppearance({ bubbleStyle: e.target.value as CrewBubbleStyle }))
            }
            className="h-8 cursor-pointer rounded-lg border border-stroke bg-surface px-2.5 text-ui text-content"
          >
            <option value="tinted">Tinted bubbles</option>
            <option value="flat">Minimal flat</option>
          </select>
        </Row>
        <Row
          id="crew-chat-backdrop"
          label="Chat backdrop"
          description="Subtle surface texture behind Crew conversations."
        >
          <div className="flex items-center gap-2">
            <select
              aria-label="Chat backdrop"
              value={appearance.backdrop}
              onChange={(e) =>
                setAppearance(saveCrewAppearance({ backdrop: e.target.value as CrewBackdropKind }))
              }
              className="h-8 cursor-pointer rounded-lg border border-stroke bg-surface px-2.5 text-ui text-content"
            >
              <option value="none">Clean</option>
              <option value="subtle-grid">Subtle grid</option>
              <option value="ambient-mesh">Ambient mesh</option>
            </select>
            {appearance.backdropImageUrl ? (
              <button
                type="button"
                className="h-8 rounded-lg border border-stroke bg-surface px-2.5 text-ui text-content hover:border-content/25"
                onClick={() => setAppearance(saveCrewAppearance({ backdropImageUrl: null }))}
              >
                Clear image
              </button>
            ) : null}
          </div>
        </Row>
        <Row
          id="crew-json-themes"
          label="Custom JSON theme palettes"
          description="Load validated palette JSON files from your app data themes folder and apply with a sweep transition."
        >
          <div className="flex items-center gap-2">
            {palettesLoaded ? (
              <select
                aria-label="Custom JSON theme palette"
                value={appearance.customPaletteId ?? ""}
                onChange={(e) => {
                  const id = e.target.value || null;
                  setAppearance(saveCrewAppearance({ customPaletteId: id }));
                  const found = palettes.find((p) => p.id === id) ?? null;
                  applyCustomThemePalette(found);
                }}
                className="h-8 cursor-pointer rounded-lg border border-stroke bg-surface px-2.5 text-ui text-content"
              >
                <option value="">Default theme</option>
                {palettes.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.appearance})
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              className="h-8 rounded-lg border border-stroke bg-surface px-2.5 text-ui text-content hover:border-content/25"
              onClick={() => {
                setPalettesLoaded(true);
                if (isTauri()) {
                  void invoke<CustomThemePaletteRecord[]>("theme_palettes_list")
                    .then((rows) => {
                      if (Array.isArray(rows)) setPalettes(rows);
                    })
                    .catch(() => {});
                }
              }}
            >
              {palettesLoaded ? "Reload" : "Load themes"}
            </button>
          </div>
        </Row>
      </Group>

      <Group title="Crew keyboard shortcuts">
        {CREW_SHORTCUT_SPECS.map((spec) => {
          const isRecording = recordingAction === spec.action;
          return (
            <Row key={spec.action} id={spec.action} label={spec.label} description="">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="h-8 rounded-lg border border-stroke bg-surface px-2.5 font-mono text-[12px] text-content hover:border-content/25"
                  onClick={() => setRecordingAction(isRecording ? null : spec.action)}
                  onKeyDown={(e) => {
                    if (!isRecording) return;
                    e.preventDefault();
                    if (e.key === "Escape") {
                      setRecordingAction(null);
                      return;
                    }
                    const combo = formatKeyEventToBinding(e.nativeEvent);
                    if (combo && combo.includes("+")) {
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

      {editingId ? (
        <TeammateSheet
          profileId={editingId}
          recents={recents}
          cwd={cwd}
          onClose={() => setEditingId(null)}
        />
      ) : null}
      {creating ? (
        <NewTeammateDialog
          recents={recents}
          onClose={() => setCreating(false)}
          onCreated={() => setCreating(false)}
        />
      ) : null}
      {packsOpen ? <CrewPacksModal onClose={() => setPacksOpen(false)} /> : null}
      {integrationsOpen ? (
        <CrewIntegrationsModal
          profiles={state.profiles}
          onClose={() => setIntegrationsOpen(false)}
        />
      ) : null}
    </div>
  );
}
