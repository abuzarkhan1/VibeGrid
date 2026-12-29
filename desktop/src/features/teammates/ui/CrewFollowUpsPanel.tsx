import { useEffect, useMemo, useState } from "react";
import "../styles/teammates.css";
import {
  ALL_FOLLOWUP_TOPICS,
  filterDueFollowUps,
  listFollowUps,
  loadProactivitySettings,
  saveProactivitySettings,
  setFollowUpStatus,
  snoozeFollowUp,
  upsertFollowUp,
  type FollowUpItem,
  type FollowUpTopic,
} from "../model/crewFollowUps";
import type { TeammateProfile } from "../model/types";

type PanelTab = "list" | "topics" | "alerts" | "sources";

export function CrewFollowUpsPanel({
  profiles,
  initialItems,
  onOpenTask,
  onJumpToTeammate,
}: {
  readonly onOpenTask?: (id: string, task: string) => void;
  readonly profiles: readonly TeammateProfile[];
  readonly initialItems?: readonly FollowUpItem[];
  readonly onJumpToTeammate?: ((teammateId: string) => void) | undefined;
}) {
  const [tab, setTab] = useState<PanelTab>("list");
  const [items, setItems] = useState<FollowUpItem[]>(() =>
    initialItems ? [...initialItems] : [],
  );
  const [settings, setSettings] = useState(() => loadProactivitySettings());
  const [newTitle, setNewTitle] = useState("");
  const [newTopic, setNewTopic] = useState<FollowUpTopic>("commitment");

  useEffect(() => {
    if (initialItems) return;
    let cancelled = false;
    void listFollowUps().then((rows) => {
      if (!cancelled) setItems(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [initialItems]);

  useEffect(()=>{
    if(initialItems)return;
    const sync=(event:Event)=>{setNow(Date.now());setItems((event as CustomEvent<FollowUpItem[]>).detail);};
    window.addEventListener("crew:followups",sync);
    return ()=>window.removeEventListener("crew:followups",sync);
  },[initialItems]);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let active = true;
    const tick = window.setInterval(
      () => {
        setNow(Date.now());
        if (!initialItems)
          void listFollowUps()
            .then((rows) => {
              if (active) setItems(rows);
            })
            .catch(() => undefined);
      },
      Math.max(1, settings.cadenceMinutes) * 60000,
    );
    return () => {
      active = false;
      window.clearInterval(tick);
    };
  }, [initialItems, settings.cadenceMinutes]);
  const dueItems = useMemo(
    () =>
      filterDueFollowUps(items, now).filter((i) =>
        settings.enabledTopics.includes(i.topic),
      ),
    [items, now, settings.enabledTopics],
  );
  const completedCount = useMemo(
    () => items.filter((i) => i.status === "done").length,
    [items],
  );

  const addQuick = async () => {
    const clean = newTitle.trim();
    if (!clean) return;
    const now = Date.now();
    const next = await upsertFollowUp({
      id: `fu-${now.toString(36)}`,
      topic: newTopic,
      title: clean,
      sourceTeammateId:
        profiles.find((p) => p.id === settings.primaryAgentId)?.id ??
        profiles.find((p) => p.kind === "main")?.id ??
        profiles[0]?.id ??
        "lead",
      status: "open",
      priority: newTopic === "deadline" ? "high" : "normal",
      createdAt: now,
      updatedAt: now,
    });
    setItems(next);
    setNewTitle("");
  };

  return (
    <section
      className="tm-hq-panel"
      aria-label="Follow-Ups and Deadlines"
      data-crew-followups
    >
      <div className="tm-card__head flex-wrap gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold">
            Follow-Ups & Deadlines
          </span>
          <span className="tm-chip">{dueItems.length} open</span>
        </div>
        <div
          className="flex items-center gap-1"
          role="tablist"
          aria-label="Follow-ups view"
        >
          {(["list", "topics", "alerts", "sources"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={`tm-btn tm-btn--sm capitalize ${tab === t ? "tm-btn--primary" : "tm-btn--ghost"}`}
              onClick={() => setTab(t)}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {tab === "list" ? (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-1.5">
            <input
              className="tm-input flex-1"
              placeholder="Track a commitment, deadline, or next step…"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void addQuick();
              }}
            />
            <select
              aria-label="Follow-up topic"
              className="tm-select"
              value={newTopic}
              onChange={(e) => setNewTopic(e.target.value as FollowUpTopic)}
            >
              {ALL_FOLLOWUP_TOPICS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="tm-btn tm-btn--sm tm-btn--primary"
              onClick={() => void addQuick()}
            >
              Add
            </button>
          </div>

          {items.some(
            (i) => i.status !== "open" || (i.snoozedUntil ?? 0) > now,
          ) && (
            <details className="text-xs text-content-muted">
              <summary className="cursor-pointer">Snoozed and resolved</summary>
              {items
                .filter(
                  (i) => i.status !== "open" || (i.snoozedUntil ?? 0) > now,
                )
                .map((i) => (
                  <div key={i.id} className="tm-hq-row">
                    <span className="flex-1 truncate">{i.title}</span>
                    <button
                      type="button"
                      onClick={() =>
                        void upsertFollowUp({
                          ...i,
                          status: "open",
                          snoozedUntil: null,
                          updatedAt: Date.now(),
                        }).then(setItems)
                      }
                    >
                      Restore
                    </button>
                  </div>
                ))}
            </details>
          )}
          {dueItems.length === 0 ? (
            <p className="m-0 py-3 text-[12px] text-content-muted">
              All clear ({completedCount} resolved). Commitments and deadlines
              spotted by Crew appear here.
            </p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {dueItems.map((item) => (
                <li
                  key={item.id}
                  className="tm-hq-row"
                  data-followup-id={item.id}
                >
                  <span className="tm-chip">{item.topic}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-medium text-content">
                      {item.title}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {onOpenTask && item.sourceMessageId && (
                      <button
                        className="tm-btn tm-btn--sm"
                        type="button"
                        onClick={() =>
                          onOpenTask(
                            item.sourceTeammateId,
                            item.sourceMessageId!,
                          )
                        }
                      >
                        Source
                      </button>
                    )}
                    {onJumpToTeammate ? (
                      <button
                        type="button"
                        className="tm-btn tm-btn--sm tm-btn--ghost"
                        onClick={() =>
                          onJumpToTeammate(
                            profiles.find(
                              (p) => p.id === settings.primaryAgentId,
                            )?.id ?? item.sourceTeammateId,
                          )
                        }
                      >
                        Ask Lead
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="tm-btn tm-btn--sm tm-btn--ghost"
                      onClick={() =>
                        void snoozeFollowUp(item.id, 2 * 3_600_000).then(
                          setItems,
                        )
                      }
                    >
                      Snooze 2h
                    </button>
                    <button
                      type="button"
                      className="tm-btn tm-btn--sm tm-btn--primary"
                      onClick={() =>
                        void setFollowUpStatus(item.id, "done").then(setItems)
                      }
                    >
                      Done
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {tab === "topics" ? (
        <div className="flex flex-col gap-1.5">
          {ALL_FOLLOWUP_TOPICS.map((topic) => {
            const enabled = settings.enabledTopics.includes(topic.id);
            return (
              <label key={topic.id} className="tm-hq-row cursor-pointer">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={() => {
                    const nextTopics = enabled
                      ? settings.enabledTopics.filter((t) => t !== topic.id)
                      : [...settings.enabledTopics, topic.id];
                    setSettings(
                      saveProactivitySettings({ enabledTopics: nextTopics }),
                    );
                  }}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-medium text-content">
                    {topic.label}
                  </div>
                  <div className="text-[11px] text-content-muted">
                    {topic.detail}
                  </div>
                </div>
              </label>
            );
          })}
        </div>
      ) : null}

      {tab === "alerts" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <span className="text-content-muted">
            Attention budget check cadence
          </span>
          <select
            aria-label="Proactivity cadence"
            className="tm-select"
            value={settings.cadenceMinutes}
            onChange={(e) =>
              setSettings(
                saveProactivitySettings({
                  cadenceMinutes: Number(e.target.value),
                }),
              )
            }
          >
            <option value={15}>Every 15 minutes</option>
            <option value={30}>Every 30 minutes</option>
            <option value={60}>Every hour</option>
            <option value={240}>Every 4 hours</option>
          </select>
        </div>
      ) : null}

      {tab === "sources" ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <span className="text-content-muted">Primary Proactivity Agent</span>
          <select
            aria-label="Primary proactivity agent"
            className="tm-select"
            value={settings.primaryAgentId}
            onChange={(e) =>
              setSettings(
                saveProactivitySettings({ primaryAgentId: e.target.value }),
              )
            }
          >
            {profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
    </section>
  );
}
