import { trackFeatureAction } from "../../telemetry/telemetry";
import {ScrollEdges} from "./CrewMotionKit";
import { useEffect, useMemo, useState } from "react";
import {
  memoryKey,
  readMeta,
  updateMeta,
  projectKey,
  readProjectMemory,
} from "../model/crewMemory";
import { openUrl } from "@tauri-apps/plugin-opener";
import "../styles/teammates.css";
import {
  ChevronDown,
  ExternalLink,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from "../../../shared/ui/icons";
import { Mascot } from "../kit/Mascot";
import type { Session } from "../../sessions/model/session";
import type { TeammateProfile } from "../model/types";
import { useTeammatesState } from "../model/teammatesStore";
import { writeTeammateMemory } from "../model/teammatesActions";
import {
  appendMemoryBullet,
  parseMemoryBullets,
  readSharedCrewMemoryStrict,
  removeMemoryBullet,
  writeSharedCrewMemory,
} from "../model/memoryEntries";
import {
  evaluateBudgetStatus,
  formatDurationCompact,
  formatUsd,
  loadTeammateUsageSummaries,
  type TeammateUsageSummary,
} from "../model/teammateSpend";
import { openEditTeammateDialog, openTeammateUi } from "../model/teammateUiBus";
import { handoffStateLabel } from "../model/teammateThread.logic";
import { taskStateChip } from "./TaskCard";
import {
  extractLibraryItems,
  faviconUrl,
  filterLibraryItems,
  groupTasksByAge,
  handoffsForTeammate,
  watchRunsForTeammate,
  watchesForTeammate,
  type LibraryFilter,
  type LibrarySort,
} from "../model/infoPanel.logic";

function formatDayTime(at: number): string {
  return new Date(at).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function Favicon({ url }: { readonly url: string }) {
  const [failed, setFailed] = useState(false);
  const src = faviconUrl(url);
  let letter = "W";
  try {
    letter = new URL(url).hostname.charAt(0).toUpperCase() || "W";
  } catch {
    letter = url.charAt(0).toUpperCase() || "W";
  }
  return (
    <span className="tm-lib-favicon relative grid place-items-center overflow-hidden">
      <span className="text-[11px] font-semibold text-content-muted">
        {letter}
      </span>
      {!failed && src ? (
        <img
          src={src}
          alt=""
          className="absolute inset-0 size-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : null}
    </span>
  );
}

export function TeammateInfoPanel({
  initialTab,
  profile,
  session,
  onClose,
  onOpenTask,
  onJumpToMessage,
  onOpenArtifact,
}: {
  readonly initialTab?: "activity" | "memory";
  readonly profile: TeammateProfile;
  readonly session: Session;
  readonly onClose: () => void;
  readonly onOpenTask: (taskId: string) => void;
  readonly onJumpToMessage: (blockId: string) => void;
  readonly onOpenArtifact?:
    ((sessionId: string, artifactId: string) => void) | undefined;
}) {
  const state = useTeammatesState();
  const [tab, setTab] = useState<"activity" | "memory" | "library">(
    initialTab ?? "activity",
  );
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [sort, setSort] = useState<LibrarySort>("newest");
  const [memoryScope, setMemoryScope] = useState<"own" | "shared" | "project">(
    "own",
  );
  const [memorySearch, setMemorySearch] = useState("");
  const [memoryDraft, setMemoryDraft] = useState("");
  const [sharedMemory, setSharedMemory] = useState("");
  const [projectDoc, setProjectDoc] = useState(() =>
    readProjectMemory(session.cwd),
  );
  const [memoryError, setMemoryError] = useState("");
  const [version, render] = useState(0);
  const [editing, setEditing] = useState("");
  const scopeKey =
    memoryScope === "own"
      ? profile.id
      : memoryScope === "project"
        ? projectKey(session.cwd)
        : "shared";
  useEffect(() => {
    setProjectDoc(readProjectMemory(session.cwd));
  }, [session.cwd]);
  useEffect(() => {
    setEditing("");
    setMemoryDraft("");
    setMemoryError("");
  }, [scopeKey]);
  const [memoryBusy, setMemoryBusy] = useState(false);
  const [usageSummary, setUsageSummary] = useState<TeammateUsageSummary | null>(
    null,
  );

  useEffect(() => {
    let cancelled = false;
    void loadTeammateUsageSummaries(profile.id).then((rows) => {
      if (!cancelled) setUsageSummary(rows[0] ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [profile.id, state.lastEventAt]);

  useEffect(() => {
    if (tab !== "memory") return;
    let cancelled = false;
    void readSharedCrewMemoryStrict()
      .then((text) => {
        if (!cancelled) setSharedMemory(text);
      })
      .catch((e) => {
        if (!cancelled && memoryScope === "shared") setMemoryError(String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [tab, memoryScope]);

  const activeMemoryRaw =
    memoryScope === "project"
      ? projectDoc
      : memoryScope === "own"
        ? (profile.memory ?? "")
        : sharedMemory;
  const memoryEntries = useMemo(() => {
    const all = parseMemoryBullets(activeMemoryRaw).sort(
      (a, b) =>
        Number(!!readMeta(memoryKey(scopeKey, b.text)).pinned) -
        Number(!!readMeta(memoryKey(scopeKey, a.text)).pinned),
    );
    const needle = memorySearch.trim().toLowerCase();
    return needle
      ? all.filter((e) => e.text.toLowerCase().includes(needle))
      : all;
  }, [activeMemoryRaw, memorySearch, scopeKey, version]);

  const saveMemoryDoc = async (
    nextDoc: string,
    action: "memory_saved" | "memory_deleted" = "memory_saved",
  ) => {
    setMemoryBusy(true);
    setMemoryError("");
    try {
      if (memoryScope === "project") {
        localStorage.setItem(scopeKey, nextDoc);
        setProjectDoc(nextDoc);
        trackFeatureAction("memory", action);
      } else if (memoryScope === "own") {
        await writeTeammateMemory(profile.id, nextDoc, null, action);
      } else {
        const latest = await readSharedCrewMemoryStrict();
        if (latest !== sharedMemory) {
          setSharedMemory(latest);
          throw new Error(
            "Team memory changed. Review the latest notes and retry.",
          );
        }
        await writeSharedCrewMemory(nextDoc, action);
        setSharedMemory(nextDoc);
      }
      return true;
    } catch (error) {
      setMemoryError(String(error));
      return false;
    } finally {
      setMemoryBusy(false);
    }
  };

  const ownTasks = useMemo(
    () => state.tasks.filter((t) => t.teammateId === profile.id),
    [state.tasks, profile.id],
  );
  const taskGroups = useMemo(() => groupTasksByAge(ownTasks), [ownTasks]);
  const watches = useMemo(
    () => watchesForTeammate(state.watches, profile.id),
    [state.watches, profile.id],
  );
  const watchRuns = useMemo(
    () => watchRunsForTeammate(state.watches, profile.id),
    [state.watches, profile.id],
  );
  const handoffs = useMemo(
    () => handoffsForTeammate(state.delegations, profile.id),
    [state.delegations, profile.id],
  );
  const namesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of state.profiles) map.set(p.id, p.name);
    return map;
  }, [state.profiles]);

  const libraryItems = useMemo(
    () => extractLibraryItems(session.blocks),
    [session.blocks],
  );
  const visibleLibrary = useMemo(
    () => filterLibraryItems(libraryItems, { query, filter, sort }),
    [libraryItems, query, filter, sort],
  );

  const renderTaskRow = (taskId: string) => {
    const task = ownTasks.find((t) => t.taskId === taskId);
    if (!task) return null;
    const chip = taskStateChip(task.state);
    return (
      <li key={task.taskId}>
        <button
          type="button"
          className="tm-lib-item flex w-full items-center gap-2 text-left"
          data-task-row={task.taskId}
          onClick={() => onOpenTask(task.taskId)}
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] text-content">
              {task.title}
            </span>
            <span className="block text-[11px] text-content-muted">
              {formatDayTime(task.updatedAt)}
            </span>
          </span>
          <span className={chip.className}>{chip.label}</span>
        </button>
      </li>
    );
  };

  return (
    <aside className="tm-info-panel" aria-label={`${profile.name} details`}>
      <div className="tm-info-panel__top">
        <button
          type="button"
          className="tm-icon-btn"
          title={`Edit ${profile.name}`}
          aria-label={`Edit ${profile.name}`}
          onClick={() => {
            openEditTeammateDialog(profile.id);
            onClose();
          }}
        >
          <Settings className="size-4" />
        </button>
        <span className="flex-1 text-center text-[12px] font-medium text-content-muted">
          Details
        </span>
        <button
          type="button"
          className="tm-icon-btn"
          title="Close details"
          aria-label="Close details"
          onClick={onClose}
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="tm-info-panel__hero">
        <Mascot
          shape={profile.mascot.shape}
          color={profile.mascot.color}
          size={88}
          mood={
            profile.status === "working"
              ? "working"
              : profile.status === "waiting"
                ? "waiting"
                : profile.status === "paused"
                  ? "paused"
                  : "idle"
          }
          seed={profile.id}
          main={profile.kind === "main"}
        />
        <div className="tm-info-panel__name">{profile.name}</div>
        {profile.role ? (
          <div className="tm-info-panel__role">{profile.role}</div>
        ) : null}
      </div>

      <div className="px-3.5 pb-2.5">
        <div
          className="tm-info-panel__switch"
          role="group"
          aria-label="Details view"
        >
          <button
            type="button"
            aria-pressed={tab === "activity"}
            onClick={() => setTab("activity")}
          >
            Activity
          </button>
          <button
            type="button"
            aria-pressed={tab === "memory"}
            onClick={() => setTab("memory")}
          >
            Memory
          </button>
          <button
            type="button"
            aria-pressed={tab === "library"}
            onClick={() => setTab("library")}
          >
            Library
          </button>
        </div>
      </div>

      <ScrollEdges className="tm-info-panel__body">
        {tab === "memory" ? (
          <div className="space-y-3 pb-6">
            <div
              className="tm-lib-pills"
              role="group"
              aria-label="Memory scope"
            >
              <button
                type="button"
                className="tm-lib-pill"
                aria-pressed={memoryScope === "own"}
                onClick={() => setMemoryScope("own")}
              >
                {profile.name}
              </button>
              <button
                type="button"
                className="tm-lib-pill"
                aria-pressed={memoryScope === "shared"}
                onClick={() => setMemoryScope("shared")}
              >
                Team brain
              </button>
              {session.cwd && session.cwd !== "~" && (
                <button
                  className="tm-lib-pill"
                  type="button"
                  title={session.cwd}
                  aria-pressed={memoryScope === "project"}
                  onClick={() => setMemoryScope("project")}
                >
                  Project
                </button>
              )}
            </div>
            {memoryScope === "project" && (
              <p className="text-xs text-content-muted">
                On this device · {session.cwd}
              </p>
            )}
            {memoryError && <p role="alert">{memoryError}</p>}
            <div className="tm-lib-search">
              <Search className="size-3.5 shrink-0 text-content-muted" />
              <input
                type="search"
                value={memorySearch}
                onChange={(e) => setMemorySearch(e.target.value)}
                placeholder="Filter remembered facts…"
                aria-label="Filter memory"
              />
            </div>
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (!memoryDraft.trim() || memoryBusy) return;
                const next = appendMemoryBullet(
                  editing
                    ? removeMemoryBullet(activeMemoryRaw, editing)
                    : activeMemoryRaw,
                  memoryDraft,
                );
                if (next === activeMemoryRaw) {
                  setEditing("");
                  setMemoryDraft("");
                  return;
                }
                if (
                  editing &&
                  parseMemoryBullets(next).length <
                    parseMemoryBullets(activeMemoryRaw).length
                ) {
                  setMemoryError("This fact already exists.");
                  return;
                }
                const fact = parseMemoryBullets(next).slice(-1)[0];
                void saveMemoryDoc(next, "memory_deleted")
                  .then((ok) => {
                    if (!ok) return;
                    setMemoryDraft("");
                    setEditing("");
                    if (fact) {
                      const before = memoryEntries.find(
                        (item) => item.id === editing,
                      );
                      const oldKey = before && memoryKey(scopeKey, before.text);
                      const key = memoryKey(scopeKey, fact.text);
                      updateMeta(key, {
                        created: Date.now(),
                        source: "Manual",
                        ...(oldKey ? readMeta(oldKey) : {}),
                      });
                      if (oldKey && oldKey !== key)
                        localStorage.removeItem(oldKey);
                      render((n) => n + 1);
                    }
                  })
                  .catch((e) => setMemoryError(String(e)));
              }}
            >
              <input
                className="tm-input flex-1"
                value={memoryDraft}
                onChange={(e) => setMemoryDraft(e.target.value)}
                placeholder={
                  memoryScope === "own"
                    ? `Teach ${profile.name} a fact…`
                    : memoryScope === "project"
                      ? "Add a project convention…"
                      : "Add a shared rule for all teammates…"
                }
                aria-label="Add memory fact"
              />
              <button
                type="submit"
                className="tm-btn tm-btn--sm tm-btn--primary"
                disabled={!memoryDraft.trim() || memoryBusy}
                aria-label="Save memory fact"
              >
                <Plus className="size-3.5" />
              </button>
            </form>
            {editing && (
              <button
                className="tm-btn"
                onClick={() => {
                  setEditing("");
                  setMemoryDraft("");
                }}
              >
                Cancel edit
              </button>
            )}
            {memoryEntries.length === 0 ? (
              <p className="mt-4 text-center text-[12px] text-content-muted">
                {memorySearch
                  ? "No matching memories."
                  : memoryScope === "own"
                    ? "Right-click any message → Remember this, or add a fact above."
                    : memoryScope === "project"
                      ? "Save conventions for this project on this device."
                      : "Shared team conventions are included in Crew context."}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {memoryEntries.map((entry) => (
                  <li
                    key={entry.id}
                    className="group flex items-start gap-2 rounded-xl bg-[var(--tm-mate-bubble)] px-3 py-2 text-[12px] leading-snug text-content"
                  >
                    <div className="min-w-0 flex-1 break-words">
                      <span>{entry.text}</span>
                      {(() => {
                        const key = memoryKey(scopeKey, entry.text),
                          meta = readMeta(key);
                        const update = (
                          patch: Parameters<typeof updateMeta>[1],
                        ) => {
                          try {
                            updateMeta(key, patch);
                            render((n) => n + 1);
                          } catch (e) {
                            setMemoryError(String(e));
                          }
                        };
                        return (
                          <details className="mt-1 text-content-muted">
                            <summary>
                              {meta.pinned ? "Pinned · " : ""}
                              {meta.source || "Saved note"}
                              {meta.created
                                ? " · " +
                                  new Date(meta.created).toLocaleDateString()
                                : ""}
                            </summary>
                            {meta.prepared && (
                              <p>
                                Last prepared for context ·{" "}
                                {new Date(meta.prepared).toLocaleString()}
                              </p>
                            )}
                            <div className="crew-tools">
                              <button
                                disabled={memoryBusy}
                                className="tm-btn tm-btn--sm"
                                onClick={() => {
                                  setEditing(entry.id);
                                  setMemoryDraft(entry.text);
                                }}
                              >
                                Edit
                              </button>
                              <button
                                className="tm-btn tm-btn--sm"
                                onClick={() => update({ pinned: !meta.pinned })}
                              >
                                {meta.pinned ? "Unpin" : "Pin"}
                              </button>
                              {memoryScope !== "shared" && (
                                <button
                                  className="tm-btn tm-btn--sm"
                                  disabled={memoryBusy}
                                  onClick={() => {
                                    setMemoryBusy(true);
                                    void readSharedCrewMemoryStrict()
                                      .then((raw) =>
                                        writeSharedCrewMemory(
                                          appendMemoryBullet(raw, entry.text),
                                        ),
                                      )
                                      .then(() => {
                                        setSharedMemory((raw) =>
                                          appendMemoryBullet(raw, entry.text),
                                        );
                                        updateMeta(
                                          memoryKey("shared", entry.text),
                                          {
                                            source: profile.name,
                                            created: Date.now(),
                                          },
                                        );
                                        setMemoryScope("shared");
                                      })
                                      .catch((e) => setMemoryError(String(e)))
                                      .finally(() => setMemoryBusy(false));
                                  }}
                                >
                                  Share with team
                                </button>
                              )}
                            </div>
                            <label>
                              Include through{" "}
                              <input
                                aria-label="Include through"
                                type="date"
                                value={meta.expires || ""}
                                onChange={(e) =>
                                  update({ expires: e.target.value })
                                }
                              />
                            </label>
                          </details>
                        );
                      })()}
                    </div>
                    <button
                      type="button"
                      className="tm-icon-btn size-6 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                      aria-label="Delete memory"
                      title="Delete memory"
                      disabled={memoryBusy}
                      onClick={() => {
                        const next = removeMemoryBullet(
                          activeMemoryRaw,
                          entry.id,
                        );
                        void saveMemoryDoc(next)
                          .then((ok) => {
                            if (ok) {
                              localStorage.removeItem(
                                memoryKey(scopeKey, entry.text),
                              );
                              if (editing === entry.id) {
                                setEditing("");
                                setMemoryDraft("");
                              }
                            }
                          })
                          .catch((e) => setMemoryError(String(e)));
                      }}
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : tab === "activity" ? (
          <div className="space-y-4 pb-6">
            {usageSummary ? (
              <section className="rounded-xl border border-[var(--tm-border)] bg-[var(--tm-mate-bubble)] p-3">
                <div className="flex items-center justify-between gap-2 text-[11.5px] font-medium text-content">
                  <span>Spend & Insights</span>
                  <span className="tabular-nums text-content-muted">
                    {formatUsd(usageSummary.spentTodayUsd)} today
                    {usageSummary.dailyLimitUsd
                      ? ` / ${formatUsd(usageSummary.dailyLimitUsd)}`
                      : ""}
                  </span>
                </div>
                {usageSummary.dailyLimitUsd ? (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-content/10">
                    <div
                      className={`h-full rounded-full transition-all ${
                        evaluateBudgetStatus(
                          usageSummary.spentTodayUsd,
                          usageSummary.dailyLimitUsd,
                        ).status === "exceeded"
                          ? "bg-[var(--tm-bad)]"
                          : evaluateBudgetStatus(
                                usageSummary.spentTodayUsd,
                                usageSummary.dailyLimitUsd,
                              ).status === "warn"
                            ? "bg-[var(--tm-warning)]"
                            : "bg-[var(--tm-accent-text)]"
                      }`}
                      style={{
                        width: `${Math.min(100, Math.round(evaluateBudgetStatus(usageSummary.spentTodayUsd, usageSummary.dailyLimitUsd).ratio * 100))}%`,
                      }}
                    />
                  </div>
                ) : null}
                <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                  <div>
                    <div className="text-content-muted">Runs</div>
                    <div className="font-semibold tabular-nums text-content">
                      {usageSummary.runsTotal}
                    </div>
                  </div>
                  <div>
                    <div className="text-content-muted">Pass rate</div>
                    <div className="font-semibold tabular-nums text-content">
                      {usageSummary.runsTotal > 0
                        ? `${Math.round((usageSummary.runsSucceeded / usageSummary.runsTotal) * 100)}%`
                        : "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-content-muted">Avg time</div>
                    <div className="font-semibold tabular-nums text-content">
                      {formatDurationCompact(usageSummary.avgDurationMs)}
                    </div>
                  </div>
                </div>
              </section>
            ) : null}
            <section>
              <div className="tm-section-label">Watches</div>
              {watches.length === 0 ? (
                <p className="px-1 py-1.5 text-[12px] text-content-muted">
                  No active watches.
                </p>
              ) : (
                <ul className="space-y-1">
                  {watches.map((watch) => (
                    <li
                      key={watch.watchId}
                      className="rounded-xl px-2 py-1.5 hover:bg-content/5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] text-content">
                          {watch.title}
                        </span>
                        <span
                          className={`tm-chip ${watch.enabled ? "tm-chip--working" : ""}`}
                        >
                          {watch.enabled ? "On" : "Paused"}
                        </span>
                      </div>
                      {watch.nextRunAt && watch.enabled ? (
                        <span className="text-[11px] text-content-muted">
                          Next{" "}
                          {new Date(watch.nextRunAt).toLocaleString(undefined, {
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <div className="tm-section-label">This week</div>
              {taskGroups.thisWeek.length === 0 ? (
                <p className="px-1 py-1 text-[12px] text-content-muted">
                  No tasks this week.
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {taskGroups.thisWeek.map((t) => renderTaskRow(t.taskId))}
                </ul>
              )}
            </section>

            {taskGroups.older.length > 0 ? (
              <section>
                <div className="tm-section-label">Older</div>
                <ul className="space-y-0.5">
                  {taskGroups.older.map((t) => renderTaskRow(t.taskId))}
                </ul>
              </section>
            ) : null}

            <section>
              <div className="tm-section-label">Hand-offs</div>
              {handoffs.length === 0 ? (
                <p className="px-1 py-1 text-[12px] text-content-muted">
                  No hand-offs yet.
                </p>
              ) : (
                <ul className="space-y-1">
                  {handoffs.map((d) => {
                    const peerId =
                      d.fromTeammateId === profile.id
                        ? d.toTeammateId
                        : d.fromTeammateId;
                    const peerName = namesById.get(peerId) ?? "Teammate";
                    const sent = d.fromTeammateId === profile.id;
                    return (
                      <li key={d.delegationId}>
                        <button
                          type="button"
                          className="w-full rounded-xl px-2 py-1.5 text-left hover:bg-content/5"
                          onClick={() => openTeammateUi(peerId)}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-[12.5px] text-content">
                              {sent ? `→ ${peerName}` : `← ${peerName}`}
                            </span>
                            <span className="tm-chip">
                              {handoffStateLabel(d.state)}
                            </span>
                          </div>
                          <p className="line-clamp-2 text-[11.5px] text-content-muted">
                            {d.brief}
                          </p>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section>
              <div className="tm-section-label">Watch runs</div>
              {watchRuns.length === 0 ? (
                <p className="px-1 py-1 text-[12px] text-content-muted">
                  No watch runs yet.
                </p>
              ) : (
                <ul className="space-y-1">
                  {watchRuns.map((w) => (
                    <li key={w.watchId} className="rounded-xl px-2 py-1.5">
                      <div className="text-[12.5px] text-content">
                        {w.title}
                      </div>
                      {w.lastOutcome ? (
                        <p className="line-clamp-2 text-[11.5px] text-content-muted">
                          {w.lastOutcome}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : (
          <div className="pb-6">
            <div className="tm-lib-search">
              <Search className="size-3.5 shrink-0 text-content-muted" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search links, media, files…"
                aria-label="Search library"
              />
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <div
                className="tm-lib-pills"
                role="group"
                aria-label="Filter library"
              >
                {(
                  [
                    ["all", "All"],
                    ["media", "Media"],
                    ["links", "Links"],
                    ["files", "Files"],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className="tm-lib-pill"
                    data-active={filter === value ? "true" : "false"}
                    aria-pressed={filter === value}
                    onClick={() => setFilter(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="tm-btn tm-btn--sm tm-btn--ghost inline-flex items-center gap-1"
                onClick={() => setSort(sort === "newest" ? "oldest" : "newest")}
                aria-label={`Sort ${sort === "newest" ? "oldest" : "newest"} first`}
              >
                {sort === "newest" ? "Newest" : "Oldest"}
                <ChevronDown className="size-3" />
              </button>
            </div>

            {visibleLibrary.length === 0 ? (
              <p className="mt-6 text-center text-[12px] text-content-muted">
                {query
                  ? "No matching items in this chat."
                  : "Shared links, images and files appear here."}
              </p>
            ) : filter === "media" ||
              (filter === "all" &&
                visibleLibrary.some((i) => i.kind === "media")) ? (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  {visibleLibrary
                    .filter((i) => i.kind === "media")
                    .map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        className="group relative aspect-square overflow-hidden rounded-xl border border-[var(--tm-border)] bg-content/5"
                        title={`Jump to ${item.title}`}
                        aria-label={`Media ${item.title}`}
                        onClick={() => onJumpToMessage(item.blockId)}
                      >
                        {item.src ? (
                          <img
                            src={item.src}
                            alt={item.title}
                            className="tm-lib-thumb size-full object-cover"
                          />
                        ) : (
                          <span className="p-2 text-[11px] text-content-muted">
                            {item.title}
                          </span>
                        )}
                      </button>
                    ))}
                </div>
                <div className="space-y-1">
                  {visibleLibrary
                    .filter((i) => i.kind !== "media")
                    .map((item) =>
                      renderLibraryRow(
                        item,
                        onJumpToMessage,
                        onOpenArtifact,
                        session.id,
                      ),
                    )}
                </div>
              </div>
            ) : (
              <div className="mt-3 space-y-1">
                {visibleLibrary.map((item) =>
                  renderLibraryRow(
                    item,
                    onJumpToMessage,
                    onOpenArtifact,
                    session.id,
                  ),
                )}
              </div>
            )}
          </div>
        )}
      </ScrollEdges>
    </aside>
  );
}

function renderLibraryRow(
  item: ReturnType<typeof extractLibraryItems>[number],
  onJump: (blockId: string) => void,
  onOpenArtifact: ((sessionId: string, artifactId: string) => void) | undefined,
  sessionId: string,
) {
  const jump = () => {
    if (item.kind === "artifact" && onOpenArtifact) {
      onOpenArtifact(sessionId, item.id.replace(/^artifact:/, ""));
    }
    onJump(item.blockId);
  };
  return (
    <div
      key={item.id}
      className="tm-lib-item flex items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-content/5"
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        onClick={jump}
      >
        {item.kind === "link" && item.url ? (
          <Favicon url={item.url} />
        ) : item.kind === "media" && item.src ? (
          <img
            src={item.src}
            alt=""
            className="tm-lib-thumb size-8 rounded-lg object-cover"
          />
        ) : (
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-content/8 text-[10px] font-semibold uppercase text-content-muted">
            {item.kind === "artifact" ? "ART" : "DOC"}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] text-content">
            {item.title}
          </span>
          {item.subtitle ? (
            <span className="block truncate text-[11px] text-content-muted">
              {item.subtitle}
            </span>
          ) : null}
        </span>
      </button>
      {item.kind === "link" && item.url ? (
        <button
          type="button"
          className="tm-icon-btn"
          title="Open link in browser"
          aria-label={`Open ${item.title} in browser`}
          onClick={() => void openUrl(item.url!).catch(() => undefined)}
        >
          <ExternalLink className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}
