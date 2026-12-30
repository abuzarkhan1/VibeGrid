import { useState } from "react";
import { githubRepo, listGithubWorkItems } from "../../inbox/model/githubTasks";
import {
  listJiraIssues,
  listJiraProjects,
  jiraProjectIdsForFetch,
  loadHiddenJiraProjectIds,
} from "../../inbox/model/jira";
import { isLocalProject } from "../../projects/model/recents";
import type { Session } from "../../sessions/model/session";
import { newTodoId, toLocalDueDate, type Todo } from "../../todos/model/todo";
import { createTodo } from "../../todos/model/todoStore";
import type { BoardCard } from "../model/board";
import { patchItem, savePreferences } from "../model/boardStore";
import {
  keyOf,
  taskUsage,
  type Preferences,
  type Metadata,
} from "../model/workflow";

type Props = {
  cwd: string;
  scope: string;
  prefs: Preferences;
  cards: BoardCard[];
  items: Metadata;
  sessions: Session[];
  todos: readonly Todo[];
  projects: string[];
  show: (key: string) => void;
};
export function BoardTools({
  cwd,
  scope,
  prefs,
  cards,
  items,
  sessions,
  todos,
  show,
}: Props) {
  const [name, setName] = useState("");
  const [lane, setLane] = useState("");
  const [error, setError] = useState("");
  const [issues, setIssues] =
    useState<{ title: string; url: string; labels: { name: string }[] }[]>();
  const [working, setWorking] = useState(false);
  const saved = prefs.saved ?? [],
    lanes = prefs.lanes ?? [];
  const save = (value: Preferences) => savePreferences(scope, value);
  const filters = prefs.filters ?? {};
  const today = toLocalDueDate(new Date());
  const selected = todos.filter((t) => cards.some((c) => c.todoId === t.id));
  const usage = taskUsage(
    sessions,
    cards.flatMap((c) => [
      ...(c.sessionId ? [c.sessionId] : []),
      ...(c.todoId ? (items[keyOf(c.todoId)]?.previous ?? []) : []),
    ]),
  );
  const due = selected
    .filter((t) => t.dueDate && !t.completedAt)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  async function action(fn: () => Promise<void>) {
    setWorking(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setWorking(false);
    }
  }
  async function load(provider: string) {
    setIssues(undefined);
    if (provider === "GitHub") {
      const repo = await githubRepo(cwd);
      if (!repo) throw new Error("Connect this repository to GitHub first.");
      setIssues(
        await listGithubWorkItems(cwd, repo, {
          kind: "issue",
          assignedToMe: false,
          state: "open",
          search: "",
        }),
      );
    } else {
      const ids = jiraProjectIdsForFetch(
        await listJiraProjects(),
        loadHiddenJiraProjectIds(),
      );
      setIssues(
        ids?.length === 0
          ? []
          : await listJiraIssues({
              assignedToMe: true,
              state: "open",
              projectIds: ids ?? [],
              limit: 50,
            }),
      );
    }
  }
  return (
    <>
      <section>
        <strong>
          Project overview · {scope === "*" ? "All projects" : cwd}
        </strong>
        <div className="metrics">
          {[
            ["Tasks", selected.length],
            ["Accepted", selected.filter((t) => t.completedAt).length],
            ["Failed", cards.filter((c) => c.flags.includes("failed")).length],
            ["Overdue", due.filter((t) => t.dueDate! < today).length],
            [
              "I/O tokens",
              usage.reported ? usage.tokens.toLocaleString() : "—",
            ],
            ["Spend", usage.priced ? "$" + usage.cost.toFixed(3) : "—"],
          ].map(([k, v]) => (
            <span key={k}>
              {k}
              <strong>{v}</strong>
            </span>
          ))}
        </div>
        <p>
          Usage sums reported metrics from loaded chats once per session. Shared
          chat history may include other work.
        </p>
        <details>
          <summary>Upcoming & overdue · {due.length}</summary>
          {due.map((t) => (
            <button key={t.id} onClick={() => show(keyOf(t.id))}>
              {t.dueDate} · {t.title}
            </button>
          ))}
        </details>
        <button onClick={() => show("queue")}>
          Execution queue · limit {prefs.limit ?? 2}
        </button>
      </section>
      <section>
        <strong>Saved views</strong>
        <label>
          Filter by label
          <input
            value={filters.label ?? ""}
            onChange={(e) =>
              save({ filters: { ...filters, label: e.target.value } })
            }
          />
        </label>
        <div className="line">
          <input
            aria-label="View name"
            placeholder="View name"
            maxLength={48}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button
            disabled={!name.trim()}
            onClick={() => {
              save({
                saved: [
                  ...saved.filter((v) => v.name !== name.trim()),
                  { name: name.trim(), filters },
                ],
              });
              setName("");
            }}
          >
            Save current filters
          </button>
          <button onClick={() => save({ filters: {} })}>Reset filters</button>
        </div>
        {saved.map((view) => (
          <div className="line" key={view.name}>
            <button
              onClick={() => {
                save({ filters: view.filters });
                show("");
              }}
            >
              {view.name}
            </button>
            <button
              onClick={() => save({ saved: saved.filter((v) => v !== view) })}
            >
              Remove
            </button>
          </div>
        ))}
      </section>
      <section>
        <strong>Planning columns</strong>
        <p>
          Custom columns organize unstarted work. Running and Review follow
          actual execution.
        </p>
        <div className="line">
          <input
            aria-label="Column name"
            placeholder="e.g. Design"
            maxLength={36}
            value={lane}
            onChange={(e) => setLane(e.target.value)}
          />
          <button
            disabled={
              !lane.trim() ||
              [
                ...lanes,
                "Draft",
                "Ready",
                "Backlog",
                "In progress",
                "Review",
                "Completed",
              ].some((l) => l.toLowerCase() === lane.trim().toLowerCase())
            }
            onClick={() => {
              save({ lanes: [...lanes, lane.trim()] });
              setLane("");
            }}
          >
            Add column
          </button>
        </div>
        {lanes.map((value) => (
          <div className="line" key={value}>
            {value}
            <button
              onClick={() =>
                save({
                  lanes: lanes.filter((v) => v !== value),
                  filters: { ...filters, status: "all" },
                  saved: saved.map((v) => ({
                    ...v,
                    filters: {
                      ...v.filters,
                      status:
                        v.filters.status === "custom:" + value
                          ? "all"
                          : v.filters.status,
                    },
                  })),
                })
              }
            >
              Remove column
            </button>
          </div>
        ))}
      </section>
      <section>
        <strong>Import issues as drafts</strong>
        <p>
          Uses connected accounts. Only the issue title, labels and link are
          copied into {cwd}. Updates stay local.
        </p>
        <div className="line">
          {["GitHub", "Jira"].map((provider) => (
            <button
              disabled={working || !isLocalProject(cwd)}
              key={provider}
              onClick={() => void action(() => load(provider))}
            >
              {provider === "GitHub" ? "Open GitHub issues" : "My Jira issues"}
            </button>
          ))}
        </div>
        {working && <p>Working…</p>}
        {error && <p role="alert">{error}</p>}
        {issues?.length === 0 && <p>No matching issues.</p>}
        {issues?.map((issue) => {
          const prior = todos.find(
            (t) =>
              t.projectId === cwd && items[keyOf(t.id)]?.source === issue.url,
          );
          return (
            <button
              key={issue.url}
              disabled={working}
              onClick={() =>
                void action(async () => {
                  if (prior) {
                    show(keyOf(prior.id));
                    return;
                  }
                  const t = await createTodo({
                    id: newTodoId(),
                    title: issue.title,
                    notes: issue.url,
                    projectId: cwd,
                    dueDate: null,
                    priority: "none",
                  });
                  patchItem(keyOf(t.id), {
                    source: issue.url,
                    labels: issue.labels.map((l) => l.name).join(", "),
                  });
                  show(keyOf(t.id));
                })
              }
            >
              {prior ? "Open" : "Import"} · {issue.title}
            </button>
          );
        })}
      </section>
    </>
  );
}
