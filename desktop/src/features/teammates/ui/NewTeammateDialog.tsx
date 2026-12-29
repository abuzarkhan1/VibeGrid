import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { HarnessId } from "../../sessions/model/session";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { Popover } from "../../../shared/ui/Popover";
import { Segmented } from "../../../shared/ui/Segmented";
import {
  Check,
  ChevronDown,
  Laptop,
  Monitor,
  Plus,
} from "../../../shared/ui/icons";
import {
  useRemoteMachines,
  useRemoteMachineOnline,
  remoteRequest,
} from "../../connections/model/connections";
import type { HostProject } from "../../connections/model/protocol";
import { ModelPicker } from "../../sessions/ui/ModelPicker";
import { Mascot } from "../kit/Mascot";
import type { RecentProject } from "../../projects/model/recents";
import { createCodingTeam, createTeammate } from "../model/teammatesActions";
import {
  INSTRUCTIONS_MAX,
  NAME_MAX,
  ROLE_MAX,
  mascotForIndex,
} from "../model/templates";
import { getTeammatesState } from "../model/teammatesStore";
import { getTeammateTurnBridge } from "../model/teammateTurnBridge";
import { openTeammateUi } from "../model/teammateUiBus";
import {
  openRemoteTeammateChat,
  remoteTeammateErrorMessage,
} from "../model/remoteTeammates";
import type {
  MascotShape,
  TeammateAutonomy,
  TeammateMascot,
  TeammateProfile,
} from "../model/types";
import {
  creationTemplates as TEAMMATE_TEMPLATES,
  parseDraft,
} from "../model/teammateDraft";
import {
  DEFAULT_TEAMMATE_CAPABILITIES,
  saveTeammateCapabilities,
} from "../model/capabilityGuard";
import { loadSkills } from "../../skills/model/skills";
import type { PinnedSkill } from "../model/types";
import { MascotPicker } from "./MascotPicker";

const CODING_TEAM_OPTION = "__coding-team__";

function RemoteOptionRow({
  machineId,
  name,
  selected,
  onSelect,
}: {
  readonly machineId: string;
  readonly name: string;
  readonly selected: boolean;
  readonly onSelect: () => void;
}) {
  const online = useRemoteMachineOnline(machineId);
  return (
    <button
      type="button"
      className="tm-lib-item tm-choice-card"
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="tm-lib-favicon">
        <Monitor className="size-4" />
      </span>
      <span style={{ flex: 1, minWidth: 0 }}>{name}</span>
      <span className={`tm-dot ${online === false ? "" : "tm-dot--done"}`} />
    </button>
  );
}

export function NewTeammateDialog({
  recents,
  initialPresetName,
  defaultHarness,
  defaultModel,
  onClose,
  onCreated,
}: {
  readonly recents: readonly RecentProject[];
  readonly initialPresetName?: string | undefined;
  readonly defaultHarness?: HarnessId | undefined;
  readonly defaultModel?: string | undefined;
  readonly onClose: () => void;
  readonly onCreated?:
    ((profiles: readonly TeammateProfile[]) => void) | undefined;
}) {
  const { machines } = useRemoteMachines(true);
  const initialPreset = TEAMMATE_TEMPLATES.find(
    (t) => t.name === initialPresetName,
  );
  const [computerId, setComputerId] = useState<string>("local");
  const [wizardStep, setWizardStep] = useState<number>(0);
  const [mascot, setMascot] = useState<TeammateMascot>(
    () => initialPreset?.mascot ?? { shape: "circle", color: "#1a80fa" },
  );
  const [name, setName] = useState(initialPreset?.name ?? "");
  const [role, setRole] = useState(initialPreset?.role ?? "");
  const [instructions, setInstructions] = useState(
    initialPreset?.instructions ?? "",
  );
  const [presetChoice, setPresetChoice] = useState<string>(
    initialPreset?.name ?? "",
  );
  const [presetOpen, setPresetOpen] = useState(false);
  const [presetAnchor, setPresetAnchor] = useState<HTMLElement | null>(null);
  const [projectsOpen, setProjectsOpen] = useState(false);
  const [projectsAnchor, setProjectsAnchor] = useState<HTMLElement | null>(
    null,
  );
  const [selectedProjects, setSelectedProjects] = useState<string[]>([]);
  const [remoteProjects, setRemoteProjects] = useState<HostProject[]>([]);
  const [remoteProjectsError, setRemoteProjectsError] = useState<string | null>(
    null,
  );
  const [chatHarness, setChatHarness] = useState<HarnessId>(
    defaultHarness ?? "codex",
  );
  const [chatModel, setChatModel] = useState<string>(defaultModel ?? "");
  const [modelSettings, setModelSettings] = useState<Record<string, string>>(
    {},
  );
  const [autonomy, setAutonomy] = useState<TeammateAutonomy>("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [recommended, setRecommended] = useState<PinnedSkill[]>([]);
  const [description, setDescription] = useState("");
  const [sample, setSample] = useState("");
  const [answer, setAnswer] = useState("");
  const [caps, setCaps] = useState(DEFAULT_TEAMMATE_CAPABILITIES);
  const [createdId, setCreatedId] = useState("");
  const hasRemote = machines.length > 0;
  const isRemote = computerId !== "local";
  const showComputerStep = hasRemote && wizardStep === 0;
  const isTeam = presetChoice === CODING_TEAM_OPTION;
  const scopeProjects: "all" | string[] =
    selectedProjects.length > 0 ? selectedProjects : "all";
  const scopeLabel =
    selectedProjects.length === 0
      ? "All projects"
      : selectedProjects.length === 1
        ? projectShortName(selectedProjects[0]!)
        : `${selectedProjects.length} projects`;

  useEffect(() => {
    if (!initialPresetName) return;
    const next = TEAMMATE_TEMPLATES.find((t) => t.name === initialPresetName);
    if (!next) return;
    setName(next.name);
    setRole(next.role);
    setInstructions(next.instructions);
    setMascot({ ...next.mascot });
    setPresetChoice(next.name);
  }, [initialPresetName]);

  useEffect(() => {
    if (!isRemote) {
      setRemoteProjects([]);
      setRemoteProjectsError(null);
      return;
    }
    let cancelled = false;
    setSelectedProjects([]);
    remoteRequest<HostProject[]>(computerId, "projects.list", {})
      .then((list) => {
        if (cancelled) return;
        setRemoteProjects(Array.isArray(list) ? list : []);
        setRemoteProjectsError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setRemoteProjects([]);
        setRemoteProjectsError(remoteTeammateErrorMessage(err));
      });
    return () => {
      cancelled = true;
    };
  }, [computerId, isRemote]);

  const scopeProjectPaths = isRemote
    ? remoteProjects.map((p) => p.cwd)
    : recents.map((p) => p.path);

  const applyPreset = (value: string) => {
    setRecommended([]);
    setPresetChoice(value);
    setPresetOpen(false);
    if (value === CODING_TEAM_OPTION) {
      setName("");
      setRole("");
      setInstructions("");
      return;
    }
    const template = TEAMMATE_TEMPLATES.find((t) => t.name === value);
    if (!template) return;
    setName(template.name);
    setRole(template.role);
    setInstructions(template.instructions);
    setMascot({ ...template.mascot });
  };

  const previewMascot: { shape: MascotShape; color: string } = useMemo(() => {
    if (isTeam) return { shape: "clover", color: "#2fb36b" };
    return mascot;
  }, [isTeam, mascot]);

  const canSubmit = isTeam || name.trim().length > 0;

  const suggest = async (test: boolean) => {
    setBusy(true);
    setError(null);
    setAnswer("");
    try {
      const { runHarnessTextPrompt } =
        await import("../../../integrations/harness");
      const cwd = selectedProjects[0] || recents[0]?.path || "~";
      const skills = test
        ? []
        : (await loadSkills({ harness: chatHarness, cwd }).catch(() => []))
            .flatMap((s) =>
              s.kind === "file" ? [{ name: s.name, path: s.path }] : [],
            )
            .slice(0, 80);
      const prompt = test
        ? "Simulate this teammate in text only. Do not perform actions. Role: " +
          role +
          "\nInstructions: " +
          instructions +
          "\nSample message: " +
          sample
        : "Design a teammate. Return only JSON with string fields name, role, instructions and template, plus a skills array of relevant names chosen from " +
          JSON.stringify(skills.map((s) => s.name)) +
          ". Choose template from " +
          TEAMMATE_TEMPLATES.map((t) => t.name).join(", ") +
          ". User goal: " +
          description;
      const result = await runHarnessTextPrompt({
        harness: chatHarness,
        cwd: selectedProjects[0] || recents[0]?.path || "~",
        ...(chatModel ? { model: chatModel } : {}),
        modelSettings,
        ephemeral: true,
        prompt,
        timeoutMs: 60000,
      });
      if (test) setAnswer(result);
      else {
        const draft = parseDraft(result, skills);
        setRecommended(draft.skills);
        setName(draft.name);
        setRole(draft.role);
        setInstructions(draft.instructions);
        setPresetChoice("");
        if (draft.template) setMascot(draft.template.mascot);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const submit = async () => {
    if (!canSubmit || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (createdId) {
        await saveTeammateCapabilities(createdId, caps);
        openTeammateUi(createdId);
        onClose();
        return;
      }
      const baseSelection = {
        chatHarness,
        chatModel: chatModel || undefined,
        chatModelSettings: Object.keys(modelSettings).length
          ? modelSettings
          : undefined,
      };
      let created: TeammateProfile[] = [];
      if (isRemote) {
        const input = {
          requestId: crypto.randomUUID(),
          name: name.trim() || "Teammate",
          role: role.trim(),
          mascot: previewMascot,
          scope: { projects: scopeProjects, paths: [] },
          instructions: instructions.trim(),
          autonomy,
          pinned: true,
          ...baseSelection,
        };
        const remoteProfile = await remoteRequest<TeammateProfile>(
          computerId,
          "teammates.create",
          { input },
        );
        if (remoteProfile) {
          try {
            await openRemoteTeammateChat(computerId, remoteProfile);
          } catch (openErr) {
            console.debug("[teammates] open remote chat after create", openErr);
          }
          onClose();
          return;
        }
      } else if (isTeam) {
        const profiles = await createCodingTeam({
          projectPaths: selectedProjects,
          autonomy,
          chatHarness,
          chatModel: chatModel || undefined,
          pinned: true,
        });
        const bridge = getTeammateTurnBridge();
        for (const p of profiles) {
          try {
            if (bridge) await bridge.ensureSession(p);
          } catch {}
        }
        created = profiles;
      } else {
        const usedCount = getTeammatesState().profiles.filter(
          (p) => p.kind === "specialist",
        ).length;
        const nextMascot =
          mascot.shape === "vibegrid" ? mascotForIndex(usedCount) : mascot;
        const profile = await createTeammate({
          requestId: crypto.randomUUID(),
          name: name.trim(),
          role: role.trim(),
          mascot: nextMascot,
          pinnedSkills: recommended,
          scope: { projects: scopeProjects, paths: [] },
          instructions: instructions.trim(),
          autonomy,
          pinned: true,
          ...baseSelection,
        });
        if (caps !== DEFAULT_TEAMMATE_CAPABILITIES) {
          setCreatedId(profile.id);
          try {
            await saveTeammateCapabilities(profile.id, caps);
          } catch (e) {
            throw new Error(
              "Teammate created with default permissions. Retry saving permissions before use. " +
                String(e),
            );
          }
        }
        const bridge = getTeammateTurnBridge();
        if (bridge) {
          try {
            await bridge.ensureSession(profile);
          } catch {}
        }
        created = [profile];
      }
      if (created.length) {
        if (onCreated) onCreated(created);
        else openTeammateUi(created[0]!.id);
      }
      onClose();
    } catch (err) {
      setError(
        isRemote
          ? remoteTeammateErrorMessage(err)
          : String(err instanceof Error ? err.message : err),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      title={isRemote ? "New teammate on remote computer" : "New teammate"}
      description={
        isTeam
          ? "Creates Frontend, Backend and QA together, pinned to your rail."
          : "Give your teammate a role and a scope. You can refine anything later."
      }
      size="md"
      className="tm tm-dialog"
      fitViewport
    >
      <div className="tm tm-dialog__scroll">
        {hasRemote ? (
          <div
            className="tm-progress"
            aria-label={`Step ${showComputerStep ? 1 : 2} of 2`}
          >
            <div
              className="tm-progress__bar"
              style={{ width: showComputerStep ? "50%" : "100%" }}
            />
          </div>
        ) : null}

        {showComputerStep ? (
          <div className="flex flex-col gap-3.5">
            <div>
              <h3 className="m-0 text-[14px] font-semibold text-content">
                Where should it live?
              </h3>
              <p className="m-0 mt-1 text-[12px] text-content-muted">
                Choose this computer or a connected remote machine.
              </p>
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                className="tm-lib-item tm-choice-card"
                aria-pressed={computerId === "local"}
                onClick={() => setComputerId("local")}
              >
                <span className="tm-lib-favicon">
                  <Laptop className="size-4" />
                </span>
                <span style={{ flex: 1 }}>This computer</span>
                <span className="tm-dot tm-dot--done" />
              </button>
              {machines.map((machine) => (
                <RemoteOptionRow
                  key={machine.id}
                  machineId={machine.id}
                  name={machine.name}
                  selected={computerId === machine.id}
                  onSelect={() => setComputerId(machine.id)}
                />
              ))}
            </div>
          </div>
        ) : (
          <>
            {!isTeam && !isRemote && (
              <details className="text-[13px]">
                <summary>Describe a teammate or try a sample</summary>
                <textarea
                  className="tm-textarea"
                  aria-label="Describe a teammate"
                  placeholder="A React specialist who reviews accessibility…"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
                <button
                  type="button"
                  disabled={busy || !description.trim()}
                  className="tm-btn tm-btn--sm"
                  onClick={() => void suggest(false)}
                >
                  Draft with {chatHarness}
                </button>
                <textarea
                  className="tm-textarea"
                  aria-label="Sample message"
                  placeholder="Test this role with a sample message"
                  value={sample}
                  onChange={(e) => setSample(e.target.value)}
                />
                <button
                  type="button"
                  className="tm-btn tm-btn--sm"
                  disabled={busy || !sample.trim() || !role.trim()}
                  onClick={() => void suggest(true)}
                >
                  Try teammate
                </button>
                <p aria-live="polite" className="whitespace-pre-wrap">
                  {answer}
                </p>
              </details>
            )}
            <div className="tm-identity">
              <div className="tm-identity__fields">
                <div className="tm-form-field">
                  <label htmlFor="tm-new-name" className="tm-field-label">
                    Name
                  </label>
                  <input
                    id="tm-new-name"
                    className="tm-text-input tm-text-input--name"
                    placeholder="e.g. Atlas, Frontend, or Reviewer"
                    aria-label="Teammate name"
                    value={name}
                    maxLength={NAME_MAX}
                    autoFocus
                    onChange={(e) => {
                      setName(e.target.value);
                      setPresetChoice("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && canSubmit && !busy) {
                        e.preventDefault();
                        void submit();
                      }
                    }}
                  />
                </div>
                <div className="tm-form-field">
                  <label htmlFor="tm-new-role" className="tm-field-label">
                    Role
                  </label>
                  <input
                    id="tm-new-role"
                    className="tm-text-input"
                    placeholder={
                      isTeam
                        ? "Coding team: Frontend, Backend, QA"
                        : "e.g. Frontend engineer or API reviewer"
                    }
                    aria-label="Teammate role"
                    value={isTeam ? "Coding team: Frontend, Backend, QA" : role}
                    maxLength={ROLE_MAX}
                    disabled={isTeam}
                    onChange={(e) => setRole(e.target.value)}
                  />
                </div>
              </div>
              <div className="tm-identity__side">
                <div
                  className="tm-mascot-preview"
                  style={
                    {
                      "--tm-preview-glow": previewMascot.color,
                    } as CSSProperties
                  }
                >
                  <Mascot
                    shape={previewMascot.shape}
                    color={previewMascot.color}
                    size={58}
                    mood="idle"
                    seed={name || previewMascot.shape}
                    main={false}
                  />
                </div>
                <div className="relative w-full">
                  <button
                    type="button"
                    className="tm-select-btn tm-select-btn--center w-full"
                    aria-expanded={presetOpen}
                    onClick={(e) => {
                      setPresetAnchor(e.currentTarget);
                      setPresetOpen((v) => !v);
                    }}
                  >
                    <span>Use a preset</span>
                    <ChevronDown
                      className="tm-select-btn__chevron size-3.5 shrink-0 text-content-muted"
                      aria-hidden="true"
                    />
                  </button>
                  {presetOpen ? (
                    <Popover
                      anchor={presetAnchor}
                      onDismiss={() => setPresetOpen(false)}
                      width={280}
                    >
                      <div className="tm">
                        <div
                          className="tm-menu max-h-[48vh] overflow-y-auto"
                          role="menu"
                          aria-label="Teammate presets"
                        >
                          <button
                            type="button"
                            className="tm-menu__item"
                            onClick={() => applyPreset("")}
                          >
                            <Plus className="size-3.5" /> Blank teammate
                          </button>
                          <div className="tm-menu__sep" />
                          {TEAMMATE_TEMPLATES.map((t) => (
                            <button
                              key={t.name}
                              type="button"
                              className="tm-menu__item tm-menu__item--preset"
                              onClick={() => applyPreset(t.name)}
                            >
                              <Mascot
                                shape={t.mascot.shape}
                                color={t.mascot.color}
                                size={24}
                                still
                              />
                              <span className="flex min-w-0 flex-1 flex-col text-left">
                                <span className="text-[12px] font-medium leading-snug">
                                  {t.name}
                                </span>
                                <span className="truncate text-[11px] leading-snug text-content-muted">
                                  {t.role}
                                </span>
                              </span>
                              {presetChoice === t.name ? (
                                <Check
                                  className="size-3.5 shrink-0 text-accent"
                                  aria-hidden="true"
                                />
                              ) : null}
                            </button>
                          ))}
                          <div className="tm-menu__sep" />
                          <button
                            type="button"
                            className="tm-menu__item font-semibold"
                            onClick={() => applyPreset(CODING_TEAM_OPTION)}
                          >
                            Coding team (3 teammates)
                          </button>
                        </div>
                      </div>
                    </Popover>
                  ) : null}
                </div>
              </div>
            </div>

            {isTeam ? null : (
              <MascotPicker
                value={mascot}
                onChange={(next) => {
                  setMascot(next);
                }}
              />
            )}

            <div className="tm-form-field">
              <div className="tm-form-field__head">
                <label className="tm-field-label" htmlFor="tm-new-instructions">
                  Instructions
                </label>
                <span className="tm-field-hint">
                  {instructions.length > 0
                    ? `${instructions.length.toLocaleString()} / ${INSTRUCTIONS_MAX.toLocaleString()}`
                    : "Optional"}
                </span>
              </div>
              <textarea
                id="tm-new-instructions"
                className="tm-textarea"
                rows={3}
                placeholder={
                  isTeam
                    ? "Optional — templates already include focused role instructions."
                    : "What should this teammate own? How should it report back?"
                }
                value={instructions}
                maxLength={INSTRUCTIONS_MAX}
                disabled={isTeam}
                onChange={(e) => setInstructions(e.target.value)}
              />
            </div>

            {!isRemote && recommended.length > 0 && (
              <div className="crew-tools">
                Suggested skills{" "}
                {recommended.map((skill) => (
                  <button
                    key={skill.path}
                    className="tm-btn tm-btn--sm"
                    title="Remove suggestion"
                    onClick={() =>
                      setRecommended((prev) =>
                        prev.filter((s) => s.path !== skill.path),
                      )
                    }
                  >
                    {skill.name} ×
                  </button>
                ))}
              </div>
            )}
            {!isTeam && !isRemote && (
              <details className="text-[13px]">
                <summary>Tool permissions</summary>
                {(
                  [
                    ["canWriteFiles", "Edit files"],
                    ["canRunShell", "Run commands"],
                    ["canUseBrowser", "Use browser"],
                    ["canGitPush", "Push changes"],
                  ] as const
                ).map(([key, label]) => (
                  <label className="flex gap-2 py-1" key={key}>
                    <input
                      type="checkbox"
                      checked={caps[key]}
                      onChange={(e) =>
                        setCaps({ ...caps, [key]: e.target.checked })
                      }
                    />
                    {label}
                  </label>
                ))}
              </details>
            )}
            <div className="tm-field-rows">
              <div className="tm-field-row">
                <span className="tm-field-row__label">Projects</span>
                <div className="tm-field-row__control">
                  <button
                    type="button"
                    className="tm-select-btn"
                    aria-expanded={projectsOpen}
                    onClick={(e) => {
                      setProjectsAnchor(e.currentTarget);
                      setProjectsOpen((v) => !v);
                    }}
                  >
                    <span className="truncate">{scopeLabel}</span>
                    <ChevronDown
                      className="tm-select-btn__chevron size-3.5 shrink-0 text-content-muted"
                      aria-hidden="true"
                    />
                  </button>
                  {projectsOpen ? (
                    <Popover
                      anchor={projectsAnchor}
                      onDismiss={() => setProjectsOpen(false)}
                      width={280}
                    >
                      <div className="tm">
                        <div className="tm-menu">
                          <label className="tm-menu__item cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedProjects.length === 0}
                              onChange={() => setSelectedProjects([])}
                            />
                            All projects
                          </label>
                          <div className="tm-menu__sep" />
                          <div className="max-h-52 overflow-y-auto">
                            {scopeProjectPaths.length === 0 && isRemote ? (
                              <p className="px-3 py-2 text-[11.5px] text-content-muted">
                                {remoteProjectsError ??
                                  "No registered projects on this remote computer; All projects will be used."}
                              </p>
                            ) : null}
                            {scopeProjectPaths.map((path) => {
                              const checked = selectedProjects.includes(path);
                              return (
                                <label
                                  key={path}
                                  className="tm-menu__item cursor-pointer"
                                  title={path}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      setSelectedProjects((prev) =>
                                        prev.includes(path)
                                          ? prev.filter((p) => p !== path)
                                          : [...prev, path],
                                      )
                                    }
                                  />
                                  <span className="truncate">
                                    {projectShortName(path)}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </Popover>
                  ) : null}
                </div>
              </div>
              <div className="tm-field-row">
                <span className="tm-field-row__label">Engine</span>
                <div className="tm-field-row__control">
                  <div className="tm-model-select">
                    <ModelPicker
                      harness={chatHarness}
                      model={chatModel}
                      values={modelSettings}
                      side="bottom"
                      variant="pill"
                      onChange={(h, m) => {
                        setRecommended([]);
                        setChatHarness(h);
                        setChatModel(m);
                      }}
                      onSettingsChange={setModelSettings}
                    />
                  </div>
                </div>
              </div>
              <div className="tm-field-row">
                <span className="tm-field-row__label">Autonomy</span>
                <div className="tm-field-row__control">
                  <Segmented
                    label="Autonomy"
                    value={autonomy}
                    options={[
                      { value: "auto", label: "Auto-start" },
                      { value: "ask", label: "Ask first" },
                    ]}
                    onChange={(v) => setAutonomy(v as TeammateAutonomy)}
                    className="tm-segmented w-52"
                  />
                </div>
              </div>
            </div>

            {error ? (
              <div className="tm-banner" role="alert">
                {error}
              </div>
            ) : null}
          </>
        )}
      </div>
      <div className="tm tm-dialog__footer">
        {hasRemote && wizardStep === 1 ? (
          <button
            type="button"
            className="tm-btn tm-btn--ghost"
            onClick={() => setWizardStep(0)}
          >
            Back
          </button>
        ) : (
          <span />
        )}
        <div className="flex items-center gap-2.5">
          <button type="button" className="tm-btn" onClick={onClose}>
            Cancel
          </button>
          {showComputerStep ? (
            <button
              type="button"
              className="tm-btn tm-btn--primary"
              onClick={() => setWizardStep(1)}
            >
              Continue
            </button>
          ) : (
            <button
              type="button"
              className="tm-btn tm-btn--primary"
              disabled={!canSubmit || busy}
              onClick={() => void submit()}
            >
              {busy
                ? "Working…"
                : createdId
                  ? "Retry permissions"
                  : isTeam
                    ? "Create coding team"
                    : "Create teammate"}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function projectShortName(path: string): string {
  return path.split("/").filter(Boolean).pop() ?? path;
}
