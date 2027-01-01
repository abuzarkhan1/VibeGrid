import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronUp,
  ChevronDown,
  CornerDownRight,
  ListEnd,
  Pause,
  Pencil,
  Play,
  Trash2,
  Undo2,
  X,
} from "../../../shared/ui/icons";
import { isImeComposition } from "../../../shared/lib/keyboard";
import type { MessageQueueStatus, QueuedMessage } from "../model/session";

export function MessageQueue({
  messages,
  status,
  onDelete,
  onEdit,
  onRestore,
  onEditingChange,
  onSteer,
  onSendNow,
  sendNowLabel = "Send now (Steer)",
  onResume,
  variant = "queue",
  sendingId,
  busy,
  usageLimited,
  waitingForApproval,
  onMove,
}: {
  messages: QueuedMessage[];
  status?: MessageQueueStatus;
  onDelete?: (messageId: string) => void;
  onEdit?: (messageId: string, text: string) => void;
  onRestore?: (messageId: string) => void;
  onEditingChange?: (messageId?: string) => void;
  onSteer?: (messageId: string) => void;
  onSendNow?: (messageId: string) => void;
  sendNowLabel?: string;
  onResume?: () => void;
  variant?: "queue" | "messages";
  sendingId?: string;
  busy?: boolean;
  usageLimited?: boolean;
  waitingForApproval?: boolean;
  onMove?: (messageId: string, direction: -1 | 1) => void;
}) {
  const [editingId, setEditingId] = useState<string>();
  const [editDraft, setEditDraft] = useState("");
  const onEditingChangeRef = useRef(onEditingChange);
  onEditingChangeRef.current = onEditingChange;
  const editingIdRef = useRef(editingId);
  editingIdRef.current = editingId;
  useEffect(() => {
    return () => {
      if (editingIdRef.current) onEditingChangeRef.current?.();
    };
  }, []);
  if (messages.length === 0) return null;
  const paused = status === "paused";
  const failed = messages.some((message) => message.error);

  const startEdit = (message: QueuedMessage) => {
    setEditingId(message.id);
    setEditDraft(message.text);
    onEditingChange?.(message.id);
  };
  const cancelEdit = () => {
    setEditingId(undefined);
    setEditDraft("");
    onEditingChange?.();
  };
  const saveEdit = (message: QueuedMessage) => {
    if (!editDraft.trim() && message.attachments.length === 0) return;
    onEdit?.(message.id, editDraft);
    setEditingId(undefined);
    setEditDraft("");
  };

  return (
    <div className="px-[5px] text-content-muted" data-message-queue>
      <div
        className="chat-status-panel relative z-0 mb-1 px-3 py-2"
        data-message-queue-card
      >
        {paused ? (
          <div className="flex h-7 items-center gap-2 border-b border-stroke text-[12px]">
            <Pause className="size-3.5" />
            <span className="min-w-0 flex-1 truncate">
              {failed
                ? "A message couldn't be sent"
                : variant === "messages"
                  ? "Messages paused"
                  : "Queue paused"}
            </span>
            <button
              type="button"
              onClick={onResume}
              className="flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 hover:bg-content/10 hover:text-content"
            >
              <Play className="size-3.5" />
              {failed ? "Retry" : "Resume"}
            </button>
          </div>
        ) : null}
        {!paused ? (
          <div className="flex items-center justify-between gap-3 pb-1.5 text-[11px]">
            <span className="font-medium text-content/75">
              Queued <span className="ml-1 tabular-nums text-content/60">{messages.length}</span>
            </span>
            <span role="status" className="truncate text-content/50">
              {sendingId
                ? "Sending…"
                : usageLimited
                  ? "Waiting for usage limit"
                  : waitingForApproval
                    ? "Waiting for approval or an answer"
                    : busy
                      ? "Waiting for current task"
                      : "Sending…"}
            </span>
          </div>
        ) : null}
        <div className="-mx-1.5 max-h-40 overflow-y-auto">
          {messages.map((message, index) => {
            const sending = sendingId === message.id;
            const editing = editingId === message.id;
            const label =
              (message.monoSessionCompletion
                ? message.monoSessionCompletion.sessionCount
                  ? `${message.monoSessionCompletion.sessionCount} sessions finished`
                  : `Session ${message.monoSessionCompletion.status}: ${message.monoSessionCompletion.title}`
                : message.goalContinuation
                  ? "Goal continuation"
                  : message.text.trim()) ||
              message.noteCard?.title ||
              message.handoffCard?.brief ||
              `${message.attachments.length} attachment${message.attachments.length === 1 ? "" : "s"}`;
            return (
              <div
                key={message.id}
                data-queue-message
                className="flex min-h-8 items-center gap-1 rounded-lg px-1.5 text-[12px] transition-colors hover:bg-content/[.04]"
              >
                <ListEnd className="mr-1.5 size-3.5 shrink-0 text-content/35" />
                {editing ? (
                  <>
                    <textarea
                      autoFocus
                      aria-label="Edit queued message"
                      value={editDraft}
                      rows={1}
                      onChange={(event) => setEditDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (isImeComposition(event.nativeEvent)) return;
                        if (event.key === "Escape") {
                          event.preventDefault();
                          cancelEdit();
                        } else if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          saveEdit(message);
                        }
                      }}
                      className="min-h-6 min-w-0 flex-1 resize-none rounded-md border border-content/15 bg-content/5 px-1.5 py-0.5 text-[12px] text-content outline-none focus:border-content/30"
                    />
                    <button
                      type="button"
                      title="Save queued message"
                      aria-label="Save queued message"
                      disabled={
                        !editDraft.trim() && message.attachments.length === 0
                      }
                      onClick={() => saveEdit(message)}
                      className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-content/10 hover:text-content disabled:opacity-30"
                    >
                      <Check className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Cancel queued message edit"
                      aria-label="Cancel queued message edit"
                      onClick={cancelEdit}
                      className="grid size-6 shrink-0 place-items-center rounded-md hover:bg-content/10 hover:text-content"
                    >
                      <X className="size-3.5" />
                    </button>
                  </>
                ) : (
                  <>
                    <div className="min-w-0 flex-1 py-1">
                      <div className="truncate text-content/75" title={label}>
                        {label}
                      </div>
                      {message.error ? (
                        <p role="alert" className="text-state-danger">
                          {message.error}
                        </p>
                      ) : null}
                    </div>
                    {onMove && messages.length > 1 ? (
                      <>
                        <button
                          type="button"
                          aria-label="Move queued message up"
                          disabled={!!sendingId || index === 0}
                          onClick={() => onMove(message.id, -1)}
                          className="queue-action grid size-6 shrink-0 place-items-center rounded-md text-content/50 transition-[color,background-color,opacity] hover:bg-content/8 hover:text-content disabled:opacity-30"
                        >
                          <ChevronUp className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Move queued message down"
                          disabled={
                            !!sendingId || index === messages.length - 1
                          }
                          onClick={() => onMove(message.id, 1)}
                          className="queue-action grid size-6 shrink-0 place-items-center rounded-md text-content/50 transition-[color,background-color,opacity] hover:bg-content/8 hover:text-content disabled:opacity-30"
                        >
                          <ChevronDown className="size-3.5" />
                        </button>
                      </>
                    ) : null}
                    {onRestore && !message.monoSessionCompletion && !message.goalContinuation ? (
                      <button
                        type="button"
                        title="Restore to composer (Alt+↑)"
                        aria-label="Restore queued message to composer"
                        disabled={sending}
                        onClick={() => onRestore(message.id)}
                        className="queue-action grid size-6 shrink-0 place-items-center rounded-md text-content/50 transition-[color,background-color,opacity] hover:bg-content/8 hover:text-content disabled:opacity-30"
                      >
                        <Undo2 className="size-3.5" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      title="Edit queued message"
                      aria-label="Edit queued message"
                      disabled={sending || !!message.monoSessionCompletion}
                      onClick={() => startEdit(message)}
                      className="queue-action grid size-6 shrink-0 place-items-center rounded-md text-content/50 transition-[color,background-color,opacity] hover:bg-content/8 hover:text-content disabled:opacity-30"
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Remove queued message"
                      aria-label="Remove queued message"
                      disabled={sending}
                      onClick={() => onDelete?.(message.id)}
                      className="queue-action grid size-6 shrink-0 place-items-center rounded-md text-content/50 transition-[color,background-color,opacity] hover:bg-content/8 hover:text-content disabled:opacity-30"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                    {onSendNow && !message.monoSessionCompletion ? (
                      <button
                        type="button"
                        data-queue-send-now={message.id}
                        aria-label={sendNowLabel}
                        disabled={sending}
                        onClick={() => onSendNow(message.id)}
                        className="flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-content/10 px-2 text-content/75 transition-colors hover:bg-content/8 hover:text-content focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:opacity-40"
                      >
                        <CornerDownRight className="size-3.5" aria-hidden="true" />
                        {sendNowLabel}
                      </button>
                    ) : null}
                    {onSteer && busy && !message.monoSessionCompletion ? (
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => onSteer?.(message.id)}
                        className="flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-content/10 px-2 text-content/75 transition-colors hover:bg-content/8 hover:text-content disabled:opacity-40"
                      >
                        <CornerDownRight className="size-3.5" />
                        Steer
                      </button>
                    ) : null}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
