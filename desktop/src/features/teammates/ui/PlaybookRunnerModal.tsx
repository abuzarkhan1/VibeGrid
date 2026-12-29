import {startGraphRun} from "../model/playbookGraphRun";
import {loadSavedPlaybookGraph} from "../model/playbookGraph";
import { useMemo, useState } from "react";
import "../styles/teammates.css";
import { Modal } from "../../../shared/ui/Modal";
import { Play, Plus, Sparkles, Trash2 } from "../../../shared/ui/icons";
import { loadRecents } from "../../projects/model/recents";
import { Mascot } from "../kit/Mascot";
import { createTeammateTask } from "../model/teammatesActions";
import { useTeammatesState } from "../model/teammatesStore";
import {
  BUILTIN_PLAYBOOKS,
  createPlaybookRun,
  deleteCustomPlaybook,
  loadCustomPlaybooks,
  renderPlaybookPrompt,
  resolveTeammateForStep,
  saveCustomPlaybook,
  type PlaybookDefinition,
  type PlaybookRun,
} from "../model/playbooks";
import { registerPlaybookRun } from "../model/playbookRuntime";
import { PlaybookCanvasModal } from "./PlaybookCanvasModal";

export function PlaybookRunnerModal({
  initialId,
  defaultCwd,
  onLaunched,
  onClose,
}: {
  readonly initialId?: string | null | undefined;
  readonly defaultCwd?: string;
  readonly onLaunched?: (run: PlaybookRun) => void;
  readonly onClose: () => void;
}) {
  const state = useTeammatesState();
  const recents = useMemo(() => loadRecents(), []);
  const [customPlaybooks, setCustomPlaybooks] = useState<PlaybookDefinition[]>(() =>
    loadCustomPlaybooks(),
  );
  const allPlaybooks = useMemo(
    () => [...BUILTIN_PLAYBOOKS, ...customPlaybooks],
    [customPlaybooks],
  );
  const [selectedId, setSelectedId] = useState<string>(initialId || allPlaybooks[0]!.id);
  const [goal, setGoal] = useState("");
  const [projectCwd, setProjectCwd] = useState(
    defaultCwd || recents[0]?.path || "",
  );
  const [creating, setCreating] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [customName, setCustomName] = useState("");
  const [draftStages, setDraftStages] = useState<
    Array<{
      id: string;
      label: string;
      mode: "sequential" | "parallel";
      steps: Array<{ id: string; label: string; roleOrTeammate: string; promptTemplate: string }>;
    }>
  >(() => [
    {
      id: "st-1",
      label: "Stage 1",
      mode: "sequential",
      steps: [
        {
          id: "step-1",
          label: "Investigate & plan",
          roleOrTeammate: "Lead",
          promptTemplate: "Investigate and plan: {{goal}}",
        },
      ],
    },
  ]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = allPlaybooks.find((p) => p.id === selectedId) ?? allPlaybooks[0]!;

  const launch = async () => {
    if (!goal.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const run = createPlaybookRun({
        playbook: selected,
        goal,
        projectCwd,
      });
      const graph=loadSavedPlaybookGraph(selected.id);
      if(graph){
        const tracked=startGraphRun(run,graph);
        registerPlaybookRun(tracked);
        window.dispatchEvent(new CustomEvent("vibegrid:teammates-sweep-now"));
        onLaunched?.(tracked);
        onClose();
        return;
      }
      const firstStage = selected.stages[0];
      if (!firstStage) throw new Error("Playbook has no stages.");
      const stage1TaskIds: string[] = [];
      for (const step of firstStage.steps) {
        const mate = resolveTeammateForStep(step.roleOrTeammate, state.profiles);
        if (!mate) continue;
        const created = await createTeammateTask({
          requestId: `pb-${run.runId}-s0-${step.id}`,
          teammateId: mate.id,
          title: `[${selected.name}] ${step.label}`,
          brief: renderPlaybookPrompt(step.promptTemplate, goal),
          targetProjectCwd: projectCwd,
        });
        stage1TaskIds.push(created.taskId);
      }
      const trackedRun: PlaybookRun = {
        ...run,
        stages: run.stages.map((s, idx) =>
          idx === 0 ? { ...s, taskIds: stage1TaskIds } : s,
        ),
      };
      registerPlaybookRun(trackedRun);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("vibegrid:teammates-sweep-now"));
      }
      onLaunched?.(trackedRun);
      onClose();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy(false);
    }
  };

  const addCustom = () => {
    const cleanStages = draftStages
      .map((stage, idx) => ({
        id: stage.id || `stage-${idx + 1}`,
        label: stage.label.trim() || `Stage ${idx + 1}`,
        mode: stage.mode,
        steps: stage.steps
          .filter((s) => s.promptTemplate.trim().length > 0)
          .map((s, sIdx) => ({
            id: s.id || `step-${idx + 1}-${sIdx + 1}`,
            label: s.label.trim() || `Step ${sIdx + 1}`,
            roleOrTeammate: s.roleOrTeammate.trim() || "Lead",
            promptTemplate: s.promptTemplate.trim(),
          })),
      }))
      .filter((s) => s.steps.length > 0);
    if (!customName.trim() || cleanStages.length === 0) return;
    const pb: PlaybookDefinition = {
      id: `custom-${Date.now().toString(36)}`,
      name: customName.trim(),
      description: `${cleanStages.length}-stage custom workflow`,
      builtIn: false,
      stages: cleanStages,
    };
    const next = saveCustomPlaybook(pb);
    setCustomPlaybooks(next);
    setSelectedId(pb.id);
    setCreating(false);
    setCustomName("");
  };

  return (
    <Modal
      onClose={onClose}
      title="Crew Playbooks"
      description="Launch repeatable multi-agent workflows across your teammates."
      size="md"
      className="tm tm-dialog"
      fitViewport
    >
      <div className="tm tm-dialog__scroll">
        <div className="flex items-center justify-between gap-2">
          <span className="tm-field-label">Choose a recipe</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={() => setCanvasOpen(true)}
            >
              Visual Canvas
            </button>
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--ghost"
              onClick={() => setCreating((v) => !v)}
            >
              <Plus className="size-3.5" />
              {creating ? "Back to recipes" : "New custom"}
            </button>
          </div>
        </div>

        {creating ? (
          <div className="flex flex-col gap-3 rounded-xl border border-[var(--tm-border)] bg-content/[0.03] p-3.5">
            <div className="tm-form-field">
              <label htmlFor="pb-name" className="tm-field-label">Recipe name</label>
              <input
                id="pb-name"
                className="tm-text-input"
                placeholder="e.g. Pre-release hardening"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
              />
            </div>

            {draftStages.map((stage, sIdx) => (
              <div
                key={stage.id}
                className="flex flex-col gap-2 rounded-xl border border-[var(--tm-border)] bg-content/[0.025] p-3"
              >
                <div className="flex items-center gap-2">
                  <input
                    className="tm-input flex-1"
                    aria-label={`Stage ${sIdx + 1} label`}
                    value={stage.label}
                    onChange={(e) =>
                      setDraftStages((prev) =>
                        prev.map((st, idx) =>
                          idx === sIdx ? { ...st, label: e.target.value } : st,
                        ),
                      )
                    }
                  />
                  <select
                    className="tm-select"
                    aria-label={`Stage ${sIdx + 1} mode`}
                    value={stage.mode}
                    onChange={(e) =>
                      setDraftStages((prev) =>
                        prev.map((st, idx) =>
                          idx === sIdx
                            ? { ...st, mode: e.target.value as "sequential" | "parallel" }
                            : st,
                        ),
                      )
                    }
                  >
                    <option value="sequential">Sequential</option>
                    <option value="parallel">Parallel</option>
                  </select>
                  {draftStages.length > 1 ? (
                    <button
                      type="button"
                      className="tm-icon-btn"
                      aria-label={`Remove stage ${sIdx + 1}`}
                      onClick={() =>
                        setDraftStages((prev) => prev.filter((_, idx) => idx !== sIdx))
                      }
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  ) : null}
                </div>

                {stage.steps.map((step, stepIdx) => (
                  <div key={step.id} className="flex flex-col gap-1.5 rounded-lg bg-content/[0.03] p-2">
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        className="tm-input"
                        placeholder="Step label"
                        aria-label={`Stage ${sIdx + 1} step ${stepIdx + 1} label`}
                        value={step.label}
                        onChange={(e) =>
                          setDraftStages((prev) =>
                            prev.map((st, i) =>
                              i === sIdx
                                ? {
                                    ...st,
                                    steps: st.steps.map((sp, j) =>
                                      j === stepIdx ? { ...sp, label: e.target.value } : sp,
                                    ),
                                  }
                                : st,
                            ),
                          )
                        }
                      />
                      <input
                        className="tm-input"
                        placeholder="Role or teammate (e.g. QA)"
                        aria-label={`Stage ${sIdx + 1} step ${stepIdx + 1} owner`}
                        value={step.roleOrTeammate}
                        onChange={(e) =>
                          setDraftStages((prev) =>
                            prev.map((st, i) =>
                              i === sIdx
                                ? {
                                    ...st,
                                    steps: st.steps.map((sp, j) =>
                                      j === stepIdx
                                        ? { ...sp, roleOrTeammate: e.target.value }
                                        : sp,
                                    ),
                                  }
                                : st,
                            ),
                          )
                        }
                      />
                    </div>
                    <textarea
                      className="tm-textarea min-h-[58px]"
                      rows={2}
                      placeholder="Prompt template (use {{goal}})"
                      aria-label={`Stage ${sIdx + 1} step ${stepIdx + 1} prompt`}
                      value={step.promptTemplate}
                      onChange={(e) =>
                        setDraftStages((prev) =>
                          prev.map((st, i) =>
                            i === sIdx
                              ? {
                                  ...st,
                                  steps: st.steps.map((sp, j) =>
                                    j === stepIdx
                                      ? { ...sp, promptTemplate: e.target.value }
                                      : sp,
                                  ),
                                }
                              : st,
                          ),
                        )
                      }
                    />
                  </div>
                ))}

                <div className="flex justify-start">
                  <button
                    type="button"
                    className="tm-btn tm-btn--sm tm-btn--ghost"
                    onClick={() =>
                      setDraftStages((prev) =>
                        prev.map((st, idx) =>
                          idx === sIdx
                            ? {
                                ...st,
                                steps: [
                                  ...st.steps,
                                  {
                                    id: `step-${Date.now().toString(36)}-${st.steps.length}`,
                                    label: `Step ${st.steps.length + 1}`,
                                    roleOrTeammate: "QA",
                                    promptTemplate: "Verify: {{goal}}",
                                  },
                                ],
                              }
                            : st,
                        ),
                      )
                    }
                  >
                    <Plus className="size-3" />
                    Add step
                  </button>
                </div>
              </div>
            ))}

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                className="tm-btn tm-btn--sm"
                onClick={() =>
                  setDraftStages((prev) => [
                    ...prev,
                    {
                      id: `st-${Date.now().toString(36)}-${prev.length}`,
                      label: `Stage ${prev.length + 1}`,
                      mode: "sequential",
                      steps: [
                        {
                          id: `step-${Date.now().toString(36)}`,
                          label: "Verify changes",
                          roleOrTeammate: "QA",
                          promptTemplate: "Verify and test: {{goal}}",
                        },
                      ],
                    },
                  ])
                }
              >
                <Plus className="size-3" />
                Add stage
              </button>
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--primary"
                disabled={!customName.trim() || draftStages.length === 0}
                onClick={addCustom}
              >
                Save recipe
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {allPlaybooks.map((pb) => (
              <div
                key={pb.id}
                role="button"
                tabIndex={0}
                className="tm-choice-card flex cursor-pointer flex-col gap-1.5 text-left"
                aria-pressed={pb.id === selected.id}
                onClick={() => setSelectedId(pb.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedId(pb.id);
                  }
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-content">
                    <Sparkles className="size-3.5 text-[var(--tm-accent-text)]" />
                    {pb.name}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="tm-chip">{pb.stages.length} stage{pb.stages.length === 1 ? "" : "s"}</span>
                    {!pb.builtIn ? (
                      <button
                        type="button"
                        className="tm-icon-btn size-6"
                        aria-label={`Delete playbook ${pb.name}`}
                        title="Delete custom playbook"
                        onClick={(e) => {
                          e.stopPropagation();
                          const next = deleteCustomPlaybook(pb.id);
                          setCustomPlaybooks(next);
                          if (selectedId === pb.id) setSelectedId(BUILTIN_PLAYBOOKS[0]!.id);
                        }}
                      >
                        <Trash2 className="size-3" />
                      </button>
                    ) : null}
                  </div>
                </div>
                <span className="text-[11.5px] text-content-muted">{pb.description}</span>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {pb.stages.map((stage, idx) => (
                    <span key={stage.id} className="tm-chip">
                      {idx + 1}. {stage.label} ({stage.mode})
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="tm-form-field">
          <label htmlFor="pb-goal" className="tm-field-label">
            Goal or PR / issue brief
          </label>
          <textarea
            id="pb-goal"
            className="tm-textarea"
            rows={3}
            placeholder="Describe what you want the crew to plan, build, or review…"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
        </div>

        {recents.length > 0 ? (
          <div className="tm-field-rows">
            <div className="tm-field-row">
              <span className="tm-field-row__label">Project</span>
              <div className="tm-field-row__control">
                <select
                  aria-label="Playbook project"
                  className="tm-select"
                  value={projectCwd}
                  onChange={(e) => setProjectCwd(e.target.value)}
                >
                  {recents.map((r) => (
                    <option key={r.path} value={r.path}>
                      {r.path.split("/").filter(Boolean).pop() ?? r.path}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-content-muted">
          <span>Stage 1 owners:</span>
          {selected.stages[0]?.steps.map((step) => {
            const mate = resolveTeammateForStep(step.roleOrTeammate, state.profiles);
            return (
              <span key={step.id} className="tm-chip">
                {mate ? (
                  <Mascot
                    shape={mate.mascot.shape}
                    color={mate.mascot.color}
                    size={14}
                    still
                    main={mate.kind === "main"}
                  />
                ) : null}
                {mate?.name ?? step.roleOrTeammate}
              </span>
            );
          })}
        </div>

        {error ? (
          <div className="tm-banner" role="alert">
            {error}
          </div>
        ) : null}
      </div>
      <div className="tm tm-dialog__footer">
        <span />
        <div className="flex items-center gap-2">
          <button type="button" className="tm-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="tm-btn tm-btn--primary"
            disabled={!goal.trim() || busy}
            onClick={() => void launch()}
          >
            <Play className="size-3.5" />
            {busy ? "Launching…" : "Launch playbook"}
          </button>
        </div>
      </div>
      {canvasOpen ? (
        <PlaybookCanvasModal
          playbook={selected}
          onSavePlaybook={(updated) => {
            const next = saveCustomPlaybook(updated);
            setCustomPlaybooks(next);
            setSelectedId(updated.id);
          }}
          onClose={() => setCanvasOpen(false)}
        />
      ) : null}
    </Modal>
  );
}
