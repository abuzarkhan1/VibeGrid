import { useEffect, useState, type CSSProperties } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { HarnessId } from "../../sessions/model/session";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { Popover } from "../../../shared/ui/Popover";
import { Segmented } from "../../../shared/ui/Segmented";
import { ChevronDown, Trash2, X } from "../../../shared/ui/icons";
import { ModelPicker } from "../../sessions/ui/ModelPicker";
import { loadSkills, type Skill } from "../../skills/model/skills";
import { Mascot } from "../kit/Mascot";
import {
  PINNED_SKILLS_MAX,
  SCOPE_PATHS_MAX,
} from "./../model/templates";
import {
  TeammateRevisionConflict,
  removeApprovalRule,
  removeTeammate,
  saveTeammateWatch,
  deleteTeammateWatch,
  setTeammateStatus,
  updateTeammate,
  writeTeammateMemory,
} from "../model/teammatesActions";
import { refreshTeammates, useTeammatesState } from "../model/teammatesStore";
import { buildWatchFromForm, DEFAULT_WATCH_FORM, type WatchFormValues } from "../model/watchForm";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import { closeTeammateUi, loadOpenTeammateId } from "../model/teammateUiBus";
import type {
  PinnedSkill,
  TeammateAutonomy,
  TeammateMascot,
  TeammateModelSelection,
} from "../model/types";
import { MascotPicker } from "./MascotPicker";
import { loadTeammateUsageSummaries, saveTeammateBudget } from "../model/teammateSpend";
import {
  DEFAULT_TEAMMATE_CAPABILITIES,
  loadTeammateCapabilities,
  saveTeammateCapabilities,
  type TeammateCapabilities,
} from "../model/capabilityGuard";
import {
  notificationChoices,setNotificationChoices,notificationEvents,
  getTeammateNotificationLevel,
  loadCrewSoundChoice,
  playCrewSound,
  saveCrewSoundChoice,
  setTeammateNotificationLevel,
  type CrewSoundChoice,
  type TeammateNotificationLevel,
} from "../model/teammateNotifyPrefs";
import {
  loadTeammateBusyPrefs,
  saveTeammateBusyPrefs,
  type CrewBusyMode,
} from "../model/busyMessageMode";
import { BackupModelsSection } from "./BackupModelsSection";
import { BrowserTeachBar } from "./BrowserTeachBar";
import { SlidingTabs } from "./CrewMotionKit";
import { loadTeammateVoicePref, saveTeammateVoicePref } from "../model/crewSpeech";
import { useCrewText } from "../model/crewI18n";
import {
  enforcementBadgeClassName,
  FALLBACK_MCP_ENFORCEMENT_INFO,
  formatEnforceableHarnesses,
  getMcpEnforcementForHarness,
  isHarnessMcpEnforceable,
  loadMcpEnforcementInfo,
  type McpEnforcementInfo,
  type McpEnforcementMode,
} from "../model/mcpEnforcement";
import type { RecentProject } from "../../projects/model/recents";

type FormState = {
  name: string;
  role: string;
  mascot: TeammateMascot;
  instructions: string;
  autonomy: TeammateAutonomy;
  pinned: boolean;
  scopeAll: boolean;
  projects: string[];
  foldersText: string;
  taskEngine: boolean;
  taskHarness: HarnessId;
  taskModel: string;
  taskModelSettings: Record<string, string>;
  pinnedSkills: PinnedSkill[];
};

function fromProfile(p: {
  name: string;
  role: string;
  mascot: TeammateMascot;
  instructions: string;
  autonomy: TeammateAutonomy;
  pinned: boolean;
  scope: { projects: "all" | string[]; paths: string[] };
  taskModelSelection?: TeammateModelSelection;
  pinnedSkills: PinnedSkill[];
}, fallbackHarness: HarnessId): FormState {
  return {
    name: p.name,
    role: p.role,
    mascot: { ...p.mascot },
    instructions: p.instructions,
    autonomy: p.autonomy,
    pinned: p.pinned,
    scopeAll: p.scope.projects === "all",
    projects: Array.isArray(p.scope.projects) ? p.scope.projects : [],
    foldersText: p.scope.paths.join(", "),
    taskEngine: !!p.taskModelSelection?.model,
    taskHarness: (p.taskModelSelection?.harness || fallbackHarness) as HarnessId,
    taskModel: p.taskModelSelection?.model ?? "",
    taskModelSettings: p.taskModelSelection?.modelSettings ?? {},
    pinnedSkills: p.pinnedSkills.map((s) => ({ ...s })),
  };
}

export function TeammateSheet({
  profileId,
  initialTab,
  highlightRowId,
  recents,
  cwd,
  onClose,
}: {
  readonly profileId: string;
  readonly initialTab?: "profile" | "guardrails" | "watches" | undefined;
  readonly highlightRowId?: string | undefined;
  readonly recents: readonly RecentProject[];
  readonly cwd?: string | undefined;
  readonly onClose: () => void;
}) {
  const state = useTeammatesState();
  const profile = state.profiles.find((p) => p.id === profileId);
  const fallbackHarness = (profile?.chatModelSelection.harness || "codex") as HarnessId;
  const [form, setForm] = useState<FormState>(() =>
    profile ? fromProfile(profile, fallbackHarness) : (null as unknown as FormState),
  );
  const [baseRevision, setBaseRevision] = useState(profile?.revision ?? 0);
  const [conflict, setConflict] = useState<TeammateRevisionConflict | null>(null);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projectsAnchor, setProjectsAnchor] = useState<HTMLElement | null>(null);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [skillsAnchor, setSkillsAnchor] = useState<HTMLElement | null>(null);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watchForm, setWatchForm] = useState<WatchFormValues>(DEFAULT_WATCH_FORM);
  const [watchFormOpen, setWatchFormOpen] = useState(false);
  const [watchError, setWatchError] = useState<string | null>(null);
  const [watchBusy, setWatchBusy] = useState(false);
  const [memoryText, setMemoryText] = useState<string>(profile?.memory ?? "");
  const [memorySaving, setMemorySaving] = useState(false);
  const [memoryNote, setMemoryNote] = useState<string | null>(null);
  const [memoryError, setMemoryError] = useState<string | null>(null);
  const [dailyBudgetInput, setDailyBudgetInput] = useState<string>("");
  const [budgetAutoPause, setBudgetAutoPause] = useState<boolean>(true);
  const [capabilities, setCapabilities] = useState<TeammateCapabilities>(
    DEFAULT_TEAMMATE_CAPABILITIES,
  );
  const [watchTestResult, setWatchTestResult] = useState<string | null>(null);
  const [watchTesting, setWatchTesting] = useState(false);
  const [sheetTab, setSheetTab] = useState<"profile" | "guardrails" | "watches">(
    initialTab ?? "profile",
  );
  const [notifyLevel, setNotifyLevel] = useState<TeammateNotificationLevel>(() =>
    getTeammateNotificationLevel(profileId),
  );
  const [events,setEvents]=useState(()=>notificationChoices(profileId));
  const [soundChoice, setSoundChoice] = useState<CrewSoundChoice>(() => loadCrewSoundChoice());
  const [busyPrefs, setBusyPrefs] = useState(() => loadTeammateBusyPrefs(profileId));
  const { t } = useCrewText();
  const [browserProfiles, setBrowserProfiles] = useState<Array<{ profileId: string; name: string }>>(
    [],
  );
  const [mcpEnforcementInfo, setMcpEnforcementInfo] = useState<readonly McpEnforcementInfo[]>(
    () => FALLBACK_MCP_ENFORCEMENT_INFO,
  );
  const [mcpAclRows, setMcpAclRows] = useState<
    Array<{ serverKey: string; allowedTeammateIds: string[] | null }>
  >([]);

  useEffect(() => {
    let cancelled = false;
    void loadMcpEnforcementInfo().then((rows) => {
      if (!cancelled) setMcpEnforcementInfo(rows);
    });
    if (sheetTab !== "guardrails" || !isTauri()) {
      return () => {
        cancelled = true;
      };
    }
    void invoke<Array<{ profileId: string; name: string }>>("teammates_browser_profiles_list")
      .then((rows) => {
        if (!cancelled && Array.isArray(rows)) setBrowserProfiles(rows);
      })
      .catch(() => {});
    void invoke<Array<{ serverKey: string; allowedTeammateIds: string[] | null }>>(
      "teammates_mcp_acl_list",
    )
      .then((rows) => {
        if (!cancelled && Array.isArray(rows)) setMcpAclRows(rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sheetTab]);

  useEffect(() => {
    if (initialTab) setSheetTab(initialTab);
  }, [initialTab, profileId]);

  useEffect(() => {
    if (!highlightRowId) return;
    const timer = window.setTimeout(() => {
      const row = document.querySelector<HTMLElement>(
        `[data-setting-row="${CSS.escape(highlightRowId)}"]`,
      );
      if (!row) return;
      row.scrollIntoView({ behavior: "smooth", block: "center" });
      row.setAttribute("data-setting-highlighted", "true");
      window.setTimeout(() => row.removeAttribute("data-setting-highlighted"), 1800);
    }, 60);
    return () => window.clearTimeout(timer);
  }, [highlightRowId, sheetTab]);

  useEffect(() => {
    let cancelled = false;
    void loadTeammateUsageSummaries(profileId).then((rows) => {
      if (cancelled) return;
      const row = rows[0];
      if (!row) return;
      setDailyBudgetInput(row.dailyLimitUsd != null ? String(row.dailyLimitUsd) : "");
      setBudgetAutoPause(row.autoPause);
    });
    void loadTeammateCapabilities(profileId).then((caps) => {
      if (!cancelled) setCapabilities(caps);
    });
    return () => {
      cancelled = true;
    };
  }, [profileId]);

  useEffect(() => {
    if (profile) {
      setForm(fromProfile(profile, fallbackHarness));
      setBaseRevision(profile.revision);
      setConflict(null);
      setMemoryText(profile.memory ?? "");
      setMemoryNote(null);
      setMemoryError(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId]);

  useEffect(() => {
    if (!form || !skillsOpen) return;
    setSkillsLoading(true);
    const targetCwd = cwd || (Array.isArray(profile?.scope.projects) ? profile.scope.projects[0] : "") || "";
    loadSkills({ harness: form.taskEngine ? form.taskHarness : fallbackHarness, cwd: targetCwd })
      .then((list) => setSkills(list.filter((s) => s.kind === "file")))
      .catch(() => setSkills([]))
      .finally(() => setSkillsLoading(false));
  }, [skillsOpen, cwd, profile?.scope.projects, fallbackHarness, form?.taskEngine, form?.taskHarness]);

  if (!profile || !form) {
    return (
      <Modal onClose={onClose} title="Teammate" size="sm" className="tm tm-dialog">
        <div className="tm px-6 pb-6 pt-4 text-[13px] text-content-muted">This teammate was removed.</div>
      </Modal>
    );
  }

  const isMain = profile.kind === "main";
  const activeHarness = (form.taskEngine ? form.taskHarness : fallbackHarness).toLowerCase();
  const activeMcpEnforcement = getMcpEnforcementForHarness(mcpEnforcementInfo, activeHarness);
  const mcpModeLabel = (mode: McpEnforcementMode): string => {
    if (mode === "native") return t("crew.mcp.badge.native");
    if (mode === "isolated-config") return t("crew.mcp.badge.isolated");
    return t("crew.mcp.badge.blocked");
  };
  const deniedMcpServers = mcpAclRows.filter(
    (row) => row.allowedTeammateIds !== null && !row.allowedTeammateIds.includes(profile.id),
  );
  const allowedMcpServers = mcpAclRows.filter(
    (row) => row.allowedTeammateIds === null || row.allowedTeammateIds.includes(profile.id),
  );
  const ownWatches = state.watches.filter((w) => w.teammateId === profile.id);
  const scopePathItems = form.foldersText
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const scopeError = scopePathItems.length > SCOPE_PATHS_MAX
    ? `At most ${SCOPE_PATHS_MAX} folder patterns are allowed.`
    : null;

  const memoryDirty = memoryText !== (profile.memory ?? "");

  const saveMemory = async () => {
    if (memorySaving || !memoryDirty) return;
    setMemorySaving(true);
    setMemoryError(null);
    setMemoryNote(null);
    try {
      await writeTeammateMemory(profile.id, memoryText);
      setMemoryNote("Memory saved.");
    } catch (err) {
      setMemoryError(String(err instanceof Error ? err.message : err));
    } finally {
      setMemorySaving(false);
    }
  };

  const save = async () => {
    if (busy || scopeError || !form.name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await updateTeammate(
        profile.id,
        {
          ...(isMain ? {} : { name: form.name.trim() }),
          role: form.role.trim(),
          ...(!isMain ? { mascot: form.mascot } : {}),
          instructions: form.instructions,
          autonomy: form.autonomy,
          pinned: form.pinned,
          ...(isMain
            ? {}
            : {
                scope: {
                  projects: form.scopeAll ? "all" : form.projects,
                  paths: scopePathItems,
                },
              }),
          pinnedSkills: form.pinnedSkills,
          ...(form.taskEngine && form.taskModel
            ? {
                taskHarness: form.taskHarness,
                taskModel: form.taskModel,
                taskModelSettings: form.taskModelSettings,
              }
            : { clearTaskModel: true }),
        },
        baseRevision,
      );
      if (memoryDirty) {
        await writeTeammateMemory(profile.id, memoryText);
      }
      const parsedBudget = dailyBudgetInput.trim() ? Number(dailyBudgetInput.trim()) : null;
      await saveTeammateBudget({
        teammateId: profile.id,
        dailyLimitUsd:
          parsedBudget != null && Number.isFinite(parsedBudget) && parsedBudget > 0
            ? parsedBudget
            : null,
        autoPause: budgetAutoPause,
      }).catch(() => undefined);
      await saveTeammateCapabilities(profile.id, capabilities).catch(() => undefined);
      onClose();
    } catch (err) {
      if (err instanceof TeammateRevisionConflict) {
        setConflict(err);
      } else {
        setError(String(err instanceof Error ? err.message : err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      title={isMain ? "Edit Lead" : `Edit ${profile.name}`}
      description="Standing instructions, task engine, scope and approvals for this teammate."
      size="md"
      className="tm tm-dialog"
      fitViewport
    >
      <div className="tm tm-dialog__scroll">
        <SlidingTabs
          value={sheetTab}
          onChange={setSheetTab}
          ariaLabel="Teammate settings sections"
          options={[
            { value: "profile", label: "Profile" },
            { value: "guardrails", label: "Guardrails & Budget" },
            { value: "watches", label: `Watches & Rules (${ownWatches.length + profile.rules.length})` },
          ]}
        />

        {isMain && sheetTab === "profile" ? (
          <div className="rounded-xl bg-content/5 px-3 py-2.5 text-[12px] text-content-muted">
            Lead is your main coordinator. Its name and mascot are part of your workspace identity.
          </div>
        ) : null}

        {conflict ? (
          <div className="tm-banner" role="alert">
            <div className="flex flex-col gap-2">
              <strong>This teammate changed elsewhere.</strong>
              <span>Reload the latest version or keep your edits on top of revision {conflict.currentRevision}.</span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className="tm-btn tm-btn--sm"
                  onClick={() => {
                    setForm(fromProfile(conflict.serverProfile ?? profile, fallbackHarness));
                    setBaseRevision(conflict.currentRevision);
                    setConflict(null);
                  }}
                >
                  Reload latest
                </button>
                <button
                  type="button"
                  className="tm-btn tm-btn--sm tm-btn--primary"
                  onClick={() => {
                    setBaseRevision(conflict.currentRevision);
                    setConflict(null);
                  }}
                >
                  Rebase my edits
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {sheetTab === "profile" ? (
          <>
        <div className="tm-identity tm-identity--sheet">
          <div className="tm-identity__fields">
            <div className="tm-form-field">
              <label htmlFor="tm-sheet-name" className="tm-field-label">Name</label>
              <input
                id="tm-sheet-name"
                className="tm-text-input tm-text-input--name"
                aria-label="Teammate name"
                value={form.name}
                disabled={isMain}
                autoFocus
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>
            <div className="tm-form-field">
              <label htmlFor="tm-sheet-role" className="tm-field-label">Role</label>
              <input
                id="tm-sheet-role"
                className="tm-text-input"
                aria-label="Teammate role"
                placeholder="Role"
                value={form.role}
                onChange={(e) => setForm({ ...form, role: e.target.value })}
              />
            </div>
          </div>
          <div
            className="tm-mascot-preview tm-mascot-preview--square"
            style={{ "--tm-preview-glow": form.mascot.color } as CSSProperties}
          >
            <Mascot
              shape={form.mascot.shape}
              color={form.mascot.color}
              main={isMain || undefined}
              kind={profile.kind}
              size={60}
            />
          </div>
        </div>

        {!isMain ? <MascotPicker value={form.mascot} onChange={(mascot) => setForm({ ...form, mascot })} /> : null}

        <div className="tm-form-field">
          <span className="tm-field-label">Standing instructions</span>
          <textarea
            className="tm-textarea"
            value={form.instructions}
            onChange={(e) => setForm({ ...form, instructions: e.target.value })}
          />
        </div>

        <div className="tm-form-field">
          <div className="tm-form-field__head">
            <label htmlFor="tm-sheet-memory" className="tm-field-label">
              Memory (<code>MEMORY.md</code>)
            </label>
            <div className="flex items-center gap-2">
              {memoryNote ? <span className="tm-field-hint">{memoryNote}</span> : null}
              <button
                type="button"
                className="tm-btn tm-btn--sm"
                disabled={!memoryDirty || memorySaving}
                onClick={() => void saveMemory()}
              >
                {memorySaving ? "Saving…" : "Save memory"}
              </button>
            </div>
          </div>
          <textarea
            id="tm-sheet-memory"
            className="tm-textarea font-mono text-[12px]"
            rows={4}
            aria-label="Teammate memory"
            placeholder={
              isMain
                ? "Preferences and facts remembered across your entire Crew…"
                : "Facts, decisions and preferences remembered by this teammate…"
            }
            value={memoryText}
            onChange={(e) => {
              setMemoryText(e.target.value);
              setMemoryNote(null);
            }}
          />
          {memoryError ? <span className="text-[11.5px] text-danger-fg">{memoryError}</span> : null}
        </div>

        <div className="tm-field-rows">
          <div className="tm-field-row">
            <span className="tm-field-row__label">Task startup</span>
            <button className="tm-select-btn" type="button" onClick={()=>setSheetTab("guardrails")}>{form.autonomy==="auto"?"Auto-start":"Ask first"} · Guardrails →</button>
          </div>
          <div className="tm-field-row">
            <span className="tm-field-row__label">Task engine</span>
            <div className="tm-field-row__control">
              <button
                type="button"
                role="switch"
                aria-checked={form.taskEngine}
                aria-label="Use a separate model for parallel tasks"
                className="tm-switch"
                onClick={() => setForm({ ...form, taskEngine: !form.taskEngine })}
              />
              {form.taskEngine ? (
                <div className="flex items-center gap-1.5">
                  <div className="tm-model-select">
                    <ModelPicker
                      harness={form.taskHarness}
                      model={form.taskModel}
                      values={form.taskModelSettings}
                      side="bottom"
                      variant="pill"
                      onChange={(h, m) => setForm({ ...form, taskHarness: h, taskModel: m })}
                      onSettingsChange={(s) => setForm({ ...form, taskModelSettings: s })}
                    />
                  </div>
                  <span
                    data-mcp-enforcement-badge={activeMcpEnforcement.mode}
                    aria-label={t("crew.mcp.sheet.enforcementAria", { harness: activeHarness })}
                    title={activeMcpEnforcement.mechanism}
                    className={enforcementBadgeClassName(activeMcpEnforcement.mode)}
                  >
                    {t("crew.mcp.harnessBadge", {
                      harness: activeHarness,
                      mode: mcpModeLabel(activeMcpEnforcement.mode),
                    })}
                  </span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <span className="text-[12px] text-content-muted">Uses chat engine</span>
                  <span
                    data-mcp-enforcement-badge={activeMcpEnforcement.mode}
                    aria-label={t("crew.mcp.sheet.enforcementAria", { harness: activeHarness })}
                    title={activeMcpEnforcement.mechanism}
                    className={enforcementBadgeClassName(activeMcpEnforcement.mode)}
                  >
                    {t("crew.mcp.harnessBadge", {
                      harness: activeHarness,
                      mode: mcpModeLabel(activeMcpEnforcement.mode),
                    })}
                  </span>
                </div>
              )}
            </div>
          </div>

          {!isMain ? (
          <div className="tm-field-row">
            <span className="tm-field-row__label">Projects</span>
            <div className="tm-field-row__control">
              <button
                type="button"
                className="tm-select-btn"
                aria-expanded={projectsOpen}
                onClick={(e) => { setProjectsAnchor(e.currentTarget); setProjectsOpen((v) => !v); }}
              >
                <span>{form.scopeAll ? "All projects" : `${form.projects.length} selected`}</span>
                <ChevronDown className="tm-select-btn__chevron size-3.5 shrink-0 text-content-muted" aria-hidden="true" />
              </button>
              {projectsOpen ? (
                <Popover anchor={projectsAnchor} onDismiss={() => setProjectsOpen(false)} width={280}>
                  <div className="tm">
                    <div className="tm-menu">
                      <label className="tm-menu__item cursor-pointer">
                        <input type="checkbox" checked={form.scopeAll} onChange={() => setForm({ ...form, scopeAll: true, projects: [] })} />
                        All projects
                      </label>
                      <div className="tm-menu__sep" />
                      <div className="max-h-48 overflow-y-auto">
                        {recents.map((project) => (
                          <label key={project.path} className="tm-menu__item cursor-pointer" title={project.path}>
                            <input
                              type="checkbox"
                              checked={!form.scopeAll && form.projects.includes(project.path)}
                              onChange={() => {
                                const next = form.projects.includes(project.path)
                                  ? form.projects.filter((p) => p !== project.path)
                                  : [...form.projects, project.path];
                                setForm({ ...form, projects: next, scopeAll: next.length === 0 });
                              }}
                            />
                            <span className="truncate">{project.path.split("/").filter(Boolean).pop() ?? project.path}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>
                </Popover>
              ) : null}
            </div>
          </div>
          ) : null}
        </div>

        {!isMain ? (
        <div className="flex flex-col gap-1.5">
          <label className="text-[12px] font-medium" htmlFor="tm-folders-input">
            Folder globs <span className="font-normal text-content-muted">(comma-separated, max {SCOPE_PATHS_MAX})</span>
          </label>
          <input
            id="tm-folders-input"
            className="tm-text-input"
            placeholder="src/web/**, packages/api/**"
            value={form.foldersText}
            onChange={(e) => setForm({ ...form, foldersText: e.target.value })}
          />
          {scopeError ? <span className="text-[11.5px] text-danger-fg">{scopeError}</span> : null}
        </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <span className="text-[12px] font-medium">Pinned skills ({form.pinnedSkills.length}/{PINNED_SKILLS_MAX})</span>
          <div className="flex flex-wrap items-center gap-2">
            {form.pinnedSkills.map((skill) => (
              <span key={`${skill.name}:${skill.path}`} className="tm-chip">
                {skill.name}
                <button
                  type="button"
                  className="border-0 bg-transparent p-0 text-current cursor-pointer"
                  aria-label={`Unpin ${skill.name}`}
                  onClick={() =>
                    setForm({ ...form, pinnedSkills: form.pinnedSkills.filter((s) => s.path !== skill.path) })
                  }
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
            <button
              type="button"
              className="tm-btn tm-btn--sm"
              disabled={form.pinnedSkills.length >= PINNED_SKILLS_MAX}
              onClick={(e) => { setSkillsAnchor(e.currentTarget); setSkillsOpen((v) => !v); }}
            >
              Add skill <ChevronDown className="size-3" />
            </button>
          </div>
          {skillsOpen ? (
            <Popover anchor={skillsAnchor} onDismiss={() => setSkillsOpen(false)} width={320}>
              <div className="tm">
                <div className="tm-menu">
                  {skillsLoading ? <div className="p-2 text-xs text-content-muted">Loading skills…</div> : null}
                  {!skillsLoading && skills.length === 0 ? (
                    <div className="p-2 text-xs text-content-muted">No file skills found for this project.</div>
                  ) : null}
                  <div className="max-h-56 overflow-y-auto">
                    {skills.map((skill) => {
                      if (skill.kind !== "file") return null;
                      const path = skill.path.endsWith(".md") ? skill.path : `${skill.path}/SKILL.md`;
                      const selected = form.pinnedSkills.some((s) => s.path === path);
                      return (
                        <label key={path} className="tm-menu__item cursor-pointer" title={skill.description}>
                          <input
                            type="checkbox"
                            checked={selected}
                            disabled={!selected && form.pinnedSkills.length >= PINNED_SKILLS_MAX}
                            onChange={() => {
                              const next = selected
                                ? form.pinnedSkills.filter((s) => s.path !== path)
                                : [...form.pinnedSkills, { name: skill.name, path }];
                              setForm({ ...form, pinnedSkills: next });
                            }}
                          />
                          <span className="truncate">{skill.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              </div>
            </Popover>
          ) : null}
        </div>

        <div className="tm-field-rows">
          <div className="tm-field-row">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Pinned in sidebar</span>
              <span className="text-[11px] text-content-muted">Keep this teammate above the rest of your crew</span>
            </div>
            <div className="tm-field-row__control">
              <button
                type="button"
                role="switch"
                aria-label="Pinned in sidebar"
                aria-checked={form.pinned}
                className="tm-switch"
                disabled={isMain}
                onClick={() => setForm({ ...form, pinned: !form.pinned })}
              />
            </div>
          </div>
        </div>
          </>
        ) : null}

        {sheetTab === "guardrails" ? (
        <div className="tm-field-rows">
          <div className="tm-field-row">
            <span className="tm-field-row__label">Autonomy</span>
            <div className="tm-field-row__control">
              <Segmented
                label="Autonomy"
                value={form.autonomy}
                options={[
                  { value: "auto", label: "Auto-start" },
                  { value: "ask", label: "Ask first" },
                ]}
                onChange={(v) => setForm({ ...form, autonomy: v as TeammateAutonomy })}
                className="tm-segmented w-52"
              />
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="budget-cap">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Daily spend cap (USD)</span>
              <span className="text-[11px] text-content-muted">Leave blank for no daily limit</span>
            </div>
            <div className="tm-field-row__control">
              <input
                type="number"
                min="0"
                step="0.5"
                placeholder="No cap"
                aria-label="Daily spend cap USD"
                className="tm-input w-24 text-right tabular-nums"
                value={dailyBudgetInput}
                onChange={(e) => setDailyBudgetInput(e.target.value)}
              />
            </div>
          </div>
          <div className="tm-field-row">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Auto-pause on cap</span>
              <span className="text-[11px] text-content-muted">Pause autonomous runs if daily budget is hit</span>
            </div>
            <div className="tm-field-row__control">
              <button
                type="button"
                role="switch"
                aria-label="Auto-pause on cap"
                aria-checked={budgetAutoPause}
                className="tm-switch"
                onClick={() => setBudgetAutoPause((v) => !v)}
              />
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="can-write-files">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Allow file edits</span>
              <span className="text-[11px] text-content-muted">Turn off for read-only reviewers & researchers</span>
            </div>
            <div className="tm-field-row__control">
              <button
                type="button"
                role="switch"
                aria-label="Allow file edits"
                aria-checked={capabilities.canWriteFiles}
                className="tm-switch"
                onClick={() =>
                  setCapabilities((c) => ({ ...c, canWriteFiles: !c.canWriteFiles }))
                }
              />
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="can-run-shell">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Allow shell commands</span>
              <span className="text-[11px] text-content-muted">Turn off to refuse every command that asks for approval</span>
            </div>
            <div className="tm-field-row__control">
              <button
                type="button"
                role="switch"
                aria-label="Allow shell commands"
                aria-checked={capabilities.canRunShell}
                className="tm-switch"
                onClick={() =>
                  setCapabilities((c) => ({ ...c, canRunShell: !c.canRunShell }))
                }
              />
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="can-use-browser">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Allow browser / visual capture</span>
              <span className="text-[11px] text-content-muted">Let this teammate inspect pages and attach visual proof</span>
            </div>
            <div className="tm-field-row__control">
              <button
                type="button"
                role="switch"
                aria-label="Allow browser"
                aria-checked={capabilities.canUseBrowser}
                className="tm-switch"
                onClick={() =>
                  setCapabilities((c) => ({ ...c, canUseBrowser: !c.canUseBrowser }))
                }
              />
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="can-git-push">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Allow git push</span>
              <span className="text-[11px] text-content-muted">Off means publishing goes through the Ship PR card. Applies the next time the agent starts</span>
            </div>
            <div className="tm-field-row__control">
              <button
                type="button"
                role="switch"
                aria-label="Allow git push"
                aria-checked={capabilities.canGitPush}
                className="tm-switch"
                onClick={() =>
                  setCapabilities((c) => ({ ...c, canGitPush: !c.canGitPush }))
                }
              />
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="enforce-path-scope">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Enforce folder scope</span>
              <span className="text-[11px] text-content-muted">Hard-guard writes outside allowed folder patterns</span>
            </div>
            <div className="tm-field-row__control">
              <button
                type="button"
                role="switch"
                aria-label="Enforce folder scope"
                aria-checked={capabilities.enforcePathScope}
                className="tm-switch"
                onClick={() =>
                  setCapabilities((c) => ({ ...c, enforcePathScope: !c.enforcePathScope }))
                }
              />
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="mcp-access">
            <div className="flex flex-col gap-0.5">
              <span className="tm-field-row__label">{t("crew.mcp.sheet.title")}</span>
              <span className="text-[11px] text-content-muted">
                {t("crew.mcp.sheet.subtitle", { harness: activeHarness })}
                {" · "}
                {deniedMcpServers.length === 0
                  ? t("crew.mcp.sheet.allAllowed")
                  : t("crew.mcp.sheet.restrictedSummary", {
                      allowed: allowedMcpServers.length,
                      denied: deniedMcpServers.length,
                    })}
              </span>
              {deniedMcpServers.length > 0 && !isHarnessMcpEnforceable(activeMcpEnforcement.mode) ? (
                <span
                  role="note"
                  className="mt-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[10.5px] text-amber-200"
                >
                  {t("crew.mcp.sheet.blockedWarning", {
                    harness: activeHarness,
                    enforceable: formatEnforceableHarnesses(mcpEnforcementInfo),
                  })}
                </span>
              ) : null}
            </div>
            <div className="tm-field-row__control">
              <span
                data-mcp-enforcement-badge={activeMcpEnforcement.mode}
                aria-label={t("crew.mcp.sheet.enforcementAria", { harness: activeHarness })}
                title={activeMcpEnforcement.mechanism}
                className={enforcementBadgeClassName(activeMcpEnforcement.mode)}
              >
                {t("crew.mcp.harnessBadge", {
                  harness: activeHarness,
                  mode: mcpModeLabel(activeMcpEnforcement.mode),
                })}
              </span>
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="notifications">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Notifications</span>
              <span className="text-[11px] text-content-muted">Choose when this teammate alerts you</span>
            </div>
            <div className="tm-field-row__control">
              <select
                aria-label="Notification level"
                className="tm-select"
                value={notifyLevel}
                onChange={(e) => {
                  const next = e.target.value as TeammateNotificationLevel;
                  setNotifyLevel(next);
                  setTeammateNotificationLevel(profileId, next);setEvents(notificationChoices(profileId));
                }}
              >
                <option value="all">All replies & approvals</option>
                <option value="needs-me">Needs me only</option>
                <option value="errors-only">Errors only</option>
                <option value="muted">Muted</option>
              </select>
              {notifyLevel!=="muted" && <fieldset className="grid grid-cols-2 gap-1 text-xs" aria-label="Notification events">
                {notificationEvents.map(event=><label key={event} className="capitalize">
                  <input type="checkbox" checked={events.includes(event)} onChange={e=>{
                    const next=e.target.checked?[...events,event]:events.filter(kind=>kind!==event);
                    setNotificationChoices(profileId,next);setEvents(next);
                  }}/> {event}
                </label>)}
              </fieldset>}
            </div>
          </div>
          <div className="tm-field-row">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Crew alert sound</span>
              <span className="text-[11px] text-content-muted">Audio tone for Crew notifications</span>
            </div>
            <div className="tm-field-row__control">
              <select
                aria-label="Crew alert sound"
                className="tm-select"
                value={soundChoice}
                onChange={(e) => {
                  const next = e.target.value as CrewSoundChoice;
                  setSoundChoice(next);
                  saveCrewSoundChoice(next);
                  playCrewSound(next);
                }}
              >
                <option value="chime">Chime</option>
                <option value="pop">Pop</option>
                <option value="ping">Ping</option>
                <option value="subtle">Subtle</option>
                <option value="none">Silent</option>
              </select>
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="busy-mode">
            <div className="flex flex-col">
              <span className="tm-field-row__label">When busy</span>
              <span className="text-[11px] text-content-muted">Queue follow-ups or steer the active turn</span>
            </div>
            <div className="tm-field-row__control">
              <Segmented
                label="Busy message mode"
                value={busyPrefs.busyMode}
                options={[
                  { value: "queue", label: "Queue" },
                  { value: "steer", label: "Steer" },
                ]}
                onChange={(v) => {
                  const next = { ...busyPrefs, busyMode: v as CrewBusyMode };
                  setBusyPrefs(next);
                  saveTeammateBusyPrefs(profileId, next);
                }}
                className="tm-segmented w-44"
              />
            </div>
          </div>
          <div className="tm-field-row">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Quick acknowledgement</span>
              <span className="text-[11px] text-content-muted">Send a short status ping when picking up long tasks</span>
            </div>
            <div className="tm-field-row__control">
              <button
                type="button"
                role="switch"
                aria-label="Quick acknowledgement"
                aria-checked={busyPrefs.quickAck}
                className="tm-switch"
                onClick={() => {
                  const next = { ...busyPrefs, quickAck: !busyPrefs.quickAck };
                  setBusyPrefs(next);
                  saveTeammateBusyPrefs(profileId, next);
                }}
              />
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="voice-pref">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Read-aloud voice speed</span>
              <span className="text-[11px] text-content-muted">Playback speed when reading this teammate’s replies</span>
            </div>
            <div className="tm-field-row__control">
              <select
                aria-label="Voice speed"
                className="tm-select"
                defaultValue={String(loadTeammateVoicePref(profileId).rate)}
                onChange={(e) => saveTeammateVoicePref(profileId, { rate: Number(e.target.value) })}
              >
                <option value="1">1.0x</option>
                <option value="1.25">1.25x</option>
                <option value="1.5">1.5x</option>
                <option value="2">2.0x</option>
              </select>
            </div>
          </div>
          <div className="tm-field-row" data-setting-row="browser-profile">
            <div className="flex flex-col">
              <span className="tm-field-row__label">Isolated browser profile</span>
              <span className="text-[11px] text-content-muted">Separate cookies & logins under Crew browser profiles</span>
            </div>
            <div className="tm-field-row__control">
              <input
                aria-label="Isolated browser profile"
                list={`crew-browser-profiles-${profileId}`}
                className="tm-input w-36"
                placeholder="default"
                defaultValue={(() => {
                  try {
                    return localStorage.getItem(`vibegrid:crew-browser-profile:${profileId}`) ?? "";
                  } catch {
                    return "";
                  }
                })()}
                onBlur={(e) => {
                  const val = e.target.value.trim();
                  if (isTauri()) {
                    void invoke("teammates_browser_profile_assign", {
                      teammateId: profileId,
                      profileName: val,
                      color: form.mascot.color,
                    }).catch(() => {});
                  }
                }}
                onChange={(e) => {
                  try {
                    localStorage.setItem(`vibegrid:crew-browser-profile:${profileId}`, e.target.value);
                  } catch {
                  }
                }}
              />
              <datalist id={`crew-browser-profiles-${profileId}`}>
                {browserProfiles.map((bp) => (
                  <option key={bp.profileId} value={bp.name} />
                ))}
              </datalist>
            </div>
          </div>
          <BrowserTeachBar key={profileId} teammateId={profileId} />
          <BackupModelsSection teammateId={profileId} />
        </div>
        ) : null}

        {sheetTab === "watches" ? (
          <>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span data-setting-row="watches" className="text-[12px] font-medium">Watches ({ownWatches.length})</span>
            <button
              type="button"
              className="tm-btn tm-btn--sm"
              aria-expanded={watchFormOpen}
              onClick={() => {
                setWatchFormOpen((open) => !open);
                setWatchError(null);
              }}
            >
              {watchFormOpen ? "Cancel" : "New watch"}
            </button>
          </div>
          {watchError ? (
            <div className="tm-banner" role="alert">
              {watchError}
            </div>
          ) : null}
          {ownWatches.length === 0 ? (
            <p className="m-0 text-[11.5px] text-content-muted">No watches configured. Watches check PRs, branches or URLs before waking this teammate.</p>
          ) : (
            ownWatches.map((watch) => (
              <div key={watch.watchId} data-setting-row={`watch-${watch.watchId}`} className="tm-card__head rounded-xl bg-content/5 px-3 py-2">
                <div className="min-w-0">
                  <div className="truncate font-medium">{watch.title}</div>
                  {Math.max(Number(watch.watchGateState?.consecutiveErrors??0),Number(watch.watchGateState?.runErrors??0))>=3 && <strong role="alert">Repeated failures · Check watch settings</strong>}
                  <button type="button" className="tm-btn tm-btn--sm" title="POST using your Crew API bearer token"
                    onClick={async()=>{try{
                      const api=await invoke<{enabled:boolean;bindAddr:string}>("crew_local_api_status");
                      if(!api.enabled)throw new Error("Enable the local API in Crew integrations first.");
                      await navigator.clipboard.writeText(`http://${api.bindAddr}/v1/watch/${encodeURIComponent(watch.watchId)}`);
                      setWatchError(null);
                    }catch(err){setWatchError(String(err));}}}>Copy webhook URL</button>
                  <div className="text-[11px] text-content-muted">{watch.schedule.type}{watch.lastOutcome ? ` · ${watch.lastOutcome}` : ""}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={watch.enabled}
                    aria-label={`Enable ${watch.title}`}
                    className="tm-switch"
                    disabled={watchBusy}
                    onClick={() => {
                      setWatchBusy(true);
                      setWatchError(null);
                      void saveTeammateWatch({ ...watch, enabled: !watch.enabled })
                        .then(() => refreshTeammates())
                        .catch((err: unknown) => setWatchError(String(err instanceof Error ? err.message : err)))
                        .finally(() => setWatchBusy(false));
                    }}
                  />
                  <button
                    type="button"
                    className="tm-icon-btn"
                    aria-label={`Delete watch ${watch.title}`}
                    disabled={watchBusy}
                    onClick={() => {
                      setWatchBusy(true);
                      setWatchError(null);
                      void deleteTeammateWatch(watch.watchId)
                        .then(() => refreshTeammates())
                        .catch((err: unknown) => setWatchError(String(err instanceof Error ? err.message : err)))
                        .finally(() => setWatchBusy(false));
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
          {watchFormOpen ? (
            <div className="tm-card flex flex-col gap-2.5 p-3">
              <input
                className="tm-input"
                placeholder="Watch title (e.g. Check main branch CI)"
                aria-label="Watch title"
                value={watchForm.title}
                onChange={(e) => setWatchForm({ ...watchForm, title: e.target.value })}
              />
              <textarea
                className="tm-textarea"
                rows={2}
                placeholder="What to check and report (e.g. Summarize failing checks and propose a fix)"
                aria-label="Watch instructions"
                value={watchForm.prompt}
                onChange={(e) => setWatchForm({ ...watchForm, prompt: e.target.value })}
              />
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[11.5px] text-content-muted">
                  Schedule
                  <select
                    className="tm-input"
                    aria-label="Watch schedule type"
                    value={watchForm.scheduleType}
                    onChange={(e) =>
                      setWatchForm({
                        ...watchForm,
                        scheduleType: e.target.value as WatchFormValues["scheduleType"],
                      })
                    }
                  >
                    <option value="interval">Every N minutes</option>
                    <option value="daily">Daily</option>
                    <option value="weekdays">Weekdays</option>
                    <option value="weekly">Weekly</option>
                    <option value="cron">Cron expression</option>
                    <option value="once">One-time check-back</option>
                  </select>
                </label>
                <label>Model for this watch
                  <input className="tm-input" placeholder="Use teammate model" value={watchForm.modelOverride??""}
                    onChange={e=>setWatchForm({...watchForm,modelOverride:e.target.value})}/>
                </label>
                <label><input type="checkbox" checked={watchForm.quiet!==false} onChange={e=>setWatchForm({...watchForm,quiet:e.target.checked})}/> Stay quiet when nothing changes</label>
                {watchForm.scheduleType === "interval" ? (
                  <label className="flex flex-col gap-1 text-[11.5px] text-content-muted">
                    Minutes
                    <input
                      type="number"
                      min={1}
                      max={10080}
                      className="tm-input"
                      aria-label="Watch interval minutes"
                      value={watchForm.minutes}
                      onChange={(e) => setWatchForm({ ...watchForm, minutes: Number(e.target.value) })}
                    />
                  </label>
                ) : null}
                {watchForm.scheduleType === "daily" ||
                watchForm.scheduleType === "weekdays" ||
                watchForm.scheduleType === "weekly" ? (
                  <label className="flex flex-col gap-1 text-[11.5px] text-content-muted">
                    Time
                    <input
                      type="time"
                      className="tm-input"
                      aria-label="Watch time"
                      value={watchForm.time}
                      onChange={(e) => setWatchForm({ ...watchForm, time: e.target.value })}
                    />
                  </label>
                ) : null}
                {watchForm.scheduleType === "weekly" ? (
                  <label className="flex flex-col gap-1 text-[11.5px] text-content-muted">
                    Weekday
                    <select
                      className="tm-input"
                      aria-label="Watch weekday"
                      value={watchForm.day}
                      onChange={(e) => setWatchForm({ ...watchForm, day: Number(e.target.value) })}
                    >
                      <option value={0}>Sunday</option>
                      <option value={1}>Monday</option>
                      <option value={2}>Tuesday</option>
                      <option value={3}>Wednesday</option>
                      <option value={4}>Thursday</option>
                      <option value={5}>Friday</option>
                      <option value={6}>Saturday</option>
                    </select>
                  </label>
                ) : null}
                {watchForm.scheduleType === "cron" ? (
                  <label className="flex flex-col gap-1 text-[11.5px] text-content-muted col-span-2">
                    Cron (5 fields)
                    <input
                      className="tm-input"
                      placeholder="*/30 9-17 * * 1-5"
                      aria-label="Watch cron expression"
                      value={watchForm.expr}
                      onChange={(e) => setWatchForm({ ...watchForm, expr: e.target.value })}
                    />
                  </label>
                ) : null}
                {watchForm.scheduleType === "once" ? (
                  <label className="flex flex-col gap-1 text-[11.5px] text-content-muted col-span-2">
                    Run at
                    <input
                      type="datetime-local"
                      className="tm-input"
                      aria-label="Watch run-at time"
                      onChange={(e) => {
                        const ms = e.target.value ? new Date(e.target.value).getTime() : null;
                        setWatchForm({ ...watchForm, runAtMs: ms != null && Number.isFinite(ms) ? ms : null });
                      }}
                    />
                  </label>
                ) : null}
              </div>
              <label className="flex flex-col gap-1 text-[11.5px] text-content-muted">
                Wake gate (optional, wakes only on change)
                <select
                  className="tm-input"
                  aria-label="Watch gate type"
                  value={watchForm.gateType}
                  onChange={(e) =>
                    setWatchForm({ ...watchForm, gateType: e.target.value as WatchFormValues["gateType"] })
                  }
                >
                  <option value="none">No gate (always run on schedule)</option>
                  <option value="url">HTTPS URL</option>
                  <option value="branch-head">Git branch head</option>
                  <option value="pr-checks">PR checks</option>
                  <option value="pr-comments">PR review comments</option>
                  <option value="ci-failure">CI failure auto-triage</option>
                  <option value="file-pattern">Local file / glob change</option>
                  <option value="daily-digest">Daily repo digest</option>
                  <option value="check-script">Check script (.vibegrid/watch-scripts)</option>
                </select>
              </label>
              {watchForm.gateType === "check-script" ? (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="tm-input"
                    placeholder="check-ci.sh"
                    aria-label="Watch check script filename"
                    value={watchForm.scriptName}
                    onChange={(e) => setWatchForm({ ...watchForm, scriptName: e.target.value })}
                  />
                  <input
                    className="tm-input"
                    placeholder="Workspace folder"
                    aria-label="Watch script workspace folder"
                    value={watchForm.cwd}
                    onChange={(e) => setWatchForm({ ...watchForm, cwd: e.target.value })}
                  />
                </div>
              ) : null}
              {watchForm.gateType === "url" ? (
                <input
                  className="tm-input"
                  placeholder="https://example.com/status"
                  aria-label="Watch gate URL"
                  value={watchForm.url}
                  onChange={(e) => setWatchForm({ ...watchForm, url: e.target.value })}
                />
              ) : null}
              {watchForm.gateType === "branch-head" ? (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="tm-input"
                    placeholder="Branch (default current)"
                    aria-label="Watch branch name"
                    value={watchForm.branch}
                    onChange={(e) => setWatchForm({ ...watchForm, branch: e.target.value })}
                  />
                  <input
                    className="tm-input"
                    placeholder="Remote (origin)"
                    aria-label="Watch remote name"
                    value={watchForm.remote}
                    onChange={(e) => setWatchForm({ ...watchForm, remote: e.target.value })}
                  />
                  <input
                    className="tm-input col-span-2"
                    placeholder="Checkout folder (defaults to teammate folder)"
                    aria-label="Watch checkout folder"
                    value={watchForm.cwd}
                    onChange={(e) => setWatchForm({ ...watchForm, cwd: e.target.value })}
                  />
                </div>
              ) : null}
              {watchForm.gateType === "pr-checks" ||
              watchForm.gateType === "pr-comments" ||
              watchForm.gateType === "ci-failure" ? (
                <div className="grid grid-cols-3 gap-2">
                  <input
                    type="number"
                    min={1}
                    className="tm-input"
                    placeholder="PR number"
                    aria-label="Watch PR number"
                    value={watchForm.prNumber ?? ""}
                    onChange={(e) =>
                      setWatchForm({ ...watchForm, prNumber: e.target.value ? Number(e.target.value) : null })
                    }
                  />
                  <input
                    className="tm-input col-span-2"
                    placeholder="Checkout folder"
                    aria-label="Watch PR checkout folder"
                    value={watchForm.cwd}
                    onChange={(e) => setWatchForm({ ...watchForm, cwd: e.target.value })}
                  />
                </div>
              ) : null}
              {watchForm.gateType === "file-pattern" ? (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    className="tm-input"
                    placeholder="e.g. prisma/schema.prisma"
                    aria-label="Watch file pattern"
                    value={watchForm.filePattern}
                    onChange={(e) => setWatchForm({ ...watchForm, filePattern: e.target.value })}
                  />
                  <input
                    className="tm-input"
                    placeholder="Checkout folder"
                    aria-label="Watch file checkout folder"
                    value={watchForm.cwd}
                    onChange={(e) => setWatchForm({ ...watchForm, cwd: e.target.value })}
                  />
                </div>
              ) : null}
              {watchForm.gateType === "daily-digest" ? (
                <input
                  className="tm-input"
                  placeholder="Checkout folder (optional)"
                  aria-label="Watch digest checkout folder"
                  value={watchForm.cwd}
                  onChange={(e) => setWatchForm({ ...watchForm, cwd: e.target.value })}
                />
              ) : null}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="tm-btn tm-btn--sm"
                  disabled={watchTesting}
                  onClick={() => {
                    setWatchTesting(true);
                    setWatchTestResult(null);
                    setWatchError(null);
                    try {
                      const preview = buildWatchFromForm(
                        {
                          ...watchForm,
                          title: watchForm.title.trim() || "Test watch",
                          prompt: watchForm.prompt.trim() || "Dry run",
                        },
                        profile,
                      );
                      void invoke<{ summary?: string }>("teammates_test_watch", {
                        gate: preview.watchGate ?? null,
                        cwd: watchForm.cwd.trim() || cwd || null,
                      })
                        .then((res) => setWatchTestResult(res?.summary ?? "Probe succeeded."))
                        .catch((err) => setWatchError(String(err instanceof Error ? err.message : err)))
                        .finally(() => setWatchTesting(false));
                    } catch (err) {
                      setWatchError(String(err instanceof Error ? err.message : err));
                      setWatchTesting(false);
                    }
                  }}
                >
                  {watchTesting ? "Testing…" : "Test watch now"}
                </button>
                {watchTestResult ? (
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tm-good)]">
                    {watchTestResult}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center justify-between gap-2">
                {watchForm.scheduleType === "interval" ? (
                  <label className="flex items-center gap-1.5 text-[11.5px] text-content-muted">
                    <input
                      type="checkbox"
                      checked={watchForm.immediate}
                      onChange={(e) => setWatchForm({ ...watchForm, immediate: e.target.checked })}
                    />
                    Run immediately
                  </label>
                ) : <span />}
                <button
                  type="button"
                  className="tm-btn tm-btn--sm tm-btn--primary"
                  disabled={watchBusy}
                  onClick={() => {
                    setWatchError(null);
                    try {
                      const watch = buildWatchFromForm(watchForm, profile);
                      setWatchBusy(true);
                      void saveTeammateWatch(watch)
                        .then(() => refreshTeammates())
                        .then(() => {
                          setWatchForm(DEFAULT_WATCH_FORM);
                          setWatchFormOpen(false);
                        })
                        .catch((err: unknown) =>
                          setWatchError(String(err instanceof Error ? err.message : err)),
                        )
                        .finally(() => setWatchBusy(false));
                    } catch (err) {
                      setWatchError(String(err instanceof Error ? err.message : err));
                    }
                  }}
                >
                  Save watch
                </button>
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-[12px] font-medium">Approval rules ({profile.rules.length})</span>
          {profile.rules.length === 0 ? (
            <p className="m-0 text-[11.5px] text-content-muted">Exact commands you choose with “Always allow” appear here.</p>
          ) : (
            profile.rules.map((rule) => (
              <div key={rule.command} className="tm-card__head rounded-xl bg-content/5 px-3 py-2">
                <code className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={rule.command}>{rule.command}</code>
                <button
                  type="button"
                  className="tm-btn tm-btn--sm"
                  onClick={() => void removeApprovalRule(profile.id, rule.command).catch(() => {})}
                >
                  Remove
                </button>
              </div>
            ))
          )}
        </div>
          </>
        ) : null}

        {confirmRemove && !isMain ? (
          <div className="tm-banner flex-col items-stretch" role="alertdialog" aria-label="Remove teammate">
            <div>Remove <strong>{profile.name}</strong> from your crew? Active turns and open tasks are stopped and approval rules are removed. Chat history and files on disk are kept.</div>
            <div className="flex justify-end gap-2">
              <button type="button" className="tm-btn tm-btn--sm" onClick={() => setConfirmRemove(false)}>Keep teammate</button>
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--danger"
                onClick={async () => {
                  setBusy(true);
                  try {
                    getTeammateTurnBridge()?.stop(profile.sessionId);
                    if (loadOpenTeammateId() === profile.id) closeTeammateUi();
                    await removeTeammate(profile.id);
                    onClose();
                  } catch (err) {
                    setError(String(err));
                    setBusy(false);
                  }
                }}
              >
                Remove teammate
              </button>
            </div>
          </div>
        ) : null}

        {error ? <div className="tm-banner" role="alert">{error}</div> : null}
      </div>
      <div className="tm tm-dialog__footer">
          <div className="flex items-center gap-2">
            {!isMain ? (
              <button type="button" className="tm-btn tm-btn--ghost tm-btn--danger" onClick={() => setConfirmRemove(true)}>
                Remove
              </button>
            ) : null}
            <button
              type="button"
              className="tm-btn tm-btn--ghost"
              onClick={() => {
                const next = profile.status === "paused" ? "idle" : "paused";
                void setTeammateStatus(profile.id, next).catch(() => {});
                onClose();
              }}
            >
              {profile.status === "paused" ? "Resume teammate" : "Pause teammate"}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="tm-btn" onClick={onClose}>Cancel</button>
            <button
              type="button"
              className="tm-btn tm-btn--primary"
              disabled={busy || !!scopeError || !form.name.trim()}
              onClick={() => void save()}
            >
              {busy ? "Saving…" : "Save changes"}
            </button>
          </div>
      </div>
    </Modal>
  );
}
