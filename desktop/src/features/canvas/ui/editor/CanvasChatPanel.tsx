import { editInstruction } from "../../model/canvasMentions";
import { useState, type KeyboardEvent } from "react";
import {
  Chatting,
  CornerDownRight,
  Sparkles,
} from "../../../../shared/ui/icons";
import { formatRelativeCompact } from "../../../../shared/lib/relativeTime";
import type { CanvasPage, CanvasWork } from "../../model/types";
import {
  findFrame,
  findLayer,
  layerLabel,
  type CanvasSelection,
} from "../../model/canvasSelection";

export function CanvasChatPanel({
  work,
  page,
  selection,
  readOnly = false,
  onSend,
}: {
  work: CanvasWork;
  page: CanvasPage;
  selection: CanvasSelection;
  readOnly?: boolean;
  onSend(prompt: string): void;
}) {
  const [draft, setDraft] = useState("");
  const chats = work.chats ?? [];
  const frame = findFrame(page, selection.activeFrameId);
  const layers =
    frame && selection.layerIds.length > 0
      ? selection.layerIds
          .map((layerId) => findLayer(frame.layers, layerId))
          .filter(
            (layer): layer is NonNullable<typeof layer> => layer !== undefined,
          )
      : [];
  const contextLabel = !frame
    ? null
    : layers.length > 0
      ? `${layers.length === 1 ? layerLabel(layers[0]) : `${layers.length} layers`} in ${frame.title || "Untitled frame"}`
      : frame.title || "Untitled frame";

  const submit = () => {
    const text = draft.trim();
    if (!text || readOnly) return;
    setDraft("");
    onSend(
      frame && layers.length && !/(?:^|\s)@canvas[: ]/i.test(text)
        ? [
            text,
            "Canvas " + work.id + " / page " + page.id,
            "For a change request only: " +
              editInstruction(
                frame,
                layers.map((l) => l.id),
              ),
          ].join("\n")
        : text,
    );
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div
      data-canvas-chat-panel
      aria-label="Chat"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-transparent text-content"
    >
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <div className="mb-3 flex items-center gap-2 text-[11px] text-content-muted">
          <span className="min-w-0 truncate">
            {work.title || "Untitled canvas"} · {page.title || "Untitled page"}
          </span>
        </div>
        {chats.length > 0 ? (
          <ul className="flex flex-col gap-1" aria-label="Canvas chats">
            {chats.map((chat) => {
              const chatPage = work.pages.find(
                (entry) => entry.id === chat.pageId,
              );
              return (
                <li
                  key={`${chat.threadId}:${chat.pageId}`}
                  data-canvas-chat-link={chat.threadId}
                  className="flex items-center gap-2 rounded-md border border-stroke px-2.5 py-2 text-[12px]"
                >
                  <Chatting
                    className="size-3.5 shrink-0 text-content-muted"
                    strokeWidth={1.75}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {chatPage?.title || "Canvas chat"}
                    </span>
                    <span className="block truncate text-[11px] text-content-muted">
                      {chat.threadId}
                    </span>
                  </span>
                  {chat.usedAt ? (
                    <span className="shrink-0 text-[11px] tabular-nums text-content-muted">
                      {formatRelativeCompact(chat.usedAt, Date.now())}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-stroke bg-content/[0.02] px-4 py-7 text-center">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-content-muted">
              <span
                aria-hidden
                className="size-1.5 rounded-full bg-[var(--canvas-accent)]"
              />
              <span>Agent Studio</span>
            </div>
            <Sparkles className="size-4 text-content-muted" strokeWidth={1.6} />
            <p className="text-[12px] font-medium">Design with the agent</p>
            <p className="max-w-[220px] text-[11px] leading-relaxed text-content-muted">
              Ask for screens, edits or reviews. Chats started from this canvas
              stay linked to the work.
            </p>
          </div>
        )}
      </div>

      {contextLabel ? (
        <div className="flex shrink-0 items-center gap-1.5 border-t border-stroke px-3 py-1.5 text-[11px] text-content-muted">
          <CornerDownRight className="size-3 shrink-0" strokeWidth={1.75} />
          <span className="min-w-0 truncate">Context: {contextLabel}</span>
        </div>
      ) : null}

      <div className="shrink-0 border-t border-stroke p-2.5">
        <div className="flex items-end gap-2 rounded-xl border border-stroke bg-surface p-1.5 transition-colors focus-within:border-[color:var(--canvas-accent)]">
          <textarea
            data-canvas-chat-input
            value={draft}
            rows={2}
            disabled={readOnly}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            aria-label="Message the agent"
            placeholder={
              readOnly
                ? "Archived canvases are read-only"
                : layers.length
                  ? "Describe a change to the selection…"
                  : "Ask the agent about this canvas…"
            }
            className="max-h-32 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-1 text-[12px] text-content outline-none placeholder:text-content-muted disabled:cursor-default"
          />
          <button
            type="button"
            data-canvas-chat-send
            disabled={readOnly || draft.trim() === ""}
            onClick={submit}
            className="h-7 shrink-0 rounded-md bg-accent px-2.5 text-[12px] font-medium text-accent-foreground hover:opacity-90 disabled:opacity-40"
          >
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
