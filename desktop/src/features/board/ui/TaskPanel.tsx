import { useState, useSyncExternalStore } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  HARNESSES,
  HARNESS_TITLE,
  type HarnessId,
  type Session,
} from "../../sessions/model/session";
import {
  defaultSessionChoice,
  modelsFor,
  preferredModelId,
  showProviderInModelPicker,
  subscribeModels,
  getModelSnapshot,
} from "../../sessions/model/models";
import { isProviderHidden } from "../../sessions/model/projectProviders";
import { QuestionForm } from "../../sessions/ui/QuestionForm";
import { openTeammateUi } from "../../teammates/model/teammateUiBus";
import { useTeammatesState } from "../../teammates/model/teammatesStore";
import {
  newTodoId,
  toLocalDueDate,
  type Todo,
  type TodoPriority,
} from "../../todos/model/todo";
import {
  createTodo,
  deleteTodo,
  updateTodo,
  peekTodos,
} from "../../todos/model/todoStore";
import { sameProjectPath, isLocalProject } from "../../projects/model/recents";
import {
  checkLinks,
  keyOf,
  nextDate,
  taskUsage,
  type WorkMeta,
  type Metadata,
} from "../model/workflow";
import { patchItem } from "../model/boardStore";
import { eligible } from "../model/boardProjection";
import type { BoardCard, BoardColumnKey } from "../model/board";
import type { WorkspaceProps } from "./BoardWorkspace";
import { Review } from "./Review";
import { Breakdown } from "./Planning";

type Props = {
  props: WorkspaceProps;
  task?: Todo;
  session?: Session;
  meta: WorkMeta;
  card?: BoardCard;
  items: Metadata;
  todos: readonly Todo[];
  projects: string[];
  crew: ReturnType<typeof useTeammatesState>;
  run: (
    task: Todo,
    row: WorkMeta,
    target?: Session,
    feedback?: string,
  ) => Promise<void>;
  show: (key: string) => void;
  columns: BoardColumnKey[];
  pending: boolean;
  itemKey: string;
  action?: BoardColumnKey;
  close: () => void;
};
export function TaskPanel({
  props,
  task,
  session,
  meta,
  card,
  items,
  todos,
  projects,
  crew,
  run,
  show,
  columns,
  pending,
  itemKey,
  action,
  close,
}: Props) {
  const creating = itemKey === "new";
  const [id] = useState(() => task?.id ?? newTodoId());
  const [title, setTitle] = useState(task?.title ?? card?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [priority, setPriority] = useState<TodoPriority>(
    task?.priority ?? "none",
  );
  const [due, setDue] = useState(task?.dueDate ?? "");
  const [project, setProject] = useState(
    task?.projectId ?? session?.cwd ?? props.cwd,
  );
  const [row, setRow] = useState<WorkMeta>({
    ...meta,
    ...(action === "ready" ||
    action === "draft" ||
    action?.startsWith("custom:")
      ? { lane: action }
      : {}),
  });
  const [target, setTarget] = useState(task?.threadId ?? "");
  const [feedback, setFeedback] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState("");
  const [tab, setTab] = useState<"task" | "review" | "plan">(
    action === "awaitingYou" && session ? "review" : "task",
  );
  useSyncExternalStore(subscribeModels, getModelSnapshot);
  const choice = defaultSessionChoice(project);
  const harness = row.harness ?? choice.harness;
  const model =
    row.model ??
    (choice.harness === harness ? choice.model : undefined) ??
    preferredModelId(harness);
  const patch = (fields: WorkMeta) =>
    setRow((prev) => ({ ...prev, ...fields }));
  const worker = crew.tasks.find((t) => t.taskId === meta.crewTask);
  const activeCrew =
    !!worker && !["failed", "cancelled", "completed"].includes(worker.state);
  const busy = !!session?.busy || !!session?.worktreePreparing || activeCrew;
  const selected = props.sessions.find((s) => s.id === target);
  const candidates = props.sessions.filter(
    (s) => eligible(s) && sameProjectPath(s.cwd, project) && !s.worktreeRemoved,
  );
  const related = todos.filter((t) => t.id !== id && t.projectId === project);
  const children = related.filter((t) => items[keyOf(t.id)]?.parent === id);
  const pendingApproval = session?.blocks.find(
    (b) => b.approval && !b.approval.decided,
  );
  const usage = taskUsage(props.sessions, [
    ...(meta.previous ?? []),
    session?.id ?? "",
  ]);
  const done = task?.completedAt != null || card?.column === "done";
  const lanes = columns.filter(
    (c) => c === "draft" || c === "ready" || c.startsWith("custom:"),
  );
  const turn = session ? props.threads.get(session.id)?.latestTurnId : null;
  async function perform(fn: () => Promise<unknown>) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setWorking(false);
    }
  }
  async function save(extra: WorkMeta = {}, completed?: boolean) {
    if (!title.trim() || !project || project === "~")
      throw new Error("Enter a title and choose a project.");
    const next = { ...row, harness, model, ...extra };
    if (next.lane !== "ready") next.queued = false;
    if (next.crew) next.isolated = false;
    if (next.budget && !Number.isFinite(next.budget))
      throw new Error("Use a finite spend threshold.");
    if (next.repeat && (!next.next || next.repeat !== meta.repeat))
      next.next = nextDate(toLocalDueDate(new Date()), next.repeat);
    if (!next.repeat) next.next = undefined;
    checkLinks(id, next, items);
    const draft = {
      id,
      title: title.trim(),
      notes,
      priority,
      projectId: project,
      dueDate: due || null,
    };
    const existing = task ?? peekTodos().find((t) => t.id === id);
    const saved = existing
      ? await updateTodo({
          ...draft,
          completed,
          expectedThreadId: existing.threadId,
        })
      : await createTodo(draft);
    patchItem(keyOf(id), next);
    return saved;
  }
  async function launch() {
    if (target && !selected)
      throw new Error("Open the linked chat first or select a new agent.");
    if (!task && !creating) throw new Error("Add this chat to Tasks first.");
    const saved = await save({ queued: false });
    await run(
      saved,
      { ...row, harness, model },
      selected,
      feedback.trim() || undefined,
    );
    close();
  }
  async function accept() {
    if (busy || pendingApproval || session?.pendingQuestion)
      throw new Error("Resolve pending execution before accepting.");
    if (
      !done &&
      row.depends?.some((dep) => !todos.find((t) => t.id === dep)?.completedAt)
    )
      throw new Error("Complete the dependencies first.");
    if (!done && children.some((t) => !t.completedAt))
      throw new Error("Complete the subtasks first.");
    if (task) {
      await save({ queued: false }, !done);
    } else
      patchItem(itemKey, {
        acceptedTurn: done ? undefined : (turn ?? undefined),
      });
    close();
  }
  async function reset() {
    if (!task || busy) return;
    await updateTodo({
      id,
      threadId: null,
      completed: false,
      expectedThreadId: task.threadId,
    });
    patchItem(itemKey, {
      lane: row.lane ?? "draft",
      crewTask: undefined,
      queued: false,
      previous: [
        ...new Set([
          ...(meta.previous ?? []),
          ...(session ? [session.id] : []),
        ]),
      ],
    });
    close();
  }
  if (!creating && !card && !task)
    return <p>This work item is no longer available.</p>;
  return (
    <>
      <div className="line">
        {session && (
          <button onClick={() => props.onOpenSession(session.id)}>
            Open chat ↗
          </button>
        )}
        {meta.previous?.map((old) => (
          <button key={old} onClick={() => props.onOpenSession(old)}>
            Previous run ·{" "}
            {props.sessions.find((s) => s.id === old)?.title ?? old.slice(0, 8)}
          </button>
        ))}
        {task?.threadId && !session && (
          <button onClick={() => props.onOpenSession(task.threadId!)}>
            Load linked chat
          </button>
        )}
        {!creating && (
          <>
            <button
              onClick={() => {
                patchItem(itemKey, { pinned: !meta.pinned });
                patch({ pinned: !meta.pinned });
              }}
            >
              {meta.pinned ? "Unpin" : "Pin"}
            </button>
            <button
              disabled={busy}
              onClick={() => {
                patchItem(itemKey, { archived: !meta.archived, queued: false });
                close();
              }}
            >
              {meta.archived ? "Restore" : "Archive"}
            </button>
          </>
        )}
        {meta.source && /^https?:\/\//.test(meta.source) && (
          <button onClick={() => void perform(() => openUrl(meta.source!))}>
            Open issue ↗
          </button>
        )}
      </div>
      {action && (
        <p role="status">
          {action === "inProgress"
            ? "Check the target and confirm execution below."
            : action === "done"
              ? "Review the result before accepting."
              : action === "awaitingYou"
                ? "Execution determines review status. Inspect progress or wait for the agent to finish."
                : busy
                  ? "Stop the agent before moving this task."
                  : task?.threadId || done
                    ? "Return to planning to unlink the run and keep the conversation."
                    : "Save the selected planning column below."}
        </p>
      )}
      {session && (
        <>
          <p>
            {HARNESS_TITLE[session.harness]} · {session.model} ·{" "}
            {session.branch ?? session.cwd} ·{" "}
            {usage.reported
              ? usage.tokens.toLocaleString() + " input/output tokens"
              : "Tokens unavailable"}{" "}
            · {usage.priced ? "$" + usage.cost.toFixed(4) : "Cost unreported"}
          </p>
          {card?.latestReplyPreview && (
            <p className="rounded-lg bg-content/5 p-3">
              {card.latestReplyPreview}
            </p>
          )}
          {pendingApproval?.approval && !session.worktreeRemoved && (
            <section>
              <strong>
                Permission requested · {session.worktreeCwd || session.cwd}
              </strong>
              <pre>
                {[
                  pendingApproval.tool?.title,
                  pendingApproval.text,
                  pendingApproval.tool?.detail,
                ]
                  .filter(Boolean)
                  .join("\n")}
              </pre>
              <div className="line">
                <button
                  disabled={
                    !pendingApproval.text && !pendingApproval.tool?.detail
                  }
                  onClick={() =>
                    props.onApproval(
                      session.id,
                      pendingApproval.approval!.requestId,
                      "allow",
                    )
                  }
                >
                  Approve
                </button>
                <button
                  onClick={() =>
                    props.onApproval(
                      session.id,
                      pendingApproval.approval!.requestId,
                      "deny",
                    )
                  }
                >
                  Reject
                </button>
              </div>
            </section>
          )}
          {session.pendingQuestion && (
            <QuestionForm
              key={session.pendingQuestion.requestId}
              keyboardShortcuts="local"
              prompt={session.pendingQuestion}
              onReply={(request, reply) =>
                props.onReply(session.id, request, reply)
              }
            />
          )}
        </>
      )}
      {task && meta.crewTask && !worker && (
        <p>Crew assignment unavailable. Use Return to planning to unlink it.</p>
      )}
      {worker && (
        <button
          onClick={() => openTeammateUi(worker.teammateId, worker.taskId)}
        >
          Open Crew assignment ↗
        </button>
      )}
      {worker && (
        <p>
          Crew · {worker.state} ·{" "}
          {worker.progress?.currentStep ??
            worker.resultSummary ??
            worker.queueReason}
        </p>
      )}
      <div className="line">
        {(task || creating) && (
          <button aria-pressed={tab === "task"} onClick={() => setTab("task")}>
            Task
          </button>
        )}
        {session && (
          <button
            aria-pressed={tab === "review"}
            onClick={() => setTab("review")}
          >
            Review changes
          </button>
        )}
        {task && (
          <button aria-pressed={tab === "plan"} onClick={() => setTab("plan")}>
            Break down
          </button>
        )}
        {session?.busy && !activeCrew && (
          <button onClick={() => setConfirm("stop")}>Stop agent</button>
        )}
        {!creating &&
          !busy &&
          !pendingApproval &&
          !session?.pendingQuestion &&
          (task || turn) && (
            <button onClick={() => void perform(accept)}>
              {done ? "Reopen" : "Accept & complete"}
            </button>
          )}
        {task && !busy && (task.threadId || done || meta.crewTask) && (
          <button onClick={() => setConfirm("reset")}>
            Return to planning
          </button>
        )}
      </div>
      {error && (
        <p
          className="sticky top-0 z-10 rounded-md bg-background-base p-2"
          role="alert"
        >
          {error}
        </p>
      )}
      {confirm && (
        <section>
          <strong>
            {confirm === "stop"
              ? "Stop this execution?"
              : confirm === "delete"
                ? "Delete this task? The chat is kept."
                : "Reopen task and detach its current execution?"}
          </strong>
          <div className="line">
            <button onClick={() => setConfirm("")}>Cancel</button>
            <button
              onClick={() =>
                void perform(async () => {
                  if (confirm === "stop" && session) {
                    props.onStop(session.id);
                    setConfirm("");
                  } else if (confirm === "delete") {
                    await deleteTodo(id);
                    close();
                  } else await reset();
                })
              }
            >
              Confirm
            </button>
          </div>
        </section>
      )}
      {tab === "review" && session ? (
        <Review {...{ session, props, itemKey, meta, busy }} />
      ) : tab === "plan" && task ? (
        <Breakdown {...{ task, harness, model, children, show }} />
      ) : !creating && !task ? (
        <section>
          <p>
            Turn this conversation into a task to set priority, track
            dependencies or request changes.
          </p>
          <button
            disabled={working || !session}
            onClick={() =>
              void perform(async () => {
                const saved = await save();
                await updateTodo({
                  id: saved.id,
                  threadId: session!.id,
                  expectedThreadId: null,
                });
                show(keyOf(saved.id));
              })
            }
          >
            Add to Tasks
          </button>
        </section>
      ) : (
        <fieldset disabled={working || pending}>
          <label>
            Title
            <input
              value={title}
              autoFocus={creating}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What should the agent deliver?"
            />
          </label>
          <label>
            Instructions
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Requirements and acceptance criteria"
            />
          </label>
          <div className="fields">
            <label>
              Project
              <select
                disabled={!creating}
                value={project}
                onChange={(e) => {
                  setProject(e.target.value);
                  setTarget("");
                  patch({
                    parent: undefined,
                    depends: [],
                    harness: undefined,
                    model: undefined,
                  });
                }}
              >
                {[...new Set([project, ...projects])].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <label>
              Priority
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as TodoPriority)}
              >
                {["none", "low", "medium", "high", "urgent"].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              Due date
              <input
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
              />
            </label>
            <label>
              Labels
              <input
                value={row.labels ?? ""}
                placeholder="frontend, bug"
                onChange={(e) => patch({ labels: e.target.value })}
              />
            </label>
            {!task?.threadId && !done && (
              <label>
                Column
                <select
                  value={row.lane ?? "draft"}
                  onChange={(e) =>
                    patch({ lane: e.target.value as BoardColumnKey })
                  }
                >
                  {lanes.map((l) => (
                    <option key={l} value={l}>
                      {l === "draft"
                        ? "Backlog"
                        : l === "ready"
                          ? "Ready"
                          : l.slice(7)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Repeat draft
              <select
                value={row.repeat ?? 0}
                onChange={(e) => patch({ repeat: +e.target.value })}
              >
                <option value="0">Never</option>
                <option value="1">Daily</option>
                <option value="7">Weekly</option>
                <option value="14">Every two weeks</option>
              </select>
            </label>
          </div>
          {row.repeat ? (
            <p>
              Creates one new draft when Board opens on or after{" "}
              {row.next ?? nextDate(toLocalDueDate(new Date()), row.repeat)}.
              Never auto-runs.
            </p>
          ) : null}
          <details>
            <summary>
              Parent & dependencies · {row.depends?.length ?? 0} blockers
            </summary>
            <label>
              Parent
              <select
                value={row.parent ?? ""}
                onChange={(e) => patch({ parent: e.target.value || undefined })}
              >
                <option value="">None</option>
                {related.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
            {related.map((t) => (
              <label className="check" key={t.id}>
                <input
                  type="checkbox"
                  checked={row.depends?.includes(t.id) ?? false}
                  onChange={(e) =>
                    patch({
                      depends: e.target.checked
                        ? [...(row.depends ?? []), t.id]
                        : row.depends?.filter((i) => i !== t.id),
                    })
                  }
                />
                Wait for {t.title}
              </label>
            ))}
            {row.depends
              ?.filter((dep) => !related.some((t) => t.id === dep))
              .map((dep) => (
                <button
                  key={dep}
                  onClick={() =>
                    patch({ depends: row.depends?.filter((d) => d !== dep) })
                  }
                >
                  Remove missing dependency
                </button>
              ))}
          </details>
          {!done && !meta.crewTask && (
            <section>
              <strong>Execution</strong>
              <div className="fields">
                <label>
                  Target
                  <select
                    disabled={busy}
                    value={target}
                    onChange={(e) => {
                      setTarget(e.target.value);
                      patch({ crew: undefined });
                    }}
                  >
                    <option value="">New agent chat</option>
                    {target && !selected && (
                      <option value={target}>Linked chat unavailable</option>
                    )}
                    {candidates.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} · {HARNESS_TITLE[s.harness]}
                      </option>
                    ))}
                  </select>
                </label>
                {!target && !task?.threadId && (
                  <label>
                    Assign to
                    <select
                      value={row.crew ?? ""}
                      onChange={(e) =>
                        patch({ crew: e.target.value || undefined })
                      }
                    >
                      <option value="">AI agent</option>
                      {crew.profiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} · Crew
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {!target && !row.crew && (
                  <>
                    <label>
                      Agent
                      <select
                        value={harness}
                        onChange={(e) => {
                          const h = e.target.value as HarnessId;
                          patch({ harness: h, model: preferredModelId(h) });
                        }}
                      >
                        {HARNESSES.filter(
                          (h) =>
                            showProviderInModelPicker(h) &&
                            !isProviderHidden(project, h),
                        ).map((h) => (
                          <option key={h} value={h}>
                            {HARNESS_TITLE[h]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Model
                      <select
                        value={model}
                        onChange={(e) => patch({ model: e.target.value })}
                      >
                        {!modelsFor(harness).some((m) => m.id === model) && (
                          <option value={model}>{model}</option>
                        )}
                        {modelsFor(harness).map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}
                {!row.crew && (
                  <label>
                    Spend threshold (USD)
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="No limit"
                      value={row.budget ?? ""}
                      onChange={(e) =>
                        patch({
                          budget:
                            +e.target.value > 0 ? +e.target.value : undefined,
                        })
                      }
                    />
                  </label>
                )}
              </div>
              {!row.crew && (
                <>
                  {!target && (
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!!row.isolated}
                        onChange={(e) => patch({ isolated: e.target.checked })}
                      />
                      New isolated Git worktree from HEAD
                    </label>
                  )}
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!!row.plan}
                      onChange={(e) => patch({ plan: e.target.checked })}
                    />
                    Plan first
                  </label>
                  {target && (
                    <label>
                      Follow-up or requested changes
                      <textarea
                        rows={2}
                        value={feedback}
                        onChange={(e) => setFeedback(e.target.value)}
                        placeholder="Leave blank to send task instructions"
                      />
                    </label>
                  )}
                  <p>
                    Threshold blocks new Board runs at reported spend. It cannot
                    cap an active run or unreported charges.
                  </p>
                </>
              )}
            </section>
          )}
          <div className="line">
            <button
              disabled={!title.trim()}
              onClick={() =>
                void perform(async () => {
                  await save();
                  close();
                })
              }
            >
              {creating ? "Save draft" : "Save task"}
            </button>
            {!busy && !done && !meta.crewTask && !meta.archived && (
              <>
                {!target && !task?.threadId && (
                  <button
                    disabled={!isLocalProject(project)}
                    onClick={() =>
                      void perform(async () => {
                        await save({ lane: "ready", queued: !row.queued });
                        close();
                      })
                    }
                  >
                    {row.queued ? "Dequeue" : "Add to queue"}
                  </button>
                )}
                {target && target !== task?.threadId && selected && (
                  <button
                    onClick={() =>
                      void perform(async () => {
                        await save({ queued: false });
                        await updateTodo({ id, threadId: target });
                        close();
                      })
                    }
                  >
                    Link only
                  </button>
                )}
                <button
                  className="primary"
                  disabled={
                    !title.trim() ||
                    !sameProjectPath(project, props.cwd) ||
                    !isLocalProject(project)
                  }
                  onClick={() => void perform(launch)}
                >
                  {row.crew
                    ? "Assign to Crew"
                    : feedback.trim()
                      ? "Send changes"
                      : card?.flags.includes("failed")
                        ? "Retry"
                        : "Run with AI"}
                </button>
              </>
            )}
            {task && (
              <button
                disabled={
                  busy ||
                  !!children.length ||
                  todos.some((t) => items[keyOf(t.id)]?.depends?.includes(id))
                }
                onClick={() => setConfirm("delete")}
              >
                Delete
              </button>
            )}
          </div>
        </fieldset>
      )}
    </>
  );
}
