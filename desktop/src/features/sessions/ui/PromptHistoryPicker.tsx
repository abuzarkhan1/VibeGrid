import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import { useShortcutLabel } from "../../settings/model/useShortcutLabel";
import { keybindingPressed } from "../../settings/model/settings";
import { Clock, Search, X } from "../../../shared/ui/icons";
import { displayPath } from "../../../shared/lib/paths";
import { isImeComposition } from "../../../shared/lib/keyboard";
import { useLockOverscroll } from "../../../shared/hooks/useLockOverscroll";
import type { PromptHistoryMatch } from "../model/promptHistory";

function formatHistoryTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 1_000_000_000) return "";
  const deltaMs = Date.now() - timestamp;
  if (deltaMs < 60_000) return "just now";
  const mins = Math.floor(deltaMs / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function projectName(cwd: string | undefined): string {
  if (!cwd) return "";
  const shown = displayPath(cwd).replace(/[\\/]+$/, "");
  const parts = shown.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? shown;
}

export function PromptHistoryPicker({
  matches,
  query,
  active,
  onQueryChange,
  onActiveChange,
  onPick,
  onDismiss,
}: {
  matches: PromptHistoryMatch[];
  query: string;
  active: number;
  onQueryChange: (next: string) => void;
  onActiveChange: (index: number) => void;
  onPick: (entry: PromptHistoryMatch) => void;
  onDismiss: () => void;
}) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const activeIndex =
    matches.length === 0 ? -1 : Math.min(active, matches.length - 1);

  useEffect(() => {
    inputRef.current?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        onDismiss();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [onDismiss]);

  useEffect(() => {
    if (activeIndex < 0) return;
    rowRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const command = "Composer: Search Prompt History";
  const nextShortcut = useShortcutLabel(command, "Ctrl+R");
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposition(event.nativeEvent)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onDismiss();
      return;
    }
    const repeatSearch = keybindingPressed(command, event.nativeEvent,
      event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "r");
    if (repeatSearch) event.stopPropagation();
    if (repeatSearch || event.key === "ArrowDown" || (event.ctrlKey && event.key.toLowerCase() === "n")) {
      event.preventDefault();
      if (matches.length === 0) return;
      onActiveChange((activeIndex + 1) % matches.length);
      return;
    }
    if (
      event.key === "ArrowUp" ||
      (event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === "p")
    ) {
      event.preventDefault();
      if (matches.length === 0) return;
      onActiveChange((activeIndex - 1 + matches.length) % matches.length);
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      const selected = activeIndex >= 0 ? matches[activeIndex] : undefined;
      if (!selected) return;
      event.preventDefault();
      event.stopPropagation();
      onPick(selected);
    }
  };

  return (
    <div
      ref={rootRef}
      data-prompt-history-picker
      className="overflow-hidden rounded-lg border border-content/10 bg-surface shadow-lg"
    >
      <div className="flex items-center gap-2 border-b border-stroke px-2.5 py-2">
        <Search className="size-3.5 shrink-0 text-content-muted" strokeWidth={1.75} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          aria-label="Search prompt history"
          placeholder={`Search previous prompts (${nextShortcut ?? "↓"} for next, Enter to insert)…`}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
        />
        <button
          type="button"
          aria-label="Close prompt history"
          title="Close (Esc)"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onDismiss}
          className="grid size-5 shrink-0 place-items-center rounded text-content/45 hover:bg-content/10 hover:text-content"
        >
          <X className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>
      <div
        ref={lockOverscroll}
        role="listbox"
        id={listId}
        aria-label="Prompt history results"
        aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        className="max-h-56 overflow-y-auto p-1"
      >
        {matches.length === 0 ? (
          <div className="flex items-center gap-2 px-2.5 py-3 text-[12px] text-content-muted">
            <Clock className="size-3.5 shrink-0 opacity-60" strokeWidth={1.75} />
            <span>
              {query.trim()
                ? `No past prompts match "${query.trim()}".`
                : "No prompt history recorded yet."}
            </span>
          </div>
        ) : (
          matches.map((entry, index) => {
            const selected = index === activeIndex;
            const timeLabel = formatHistoryTime(entry.timestamp);
            const project = projectName(entry.cwd);
            return (
              <button
                key={`${entry.timestamp}:${index}:${entry.text.slice(0, 32)}`}
                ref={(node) => {
                  rowRefs.current[index] = node;
                }}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                aria-selected={selected}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => onActiveChange(index)}
                onClick={() => onPick(entry)}
                className={`flex w-full items-start gap-2 rounded-md px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                  selected
                    ? "bg-content/12 text-content"
                    : "text-content/80 hover:bg-content/8"
                }`}
              >
                <span className="line-clamp-2 min-w-0 flex-1 whitespace-pre-wrap wrap-break-word font-mono text-[11.5px] leading-4.5">
                  {entry.text}
                </span>
                <span className="flex shrink-0 items-center gap-1.5 pt-0.5 text-[10px] text-content-muted">
                  {entry.inCurrentSession ? (
                    <span className="rounded bg-content/8 px-1 py-px text-content/70">
                      thread
                    </span>
                  ) : project ? (
                    <span className="max-w-20 truncate">{project}</span>
                  ) : null}
                  {timeLabel ? <span>{timeLabel}</span> : null}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
