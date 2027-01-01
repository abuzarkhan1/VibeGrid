import { orchestrationTaskDone, orchestrationTaskLabel } from "../../orchestration/model/orchestrationSummary";
import { HARNESS_TITLE } from "../../sessions/model/session";
import type { NeedsYouKind } from "../../sessions/model/needsYou";
import { formatInteger } from "../../../shared/lib/numbers";
import type { HubSummary } from "../model/hubSummary";

export type HubViewProps = {
  summaries: readonly HubSummary[];
  onOpenProject: (path: string) => void;
  onOpenSession: (sessionId: string) => void;
};

const PANEL = "min-w-0 rounded-lg border border-stroke bg-content/3";
const PANEL_HEADING =
  "flex h-7 items-center gap-2 border-b border-stroke px-2 text-ui-2xs font-medium uppercase tracking-[0.08em] text-content-muted";
const ROW_BUTTON =
  "flex h-6 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-ui-xs text-content/75 transition-colors duration-150 ease-out hover:bg-content/8 hover:text-content focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring";
const EMPTY_ROW = "flex h-6 items-center px-1.5 text-ui-xs text-content-muted";

const SESSION_STATUS_LABEL: Record<
  HubSummary["sessions"][number]["status"],
  string
> = {
  working: "Working",
  waiting: "Waiting",
  failed: "Failed",
  interrupted: "Interrupted",
  idle: "Idle",
};
const SESSION_STATUS_CLASS: Record<
  HubSummary["sessions"][number]["status"],
  string
> = {
  working: "bg-state-working",
  waiting: "bg-state-waiting-fg",
  failed: "bg-state-danger",
  interrupted: "bg-content/45",
  idle: "bg-content/25",
};
const GOAL_STATE_LABEL: Record<HubSummary["goals"][number]["state"], string> = {
  active: "Active",
  paused: "Paused",
  achieved: "Achieved",
  blocked: "Blocked",
};
const GOAL_STATE_CLASS: Record<HubSummary["goals"][number]["state"], string> = {
  active: "text-state-working",
  paused: "text-content-muted",
  achieved: "text-state-done",
  blocked: "text-state-danger",
};
const ATTENTION_LABEL: Record<NeedsYouKind, string> = {
  approval: "Approval",
  input: "Input",
  plan: "Plan",
  failed: "Failed",
  unread: "Unread",
};
const ATTENTION_CLASS: Record<NeedsYouKind, string> = {
  approval: "text-state-waiting-fg",
  input: "text-state-waiting-fg",
  plan: "text-state-working",
  failed: "text-state-danger",
  unread: "text-content-muted",
};

export function HubView({
  summaries,
  onOpenProject,
  onOpenSession,
}: HubViewProps) {
  return (
    <div
      role="region"
      aria-label="Cockpit"
      data-app-hubs
      className="flex min-h-0 min-w-0 flex-1 flex-col text-content"
    >
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-stroke px-3">
        <h1 className="min-w-0 flex-1 truncate text-ui font-medium text-content">
          Cockpit
        </h1>
        <span className="shrink-0 text-ui-2xs tabular-nums text-content-muted">
          {formatInteger(summaries.length)}{" "}
          {summaries.length === 1 ? "group" : "groups"}
        </span>
      </header>
      {summaries.length === 0 ? (
        <div
          data-hub-empty
          className="flex flex-1 items-center justify-center text-ui-xs text-content-muted"
        >
          No groups
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-5xl flex-col">
            {summaries.map((summary) => (
              <HubSummaryView
                key={summary.id}
                summary={summary}
                onOpenProject={onOpenProject}
                onOpenSession={onOpenSession}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

type HubSectionProps = Omit<HubViewProps, "summaries"> & {
  summary: HubSummary;
};

function HubSummaryView({
  summary,
  onOpenProject,
  onOpenSession,
}: HubSectionProps) {
  const projectNames = new Map(
    summary.projects.map((project) => [project.path, project.name]),
  );
  const sessionTitles = new Map(
    summary.sessions.map((session) => [session.id, session.title]),
  );
  const workers = new Map<
    string,
    {
      task: HubSummary["orchestration"][number]["tasks"][number];
      leadId: string;
    }
  >();
  for (const run of summary.orchestration) {
    for (const task of run.tasks) {
      if (!workers.has(task.sessionId))
        workers.set(task.sessionId, { task, leadId: run.leadId });
    }
  }
  const headingId = `hub-${summary.id}-heading`;

  return (
    <section
      data-hub-id={summary.id}
      aria-labelledby={headingId}
      className="border-b border-stroke"
    >
      <header className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1.5">
        <h2
          id={headingId}
          className="min-w-24 flex-1 truncate text-ui-sm font-medium text-content"
        >
          {summary.name}
        </h2>
        <dl className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ui-2xs text-content-muted">
          <Metric
            label="Projects"
            name="projects"
            value={formatInteger(summary.projects.length)}
          />
          <Metric
            label="Active"
            name="active"
            value={formatInteger(summary.activeSessionCount)}
          />
          <Metric
            label="Agents"
            name="agents"
            value={formatInteger(summary.agentCount)}
          />
          <Metric
            label="Workers"
            name="workers"
            value={formatInteger(summary.orchestrationWorkerCount)}
          />
          <Metric
            label="Attention"
            name="attention"
            value={formatInteger(summary.attention.length)}
          />
          <Metric
            label="Activity"
            name="activity"
            value={summary.lastActivityLabel || "No activity"}
          />
        </dl>
      </header>

      <div className="grid items-start gap-3 px-3 pb-3 xl:grid-cols-[minmax(0,1.15fr)_minmax(18rem,0.85fr)]">
        <div className="grid min-w-0 gap-3">
          <Panel title="Projects" count={summary.projects.length}>
            {summary.projects.length === 0 ? (
              <div data-hub-projects-empty className={EMPTY_ROW}>
                No projects
              </div>
            ) : (
              summary.projects.map((project) => (
                <button
                  key={project.path}
                  type="button"
                  data-hub-project={project.path}
                  aria-label={`Open project ${project.name}`}
                  title={project.path}
                  className={ROW_BUTTON}
                  onClick={() => onOpenProject(project.path)}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {project.name}
                  </span>
                  <span className="shrink-0 tabular-nums text-content-muted">
                    {formatInteger(project.sessionCount)}{" "}
                    {project.sessionCount === 1 ? "session" : "sessions"}
                  </span>
                </button>
              ))
            )}
          </Panel>

          <Panel title="Sessions" count={summary.sessions.length}>
            {summary.sessions.length === 0 ? (
              <div data-hub-sessions-empty className={EMPTY_ROW}>
                No sessions
              </div>
            ) : (
              summary.sessions.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  data-hub-session={session.id}
                  aria-label={`Open session ${session.title}`}
                  title={`${session.title} · ${projectNames.get(session.projectPath) ?? session.projectPath}`}
                  className={ROW_BUTTON}
                  onClick={() => onOpenSession(session.id)}
                >
                  <span
                    aria-hidden
                    className={`size-1.5 shrink-0 rounded-full ${SESSION_STATUS_CLASS[session.status]}`}
                  />
                  <span className="min-w-0 flex-1 truncate">
                    {session.title}
                  </span>
                  <span className="shrink-0 text-content-muted">
                    {projectNames.get(session.projectPath) ??
                      session.projectPath}
                  </span>
                  <span className="w-14 shrink-0 text-right text-content-muted">
                    {SESSION_STATUS_LABEL[session.status]}
                  </span>
                </button>
              ))
            )}
          </Panel>

          <Panel title="Goals" count={summary.goals.length}>
            {summary.goals.length === 0 ? (
              <div className={EMPTY_ROW}>No goals</div>
            ) : (
              <>
                <div
                  data-hub-goal-counts
                  className="flex h-6 flex-wrap items-center gap-x-2 px-1.5 text-ui-2xs tabular-nums text-content-muted"
                >
                  {`${summary.goalCounts.active} active · ${summary.goalCounts.paused} paused · ${summary.goalCounts.achieved} achieved · ${summary.goalCounts.blocked} blocked`}
                </div>
                {summary.goals.map((goal) => (
                  <button
                    key={goal.sessionId}
                    type="button"
                    data-hub-goal={goal.sessionId}
                    aria-label={`Open goal for ${goal.title}`}
                    title={goal.goal}
                    className={ROW_BUTTON}
                    onClick={() => onOpenSession(goal.sessionId)}
                  >
                    <span className="min-w-0 flex-1 truncate">{goal.goal}</span>
                    <span
                      className={`shrink-0 ${GOAL_STATE_CLASS[goal.state]}`}
                    >
                      {GOAL_STATE_LABEL[goal.state]}
                    </span>
                  </button>
                ))}
              </>
            )}
          </Panel>
        </div>

        <div className="grid min-w-0 gap-3">
          <Panel title="Coordination" count={summary.agentCount}>
            {summary.liveAgents.length === 0 &&
            summary.orchestration.length === 0 ? (
              <div className={EMPTY_ROW}>No agents</div>
            ) : (
              <>
                {summary.liveAgents.length > 0 ? (
                  <div className="border-b border-stroke">
                    <div className="flex h-6 items-center px-1.5 text-ui-2xs uppercase tracking-[0.08em] text-content-muted">
                      Live
                    </div>
                    {summary.liveAgents.map((agent) => (
                      <button
                        key={agent.id}
                        type="button"
                        data-hub-live-agent={agent.id}
                        aria-label={`Open live agent ${agent.title}`}
                        title={`${agent.title} · ${HARNESS_TITLE[agent.harness]} · ${agent.activity}`}
                        className={ROW_BUTTON}
                        onClick={() => onOpenSession(agent.id)}
                      >
                        <span
                          aria-hidden
                          className={`size-1.5 shrink-0 rounded-full ${
                            agent.needsApproval
                              ? "bg-state-waiting-fg"
                              : agent.done
                                ? "bg-state-done"
                                : "bg-state-working"
                          }`}
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {agent.title}
                        </span>
                        <span className="max-w-40 shrink-0 truncate text-content-muted">
                          {agent.activity}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {summary.orchestration.length > 0 ? (
                  <div className="border-b border-stroke">
                    <div className="flex h-6 items-center px-1.5 text-ui-2xs uppercase tracking-[0.08em] text-content-muted">
                      Runs
                    </div>
                    {summary.orchestration.map((run) => (
                      <div
                        key={run.leadId}
                        data-hub-orchestration-run={run.leadId}
                        className="flex h-6 min-w-0 items-center gap-2 px-1.5 text-ui-xs text-content/75"
                      >
                        <span className="min-w-0 flex-1 truncate">
                          {sessionTitles.get(run.leadId) ?? run.leadId}
                        </span>
                        <span
                          data-hub-run-status
                          className="shrink-0 text-content-muted"
                        >
                          {run.status}
                        </span>
                        <span className="shrink-0 text-content-muted">
                          {run.live ? "Live" : "Saved"}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : null}
                {workers.size > 0 ? (
                  <div>
                    <div className="flex h-6 items-center px-1.5 text-ui-2xs uppercase tracking-[0.08em] text-content-muted">
                      Workers
                    </div>
                    {[...workers.values()].map(({ task, leadId }) => {
                      const run = summary.orchestration.find(
                        (entry) => entry.leadId === leadId,
                      )!;
                      const label = orchestrationTaskLabel(task, run);
                      return (
                        <button
                          key={task.sessionId}
                          type="button"
                          data-hub-worker={task.sessionId}
                          aria-label={`Open worker ${task.title}`}
                          title={`${task.title} · ${HARNESS_TITLE[task.harness]} · ${task.model} · ${label}`}
                          className={ROW_BUTTON}
                          onClick={() => onOpenSession(task.sessionId)}
                        >
                          <span
                            aria-hidden
                            className={`size-1.5 shrink-0 rounded-full ${
                              task.needsInput || task.status === "blocked"
                                ? "bg-state-waiting-fg"
                                : task.status === "failed"
                                  ? "bg-state-danger"
                                  : orchestrationTaskDone(task)
                                    ? "bg-state-done"
                                    : task.status === "running"
                                      ? "bg-state-working"
                                      : "bg-content/25"
                            }`}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {task.title}
                          </span>
                          <span className="shrink-0 text-content-muted">
                            {label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </>
            )}
          </Panel>

          <Panel title="Attention" count={summary.attention.length}>
            {summary.attention.length === 0 ? (
              <div className={EMPTY_ROW}>Nothing needs you</div>
            ) : (
              summary.attention.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  data-hub-attention={item.sessionId}
                  aria-label={`Open ${ATTENTION_LABEL[item.kind].toLowerCase()} for ${item.title}`}
                  title={item.detail}
                  className={ROW_BUTTON}
                  onClick={() => onOpenSession(item.sessionId)}
                >
                  <span
                    className={`w-14 shrink-0 ${ATTENTION_CLASS[item.kind]}`}
                  >
                    {ATTENTION_LABEL[item.kind]}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.title}</span>
                  <span className="max-w-40 shrink-0 truncate text-content-muted">
                    {item.detail}
                  </span>
                </button>
              ))
            )}
          </Panel>

          <Panel title="Worktrees">
            <div
              data-hub-worktrees
              className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1 text-ui-2xs tabular-nums text-content-muted"
            >
              {summary.worktrees.available ? (
                <>
                  <span>{formatInteger(summary.worktrees.total)} total</span>
                  <span>
                    {formatInteger(summary.worktrees.healthy)} healthy
                  </span>
                  <span>{formatInteger(summary.worktrees.dirty)} dirty</span>
                  <span>
                    {formatInteger(summary.worktrees.missing)} missing
                  </span>
                  <span>
                    {formatInteger(summary.worktrees.prunable)} prunable
                  </span>
                  <span>{formatInteger(summary.worktrees.locked)} locked</span>
                  <span>
                    {formatInteger(summary.worktrees.unpushed)} unpushed
                  </span>
                </>
              ) : (
                <span>Unavailable</span>
              )}
            </div>
          </Panel>
        </div>
      </div>
    </section>
  );
}

function Metric({
  label,
  name,
  value,
}: {
  label: string;
  name: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-1">
      <dt>{label}</dt>
      <dd data-hub-metric={name} className="tabular-nums text-content/75">
        {value}
      </dd>
    </div>
  );
}

function Panel({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <section className={PANEL}>
      <h3 className={PANEL_HEADING}>
        <span className="min-w-0 flex-1">{title}</span>
        {count == null ? null : (
          <span className="shrink-0 tabular-nums text-content-muted">
            {formatInteger(count)}
          </span>
        )}
      </h3>
      <div className="p-1">{children}</div>
    </section>
  );
}
