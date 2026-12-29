import { useState } from "react";
import "../styles/teammates.css";
import { Archive, Plus, RotateCcw, X } from "../../../shared/ui/icons";
import { Popover } from "../../../shared/ui/Popover";
import type { TeammateSideThread } from "../model/teammateThreads";
import { useCrewText } from "../model/crewI18n";

export function TeammateThreadTabs({
  threads,
  activeThreadId,
  onReorder,
  activity,
  onSelectMain,
  onSelectThread,
  onCreateThread,
  onRenameThread,
  onArchiveThread,
  onRestoreThread,
  onSetThreadModel,
}: {
  readonly onReorder?: (ids: string[]) => void;
  readonly activity?: (sessionId: string) => "Working" | "Unread" | undefined;
  readonly threads: readonly TeammateSideThread[];
  readonly activeThreadId: string | null;
  readonly onSelectMain: () => void;
  readonly onSelectThread: (threadId: string) => void;
  readonly onCreateThread: () => void;
  readonly onRenameThread: (threadId: string, title: string) => void;
  readonly onArchiveThread: (threadId: string) => void;
  readonly onRestoreThread: (threadId: string) => void;
  readonly onSetThreadModel?:
    ((threadId: string, modelOverrideJson: string | null) => void) | undefined;
}) {
  const { t } = useCrewText();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [archiveAnchor, setArchiveAnchor] = useState<HTMLElement | null>(null);
  const [modelAnchor, setModelAnchor] = useState<HTMLElement | null>(null);
  const [modelInput, setModelInput] = useState("");

  const openThreads = threads.filter((t) => !t.archivedAt);
  const archivedThreads = threads.filter((t) => Boolean(t.archivedAt));
  const activeThread =
    openThreads.find((t) => t.threadId === activeThreadId) ?? null;

  const startRename = (thread: TeammateSideThread) => {
    setEditingId(thread.threadId);
    setEditingTitle(thread.title);
  };

  const commitRename = () => {
    if (editingId && editingTitle.trim()) {
      onRenameThread(editingId, editingTitle.trim());
    }
    setEditingId(null);
  };

  return (
    <div
      className="tm-thread-tabs"
      role="tablist"
      aria-label="Teammate conversation threads"
    >
      <button
        type="button"
        role="tab"
        className="tm-thread-tabs__tab"
        aria-selected={activeThreadId === null}
        onClick={onSelectMain}
      >
        {t("crew.threads.main")}
      </button>

      {openThreads.map((thread) => {
        const active = activeThreadId === thread.threadId;
        return (
          <div
            key={thread.threadId}
            role="tab"
            tabIndex={0}
            aria-selected={active}
            className={`tm-thread-tabs__tab ${active ? "tm-thread-tabs__tab--active" : ""}`}
            draggable={!!onReorder && !editingId}
            onDragStart={(e) =>
              e.dataTransfer.setData(
                "application/x-crew-thread",
                thread.threadId,
              )
            }
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes("application/x-crew-thread"))
                e.preventDefault();
            }}
            onDrop={(e) => {
              const id = e.dataTransfer.getData("application/x-crew-thread");
              const ids = openThreads.map((t) => t.threadId);
              if (!ids.includes(id) || id === thread.threadId) return;
              e.preventDefault();
              const index = ids.indexOf(thread.threadId);
              ids.splice(ids.indexOf(id), 1);
              ids.splice(index, 0, id);
              onReorder?.([...ids, ...archivedThreads.map((t) => t.threadId)]);
            }}
            onClick={() => onSelectThread(thread.threadId)}
            onDoubleClick={() => startRename(thread)}
            onAuxClick={(e) => {
              if (e.button === 1) onArchiveThread(thread.threadId);
            }}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "F2") {
                e.preventDefault();
                startRename(thread);
              } else if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onSelectThread(thread.threadId);
              }
            }}
          >
            {activity?.(thread.sessionId) && (
              <span
                aria-label={activity(thread.sessionId)}
                title={activity(thread.sessionId)}
                className="text-accent"
              >
                {activity(thread.sessionId) === "Working" ? "◌" : "●"}
              </span>
            )}
            {editingId === thread.threadId ? (
              <input
                type="text"
                className="w-24 bg-transparent text-[11.5px] text-content outline-none"
                value={editingTitle}
                autoFocus
                onChange={(e) => setEditingTitle(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") commitRename();
                  if (e.key === "Escape") setEditingId(null);
                }}
              />
            ) : (
              <span className="max-w-[120px] truncate">{thread.title}</span>
            )}
            <button
              type="button"
              className="tm-thread-tabs__close"
              title="Archive thread"
              aria-label={`Archive ${thread.title}`}
              onClick={(e) => {
                e.stopPropagation();
                onArchiveThread(thread.threadId);
              }}
            >
              <X className="size-3" />
            </button>
          </div>
        );
      })}

      <button
        type="button"
        className="tm-thread-tabs__add"
        title="New side thread"
        aria-label="New side thread"
        onClick={onCreateThread}
      >
        <Plus className="size-3.5" />
      </button>

      {activeThread && onSetThreadModel ? (
        <>
          <button
            type="button"
            className="tm-btn tm-btn--sm tm-btn--ghost ml-auto text-[11px]"
            title="Override model for this side thread"
            onClick={(e) => {
              let existing = "";
              if (activeThread.modelOverrideJson) {
                try {
                  const parsed = JSON.parse(activeThread.modelOverrideJson) as {
                    model?: string;
                  };
                  existing = parsed.model ?? "";
                } catch {
                  existing = activeThread.modelOverrideJson;
                }
              }
              setModelInput(existing);
              setModelAnchor(modelAnchor ? null : e.currentTarget);
            }}
          >
            {activeThread.modelOverrideJson
              ? "Thread model set"
              : "Thread model"}
          </button>
          {modelAnchor ? (
            <Popover
              anchor={modelAnchor}
              side="bottom"
              align="end"
              width={250}
              onDismiss={() => setModelAnchor(null)}
            >
              <div className="tm flex flex-col gap-2 p-2.5 text-[12px]">
                <div className="font-semibold text-content">
                  Side thread model override
                </div>
                <input
                  aria-label="Side thread model ID"
                  className="tm-input text-[11.5px]"
                  placeholder="e.g. claude-sonnet-4-6 (blank = default)"
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    className="tm-btn tm-btn--sm tm-btn--ghost"
                    onClick={() => {
                      onSetThreadModel(activeThread.threadId, null);
                      setModelAnchor(null);
                    }}
                  >
                    Reset
                  </button>
                  <button
                    type="button"
                    className="tm-btn tm-btn--sm tm-btn--primary"
                    onClick={() => {
                      const val = modelInput.trim();
                      onSetThreadModel(
                        activeThread.threadId,
                        val ? JSON.stringify({ model: val }) : null,
                      );
                      setModelAnchor(null);
                    }}
                  >
                    Save
                  </button>
                </div>
              </div>
            </Popover>
          ) : null}
        </>
      ) : null}

      {archivedThreads.length > 0 ? (
        <>
          <button
            type="button"
            className="tm-thread-tabs__add"
            title={`Archived threads (${archivedThreads.length})`}
            aria-label={`Archived threads (${archivedThreads.length})`}
            onClick={(e) =>
              setArchiveAnchor(archiveAnchor ? null : e.currentTarget)
            }
          >
            <Archive className="size-3" />
          </button>
          {archiveAnchor ? (
            <Popover
              anchor={archiveAnchor}
              side="bottom"
              align="start"
              width={240}
              onDismiss={() => setArchiveAnchor(null)}
            >
              <div className="tm flex flex-col gap-1 p-2">
                <div className="px-1.5 text-[11px] font-semibold text-content-muted">
                  {t("crew.threads.archived", {
                    count: archivedThreads.length,
                  })}
                </div>
                {archivedThreads.map((t) => (
                  <div
                    key={t.threadId}
                    className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[12px] hover:bg-content/5"
                  >
                    <span className="truncate text-content">{t.title}</span>
                    <button
                      type="button"
                      className="tm-btn tm-btn--sm tm-btn--ghost"
                      onClick={() => {
                        setArchiveAnchor(null);
                        onRestoreThread(t.threadId);
                      }}
                    >
                      <RotateCcw className="size-3" />
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            </Popover>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
