import { useEffect, useState } from "react";
import { Modal } from "../../../shared/ui/Modal";
import type { Session } from "../../sessions/model/session";
import { loadRecents } from "../../projects/model/recents";
import { useTeammatesState } from "../model/teammatesStore";
import {
  createTeammateTask,
  retryTeammateTask,
} from "../model/teammatesActions";
import { openTeammateUi } from "../model/teammateUiBus";
import {
  PLAN_KEY,
  newPlan,
  readPlans,
  planBrief,
  handoff,
  isRunning,
  needsReview,
  taskEvents,
  type CrewPlan,
} from "../model/crewTasks";
import type { TeammateTask } from "../model/types";
import { availableOwner, workFiles } from "../model/crewCoordination";
import { controlTask } from "../model/crewTaskControl";
import { useCrewText } from "../model/crewI18n";
import { queueReasonLabel, taskStateChip } from "./TaskCard";
import { TaskDiffModal } from "./TaskDiffModal";
import "../styles/crewWorkspace.css";

type Props = {
  sessions: readonly Session[];
  draft: { text: string; teammateId?: string; cwd?: string } | null;
  clearDraft: () => void;
};
export function CrewTasksView({ sessions, draft, clearDraft }: Props) {
  const { tasks, profiles } = useTeammatesState();
  const { t: translate } = useCrewText();
  const [plans, setPlans] = useState(readPlans);
  const [recents] = useState(loadRecents);
  const projects = Array.from(
    new Set(
      [
        ...sessions.map((s) => s.cwd),
        ...plans.map((p) => p.cwd),
        ...recents.map((r) => r.path),
        ...tasks.map((t) => t.targetProjectCwd),
        ...profiles.flatMap((p) =>
          p.scope.projects === "all" ? [] : p.scope.projects,
        ),
      ].filter((path) => path && path !== "~"),
    ),
  );
  const [edit, setEdit] = useState<CrewPlan | null>(null);
  const [view, setView] = useState("Board");
  const [owner, setOwner] = useState("");
  const [project, setProject] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [diff, setDiff] = useState<TeammateTask | null>(null);
  const clearFilters = () => {
    setOwner("");
    setProject("");
    setQuery("");
  };
  const matches = (id: string, cwd: string, title: string) =>
    (!owner || id === owner) &&
    (!project || cwd === project) &&
    title.toLowerCase().includes(query.trim().toLowerCase());
  const visible = tasks
    .filter((t) => matches(t.teammateId, t.targetProjectCwd, t.title))
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const name = (id: string) =>
    profiles.find((p) => p.id === id)?.name ?? "Unassigned";
  const launchEditor = (plan: CrewPlan) => {
    setError("");
    setEdit(plan);
  };
  const fresh = (text = "", id = "") =>
    newPlan(
      text,
      id || owner || profiles[0]?.id || "",
      project || projects[0] || "",
    );
  useEffect(() => {
    if (draft) {
      launchEditor({
        ...fresh(draft.text, draft.teammateId),
        ...(draft.cwd ? { cwd: draft.cwd } : {}),
      });
      clearDraft();
    }
  }, [draft]);
  useEffect(() => {
    const reload = (e: StorageEvent) => {
      if (e.key === PLAN_KEY) setPlans(readPlans());
    };
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, []);
  const persist = (plan: CrewPlan, remove = false) => {
    const next = readPlans().filter((p) => p.id !== plan.id);
    if (!remove) next.push(plan);
    localStorage.setItem(PLAN_KEY, JSON.stringify(next));
    setPlans(next);
  };
  const act = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const start = async (plan: CrewPlan) => {
    const profile = profiles.find((p) => p.id === plan.teammateId);
    if (!profile || profile.status === "paused")
      throw new Error("Choose an available teammate.");
    if (
      profile.scope.projects !== "all" &&
      !profile.scope.projects.includes(plan.cwd)
    )
      throw new Error("Choose a project in this teammate’s scope.");
    const brief = planBrief(plan, tasks);
    if (Array.from(brief).length > 8000)
      throw new Error(
        "Shorten the brief and prerequisites to 8,000 characters.",
      );
    await createTeammateTask({
      requestId: plan.id,
      title: plan.title.trim(),
      teammateId: profile.id,
      targetProjectCwd: plan.cwd,
      brief,
    });
    window.dispatchEvent(new Event("vibegrid:teammates-sweep-now"));
    setEdit(null);
    clearFilters();
    if (plans.some((p) => p.id === plan.id)) {
      try {
        persist(plan, true);
      } catch {
        setError(
          "Task started. The draft could not be removed from this device.",
        );
      }
    }
  };
  const filteredPlans = plans
    .filter((p) => matches(p.teammateId, p.cwd, p.title))
    .sort(
      (a, b) =>
        ["High", "Normal", "Low"].indexOf(a.priority) -
        ["High", "Normal", "Low"].indexOf(b.priority),
    );
  const inspect = (t: TeammateTask) => openTeammateUi(t.teammateId, t.taskId);
  const backlog = filteredPlans.map((p) => (
    <button
      type="button"
      key={p.id}
      className="crew-work"
      draggable
      onDragStart={(e) =>
        e.dataTransfer.setData("application/x-crew-plan", p.id)
      }
      onClick={() => launchEditor(p)}
    >
      <small>
        {p.priority} · {name(p.teammateId)}
      </small>
      <strong>{p.title}</strong>
      {p.due && <time>{p.due}</time>}
      {p.dependsOn.length > 0 && (
        <small>
          {p.dependsOn.every((id) =>
            tasks.some((t) => t.taskId === id && t.state === "completed"),
          )
            ? "Ready to start"
            : "Waiting for prerequisites"}
        </small>
      )}
    </button>
  ));
  const card = (t: TeammateTask) => (
    <article className="crew-work" key={t.taskId}>
      <small>
        {name(t.teammateId)} ·{" "}
        {t.progress?.pausedAt
          ? "Paused"
          : taskStateChip(t.state, translate).label}
      </small>
      <button className="text-left font-semibold" onClick={() => inspect(t)}>
        {t.title}
      </button>
      {t.progress?.steps?.length ? (
        <details>
          <summary>
            {t.progress.steps.filter((s) => s.done).length} of{" "}
            {t.progress.steps.length} steps
          </summary>
          {t.progress.steps.map((step, i) => (
            <p key={i}>
              {step.done ? "✓" : "○"} {step.text}
            </p>
          ))}
        </details>
      ) : null}
      {t.branch && (
        <code className="truncate" title={t.branch}>
          {t.branch}
        </code>
      )}
      <span className="line-clamp-3">
        {t.resultSummary ||
          t.progress?.attention ||
          (t.state === "queued" &&
            queueReasonLabel(t.queueReason, translate)) ||
          t.progress?.currentStep}
      </span>
      <div className="crew-tools">
        <button className="tm-btn tm-btn--sm" onClick={() => inspect(t)}>
          Inspect
        </button>
        {Boolean(t.progress?.pausedAt) ? (
          <button
            className="tm-btn tm-btn--sm"
            disabled={
              busy || sessions.some((s) => s.id === t.workerSessionId && s.busy)
            }
            onClick={() => void act(() => controlTask(t, "resume"))}
          >
            Resume
          </button>
        ) : (
          ["working", "queued"].includes(t.state) && (
            <button
              className="tm-btn tm-btn--sm"
              disabled={busy}
              onClick={() => void act(() => controlTask(t, "pause"))}
            >
              Pause
            </button>
          )
        )}
        {["working", "queued", "waiting", "starting"].includes(t.state) && (
          <button
            className="tm-btn tm-btn--sm"
            disabled={busy}
            onClick={() => void act(() => controlTask(t, "stop"))}
          >
            Stop
          </button>
        )}
        {t.branch && (
          <button className="tm-btn tm-btn--sm" onClick={() => setDiff(t)}>
            Diff
          </button>
        )}
        {["failed", "cancelled"].includes(t.state) && (
          <button
            disabled={busy}
            className="tm-btn tm-btn--sm"
            onClick={() =>
              void act(async () => {
                await retryTeammateTask(t);
              })
            }
          >
            Retry
          </button>
        )}
        <button
          className="tm-btn tm-btn--sm"
          onClick={() =>
            launchEditor({
              ...newPlan("", t.teammateId, t.targetProjectCwd),
              title: ("Follow up · " + t.title).slice(0, 300),
              brief: [handoff(t), ...workFiles(t, sessions)].join("\n"),
            })
          }
        >
          Hand off
        </button>
      </div>
    </article>
  );
  const lanes =
    view !== "Board"
      ? []
      : [
          { title: "Backlog", items: backlog },
          {
            title: "In progress",
            items: visible
              .filter(
                (t) =>
                  isRunning(t) ||
                  ["queued", "waiting", "idle"].includes(t.state),
              )
              .map(card),
          },
          {
            title: "Review",
            items: visible
              .filter((t) => needsReview(t) || t.state === "failed")
              .map(card),
          },
          {
            title: "Closed",
            items: visible
              .filter(
                (t) =>
                  t.state === "cancelled" ||
                  (t.state === "completed" && !needsReview(t)),
              )
              .map(card),
          },
        ];
  const free =
    edit && availableOwner(profiles, tasks, edit.cwd, edit.teammateId);
  const patch = (changes: Partial<CrewPlan>) =>
    edit && setEdit({ ...edit, ...changes });
  return (
    <section className="crew-tasks" aria-label="Crew tasks">
      <header className="crew-tools">
        <h1 className="mr-auto text-xl font-semibold">Tasks</h1>
        {["Board", "List", "Timeline"].map((v) => (
          <button
            className="tm-btn tm-btn--sm"
            key={v}
            aria-pressed={view === v}
            onClick={() => setView(v)}
          >
            {v}
          </button>
        ))}
        <button
          className="tm-btn tm-btn--primary"
          onClick={() => launchEditor(fresh())}
        >
          + New task
        </button>
      </header>
      <div className="crew-tools">
        <input
          className="tm-input"
          placeholder="Find a task"
          aria-label="Find a task"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          className="tm-input"
          aria-label="Filter owner"
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
        >
          <option value="">All teammates</option>
          {profiles.map((p) => (
            <option value={p.id} key={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          className="tm-input"
          aria-label="Filter project"
          value={project}
          onChange={(e) => setProject(e.target.value)}
        >
          <option value="">All projects</option>
          {projects.map((path) => (
            <option key={path}>{path}</option>
          ))}
        </select>
      </div>
      {error && !edit && <p role="alert">{error}</p>}
      {view !== "Timeline" && backlog.length > 0 && (
        <div className="crew-tools">
          <small>Drag a draft to assign</small>
          {profiles.map((p) => (
            <button
              key={p.id}
              className="tm-btn tm-btn--sm"
              onClick={() => setOwner(p.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const plan = plans.find(
                  (a) =>
                    a.id === e.dataTransfer.getData("application/x-crew-plan"),
                );
                if (plan)
                  void act(async () => persist({ ...plan, teammateId: p.id }));
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}
      {!visible.length &&
      (view === "Timeline" || !backlog.length) &&
      (query.trim() || owner || project) ? (
        <div className="crew-tools justify-center py-8">
          <span role="status">No matching tasks.</span>
          <button className="tm-btn tm-btn--sm" onClick={clearFilters}>
            Clear filters
          </button>
        </div>
      ) : view === "Timeline" ? (
        <div>
          {visible
            .flatMap((task) =>
              taskEvents(task).map((event) => ({ ...event, task })),
            )
            .sort((a, b) => b.at - a.at)
            .map(({ at, label, task }) => (
              <button
                key={task.taskId + label}
                className="crew-event"
                onClick={() => inspect(task)}
              >
                <time>{new Date(at).toLocaleString()}</time>
                <strong>{label}</strong> {task.title} · {name(task.teammateId)}
              </button>
            ))}
          {!visible.length && "No task events yet."}
        </div>
      ) : view === "List" ? (
        <div className="crew-stack">
          {backlog}
          {visible.map(card)}
          {!visible.length &&
            !backlog.length &&
            "Create a task or save a draft to get started."}
        </div>
      ) : (
        <div className="crew-lanes">
          {lanes.map((l) => (
            <section key={l.title} className="crew-stack">
              <h2>
                {l.title} · {l.items.length}
              </h2>
              {l.items}
              {!l.items.length && (
                <small>
                  {l.title === "Backlog"
                    ? "Save a draft to plan work here."
                    : "No tasks"}
                </small>
              )}
            </section>
          ))}
        </div>
      )}
      {diff && <TaskDiffModal task={diff} onClose={() => setDiff(null)} />}
      {edit && (
        <Modal
          title={
            plans.some((p) => p.id === edit.id) ? "Edit draft" : "New task"
          }
          onClose={() => {
            if (!busy) {
              setEdit(null);
              setError("");
            }
          }}
        >
          <form
            className="tm crew-plan"
            onSubmit={(e) => {
              e.preventDefault();
              void act(() => start(edit));
            }}
          >
            <label>
              Title
              <input
                required
                maxLength={300}
                className="tm-input"
                value={edit.title}
                onChange={(e) => patch({ title: e.target.value })}
              />
            </label>
            <label>
              Assign to
              <select
                required
                className="tm-input"
                value={edit.teammateId}
                onChange={(e) => patch({ teammateId: e.target.value })}
              >
                <option value="">Choose teammate</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.status}
                  </option>
                ))}
              </select>
            </label>
            {free &&
              tasks.some(
                (t) =>
                  t.teammateId === edit.teammateId &&
                  (t.state === "queued" || isRunning(t)),
              ) && (
                <button
                  type="button"
                  className="crew-link"
                  onClick={() => patch({ teammateId: free.id })}
                >
                  {name(edit.teammateId)} has work in progress. Assign to{" "}
                  {free.name} instead
                </button>
              )}
            <label>
              Project
              <input
                required
                className="tm-input"
                list="crew-projects"
                value={edit.cwd}
                onChange={(e) => patch({ cwd: e.target.value, dependsOn: [] })}
              />
            </label>
            <datalist id="crew-projects">
              {projects.map((path) => (
                <option key={path}>{path}</option>
              ))}
            </datalist>
            <div className="crew-tools">
              <label>
                Priority
                <select
                  className="tm-input"
                  value={edit.priority}
                  onChange={(e) =>
                    patch({ priority: e.target.value as CrewPlan["priority"] })
                  }
                >
                  {["High", "Normal", "Low"].map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </label>
              <label>
                Due date
                <input
                  type="date"
                  className="tm-input"
                  value={edit.due}
                  onChange={(e) => patch({ due: e.target.value })}
                />
              </label>
            </div>
            {(["brief", "subtasks", "criteria"] as const).map((key, i) => (
              <label key={key}>
                {
                  [
                    "Instructions",
                    "Subtasks, one per line",
                    "Acceptance criteria",
                  ][i]
                }
                <textarea
                  className="tm-input"
                  rows={2}
                  value={edit[key]}
                  onChange={(e) => patch({ [key]: e.target.value })}
                />
              </label>
            ))}
            <details>
              <summary>Prerequisites · {edit.dependsOn.length}</summary>
              {tasks
                .filter((t) => t.targetProjectCwd === edit.cwd)
                .map((t) => (
                  <label className="flex gap-2" key={t.taskId}>
                    <input
                      type="checkbox"
                      checked={edit.dependsOn.includes(t.taskId)}
                      onChange={(e) =>
                        patch({
                          dependsOn: e.target.checked
                            ? [...edit.dependsOn, t.taskId]
                            : edit.dependsOn.filter((id) => id !== t.taskId),
                        })
                      }
                    />
                    {t.title} · {t.state}
                  </label>
                ))}
              <p>
                Start after completion to share prerequisite results with the
                assignee.
              </p>
            </details>
            {error && <p role="alert">{error}</p>}
            <div className="crew-tools">
              {plans.some((p) => p.id === edit.id) && (
                <button
                  type="button"
                  className="tm-btn"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      persist(edit, true);
                      setEdit(null);
                    })
                  }
                >
                  Delete draft
                </button>
              )}
              <button
                type="button"
                className="tm-btn ml-auto"
                disabled={busy || !edit.title.trim()}
                onClick={() =>
                  void act(async () => {
                    persist(edit);
                    if (!matches(edit.teammateId, edit.cwd, edit.title))
                      clearFilters();
                    if (view === "Timeline") setView("Board");
                    setEdit(null);
                  })
                }
              >
                Save draft
              </button>
              <button
                type="submit"
                className="tm-btn tm-btn--primary"
                disabled={busy || !edit.title.trim()}
              >
                {busy ? "Starting…" : "Start task"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
