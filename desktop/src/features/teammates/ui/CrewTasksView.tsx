import { useEffect, useRef, useState } from "react";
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
  taskEvents,
  type CrewPlan,
} from "../model/crewTasks";
import type { TeammateTask } from "../model/types";
import { availableOwner, workFiles } from "../model/crewCoordination";
import { controlTask } from "../model/crewTaskControl";
import { useCrewText } from "../model/crewI18n";
import { byAttention, crewStatus, projectName } from "../model/crewStatus";
import {
  FileDiff,
  GitBranch,
  Pause,
  Play,
  Plus,
  RotateCcw,
  CornerDownRight,
  Square,
} from "../../../shared/ui/icons";
import { queueReasonLabel } from "./TaskCard";
import {
  CrewEmpty,
  CrewMenu,
  CrewRow,
  CrewSection,
  CrewSegmented,
  MateAvatar,
  StatusGlyph,
  type CrewMenuItem,
} from "./CrewKit";
import { TaskDiffModal } from "./TaskDiffModal";
import "../styles/crewWorkspace.css";

const VIEWS = ["Board", "List", "Timeline"] as const;
const PRIORITIES = ["High", "Normal", "Low"];
const EVENT_LABELS: Record<string, string> = {
  starting: "Starting",
  working: "Working",
  waiting: "Needs you",
  idle: "Paused",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Stopped",
  queued: "Queued",
};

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
  const [view, setView] = useState<(typeof VIEWS)[number]>("Board");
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
    .sort(byAttention);
  const mate = (id: string) => profiles.find((p) => p.id === id);
  const [dragging, setDragging] = useState("");
  const [over, setOver] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const name = (id: string) =>
    mate(id)?.name ?? "Unassigned";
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
        PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority),
    );
  const inspect = (t: TeammateTask) => openTeammateUi(t.teammateId, t.taskId);
  const readiness = (p: CrewPlan) =>
    !p.dependsOn.length
      ? ""
      : p.dependsOn.every((id) =>
            tasks.some((t) => t.taskId === id && t.state === "completed"),
          )
        ? "Ready to start"
        : "Waiting for prerequisites";
  const planMeta = (p: CrewPlan) =>
    [
      p.priority === "Normal" ? "" : `${p.priority} priority`,
      p.due && `Due ${p.due}`,
      readiness(p),
    ].filter(Boolean);
  const detail = (t: TeammateTask) =>
    t.state === "queued"
      ? queueReasonLabel(t.queueReason, translate)
      : t.state === "waiting"
        ? t.progress?.attention
        : isRunning(t)
          ? t.progress?.currentStep
          : t.resultSummary || t.progress?.currentStep;
  const resumeBlocked = (t: TeammateTask) =>
    busy || sessions.some((s) => s.id === t.workerSessionId && s.busy);
  const menu = (t: TeammateTask) => {
    const items: CrewMenuItem[] = [];
    if (["working", "queued"].includes(t.state))
      items.push({
        label: "Pause",
        icon: <Pause className="size-3.5" />,
        disabled: busy,
        onSelect: () => void act(() => controlTask(t, "pause")),
      });
    if (t.branch)
      items.push({
        label: "View diff",
        icon: <FileDiff className="size-3.5" />,
        onSelect: () => setDiff(t),
      });
    items.push({
      label: "Hand off",
      icon: <CornerDownRight className="size-3.5" />,
      onSelect: () =>
        launchEditor({
          ...newPlan("", t.teammateId, t.targetProjectCwd),
          title: ("Follow up · " + t.title).slice(0, 300),
          brief: [handoff(t), ...workFiles(t, sessions)].join("\n"),
        }),
    });
    if (["working", "queued", "waiting", "starting"].includes(t.state))
      items.push({
        label: "Stop",
        icon: <Square className="size-3.5" />,
        danger: true,
        disabled: busy,
        onSelect: () => void act(() => controlTask(t, "stop")),
      });
    return <CrewMenu label={`${t.title} actions`} items={items} />;
  };
  const nextStep = (t: TeammateTask) => {
    const status = crewStatus(t);
    if (status === "needs" || status === "review")
      return (
        <button
          type="button"
          className={`tm-btn tm-btn--sm${status === "needs" ? " tm-btn--primary" : ""}`}
          onClick={() => inspect(t)}
        >
          {status === "needs" ? "Reply" : "Review"}
        </button>
      );
    if (t.progress?.pausedAt && status === "paused")
      return (
        <button
          type="button"
          className="tm-btn tm-btn--sm"
          disabled={resumeBlocked(t)}
          onClick={() => void act(() => controlTask(t, "resume"))}
        >
          <Play className="size-3" />
          Resume
        </button>
      );
    if (status === "failed" || status === "cancelled")
      return (
        <button
          type="button"
          className="tm-btn tm-btn--sm"
          disabled={busy}
          onClick={() =>
            void act(async () => {
              await retryTeammateTask(t);
            })
          }
        >
          <RotateCcw className="size-3" />
          Retry
        </button>
      );
    return null;
  };
  const steps = (t: TeammateTask) => {
    const all = t.progress?.steps ?? [];
    return all.length ? (
      <span
        className="crew-steps"
        title={all.map((s) => (s.done ? "✓ " : "○ ") + s.text).join("\n")}
      >
        {all.filter((s) => s.done).length} of {all.length}
      </span>
    ) : null;
  };
  const backlog = filteredPlans.map((p) => (
    <article
      key={p.id}
      className="crew-card"
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData("application/x-crew-plan", p.id);
        window.setTimeout(() => setDragging(p.id));
      }}
      onDragEnd={() => {
        setDragging("");
        setOver("");
      }}
    >
      <div className="crew-card__top">
        <button
          type="button"
          className="crew-card__title"
          onClick={() => launchEditor(p)}
        >
          {p.title}
        </button>
      </div>
      {planMeta(p).length ? (
        <span className="crew-card__line">{planMeta(p).join(" · ")}</span>
      ) : null}
      <div className="crew-card__foot">
        <MateAvatar profile={mate(p.teammateId)} size={18} />
        <span className="crew-clip">{name(p.teammateId)}</span>
        <span className="crew-steps">Draft</span>
      </div>
    </article>
  ));
  const card = (t: TeammateTask) => {
    const line = detail(t);
    return (
      <article className="crew-card" key={t.taskId} data-status={crewStatus(t)}>
        <div className="crew-card__top">
          <StatusGlyph status={crewStatus(t)} label={EVENT_LABELS[t.state]} />
          <button
            type="button"
            className="crew-card__title"
            onClick={() => inspect(t)}
          >
            {t.title}
          </button>
          {menu(t)}
        </div>
        {line ? <span className="crew-card__line">{line}</span> : null}
        <div className="crew-card__foot">
          <MateAvatar profile={mate(t.teammateId)} size={18} />
          <span className="crew-clip">{name(t.teammateId)}</span>
          {t.branch ? (
            <span className="inline-flex" title={t.branch}>
              <GitBranch className="size-3" aria-label={`Branch ${t.branch}`} />
            </span>
          ) : null}
          {nextStep(t) ?? steps(t)}
        </div>
      </article>
    );
  };
  const row = (t: TeammateTask) => (
    <CrewRow
      key={t.taskId}
      lead={<StatusGlyph status={crewStatus(t)} label={EVENT_LABELS[t.state]} />}
      title={t.title}
      onOpen={() => inspect(t)}
      meta={
        <>
          <span>{name(t.teammateId)}</span>
          {detail(t) ? <span className="crew-clip">{detail(t)}</span> : null}
          {steps(t)}
        </>
      }
      actions={
        <>
          {menu(t)}
          {nextStep(t)}
        </>
      }
    />
  );
  const groups = [
    {
      title: "In progress",
      rows: visible.filter((t) =>
        ["needs", "working", "queued", "paused"].includes(crewStatus(t)),
      ),
    },
    {
      title: "Review",
      rows: visible.filter((t) => ["review", "failed"].includes(crewStatus(t))),
    },
    {
      title: "Closed",
      rows: visible.filter((t) => ["done", "cancelled"].includes(crewStatus(t))),
    },
  ];
  const lanes = [
    { title: "Backlog", items: backlog, empty: "Drafts wait here." },
    ...groups.map((g) => ({
      title: g.title,
      items: view === "Board" ? g.rows.map(card) : [],
      empty: "Nothing here.",
    })),
  ];
  const filtering = !!(query.trim() || owner || project);
  const events = visible
    .flatMap((task) => taskEvents(task).map((event) => ({ ...event, task })))
    .sort((a, b) => b.at - a.at);
  const days = new Map<string, typeof events>();
  if (view === "Timeline")
    for (const event of events) {
      const day = new Date(event.at).toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
      });
      days.set(day, [...(days.get(day) ?? []), event]);
    }
  const free =
    edit && availableOwner(profiles, tasks, edit.cwd, edit.teammateId);
  const patch = (changes: Partial<CrewPlan>) =>
    edit && setEdit({ ...edit, ...changes });
  return (
    <section className="crew-tasks" aria-label="Crew tasks">
      <header className="crew-head">
        <h1>Tasks</h1>
        <button
          type="button"
          className="tm-btn tm-btn--sm tm-btn--primary"
          onClick={() => launchEditor(fresh())}
        >
          <Plus className="size-3.5" />
          New task
        </button>
      </header>
      <div className="crew-toolbar">
        <CrewSegmented
          label="Task view"
          value={view}
          options={VIEWS}
          onChange={setView}
        />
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
        {projects.length > 1 || project ? (
          <select
            className="tm-input"
            aria-label="Filter project"
            title={project || undefined}
            value={project}
            onChange={(e) => setProject(e.target.value)}
          >
            <option value="">All projects</option>
            {projects.map((path) => (
              <option key={path} value={path}>
                {projectName(path)}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {error && !edit && <p role="alert">{error}</p>}
      {!visible.length && (view === "Timeline" || !backlog.length) ? (
        filtering ? (
          <CrewEmpty title="No matching tasks." body="Try another name, teammate or project.">
            <button type="button" className="tm-btn tm-btn--sm" onClick={clearFilters}>
              Clear filters
            </button>
          </CrewEmpty>
        ) : (
          <CrewEmpty
            title={view === "Timeline" ? "No task events yet" : "Give your crew its first task"}
            body="Describe the outcome you want and pick who owns it. Each task runs in the background, and you review the result here before anything ships."
          >
            <button
              type="button"
              className="tm-btn tm-btn--primary"
              onClick={() => launchEditor(fresh())}
            >
              Create a task
            </button>
          </CrewEmpty>
        )
      ) : view === "Timeline" ? (
        <div>
          {[...days].map(([day, rows]) => (
            <section key={day} className="crew-day">
              <h2>{day}</h2>
              {rows.map(({ at, label, task }) => (
                <button
                  type="button"
                  key={task.taskId + label}
                  onClick={() => inspect(task)}
                >
                  <time dateTime={new Date(at).toISOString()}>
                    {new Date(at).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </time>
                  <span>{EVENT_LABELS[label] ?? label}</span>
                  <span className="crew-clip">{task.title}</span>
                  <span className="crew-day__who">{name(task.teammateId)}</span>
                </button>
              ))}
            </section>
          ))}
        </div>
      ) : view === "List" ? (
        <div className="grid gap-6">
          {groups.map((g) =>
            g.rows.length ? (
              <CrewSection key={g.title} title={g.title} count={g.rows.length}>
                <ul className="crew-rows">{g.rows.map(row)}</ul>
              </CrewSection>
            ) : null,
          )}
          {filteredPlans.length ? (
            <CrewSection title="Backlog" count={filteredPlans.length}>
              <ul className="crew-rows">
                {filteredPlans.map((p) => (
                  <CrewRow
                    key={p.id}
                    lead={<MateAvatar profile={mate(p.teammateId)} size={20} />}
                    title={p.title}
                    onOpen={() => launchEditor(p)}
                    meta={
                      <>
                        <span>{name(p.teammateId)}</span>
                        {planMeta(p).map((item) => (
                          <span key={item}>{item}</span>
                        ))}
                      </>
                    }
                  />
                ))}
              </ul>
            </CrewSection>
          ) : null}
        </div>
      ) : (
        <div
          className="crew-board"
          style={{
            gridTemplateColumns: lanes
              .map((l) => (l.items.length ? "minmax(236px, 1fr)" : "132px"))
              .join(" "),
          }}
        >
          {lanes.map((l) => (
            <section key={l.title} className="crew-lane" aria-label={l.title}>
              <h2>
                {l.title}
                <span className="crew-count">{l.items.length}</span>
              </h2>
              {l.items}
              {!l.items.length && <p>{l.empty}</p>}
            </section>
          ))}
        </div>
      )}
      {dragging ? (
        <div className="crew-dropbar">
          <span>Assign to</span>
          {profiles.map((p) => (
            <button
              key={p.id}
              type="button"
              data-over={over === p.id}
              onDragOver={(e) => {
                e.preventDefault();
                if (over !== p.id) setOver(p.id);
              }}
              onDragLeave={() => setOver("")}
              onDrop={(e) => {
                e.preventDefault();
                const plan = plans.find(
                  (a) =>
                    a.id === e.dataTransfer.getData("application/x-crew-plan"),
                );
                setDragging("");
                setOver("");
                if (plan)
                  void act(async () => persist({ ...plan, teammateId: p.id }));
              }}
            >
              <MateAvatar profile={p} size={20} />
              {p.name}
            </button>
          ))}
        </div>
      ) : null}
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
            ref={form}
            className="tm crew-compose"
            onSubmit={(e) => {
              e.preventDefault();
              void act(() => start(edit));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                form.current?.requestSubmit();
              }
            }}
          >
            <input
              required
              autoFocus
              aria-label="Title"
              placeholder="What should get done?"
              maxLength={300}
              className="tm-input crew-compose__title"
              value={edit.title}
              onChange={(e) => patch({ title: e.target.value })}
            />
            <label>
              Instructions
              <textarea
                className="tm-input"
                rows={4}
                placeholder="Context, constraints and links your teammate will need"
                value={edit.brief}
                onChange={(e) => patch({ brief: e.target.value })}
              />
            </label>
            <label>
              Acceptance criteria
              <textarea
                className="tm-input"
                rows={2}
                placeholder="How you will know it is finished"
                value={edit.criteria}
                onChange={(e) => patch({ criteria: e.target.value })}
              />
            </label>
            <div className="crew-compose__props">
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
              <label>
                Project
                <input
                  required
                  className="tm-input"
                  list="crew-projects"
                  title={edit.cwd}
                  value={edit.cwd}
                  onChange={(e) => patch({ cwd: e.target.value, dependsOn: [] })}
                />
              </label>
              <label>
                Priority
                <select
                  className="tm-input"
                  value={edit.priority}
                  onChange={(e) =>
                    patch({ priority: e.target.value as CrewPlan["priority"] })
                  }
                >
                  {PRIORITIES.map((p) => (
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
            <datalist id="crew-projects">
              {projects.map((path) => (
                <option key={path}>{path}</option>
              ))}
            </datalist>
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
            <details className="crew-more">
              <summary>
                Subtasks and prerequisites
                {edit.dependsOn.length ? ` · ${edit.dependsOn.length}` : ""}
              </summary>
              <label>
                Subtasks, one per line
                <textarea
                  className="tm-input"
                  rows={2}
                  value={edit.subtasks}
                  onChange={(e) => patch({ subtasks: e.target.value })}
                />
              </label>
              <div>
                {tasks
                  .filter((t) => t.targetProjectCwd === edit.cwd)
                  .map((t) => (
                    <label className="crew-compose__check" key={t.taskId}>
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
                      <StatusGlyph status={crewStatus(t)} label={EVENT_LABELS[t.state]} />
                      {t.title}
                    </label>
                  ))}
              </div>
              <p>
                The assignee receives each prerequisite’s result. Prerequisites
                must be completed before the task can start.
              </p>
            </details>
            {error && <p role="alert">{error}</p>}
            <div className="crew-compose__foot">
              {plans.some((p) => p.id === edit.id) && (
                <button
                  type="button"
                  className="tm-btn tm-btn--ghost"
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
                title="Start task (⌘ or Ctrl + Return)"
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
