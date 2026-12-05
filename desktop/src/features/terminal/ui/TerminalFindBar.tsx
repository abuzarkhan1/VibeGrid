import { useEffect, useRef, type RefObject } from "react";
import { ChevronDown, ChevronUp, Search, X } from "../../../shared/ui/icons";

type Props = {
  query: string;
  caseSensitive: boolean;
  noResults: boolean;
  /** The owner keeps the ref so the terminal shortcut can refocus the bar. */
  inputRef?: RefObject<HTMLInputElement | null>;
  onQueryChange: (query: string) => void;
  onToggleCase: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
};

function FindButton({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`grid size-6 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content ${
        pressed ? "bg-content/15 text-content" : ""
      }`}
    >
      {children}
    </button>
  );
}

/** VibeGrid's in-terminal find bar: a small floating field over the grid. */
export function TerminalFindBar({
  query,
  caseSensitive,
  noResults,
  inputRef,
  onQueryChange,
  onToggleCase,
  onNext,
  onPrevious,
  onClose,
}: Props) {
  const localRef = useRef<HTMLInputElement>(null);
  const focused = useRef(false);
  const field = inputRef ?? localRef;

  useEffect(() => {
    if (focused.current) return;
    focused.current = true;
    field.current?.focus();
    field.current?.select();
  }, [field]);

  return (
    <div
      role="search"
      aria-label="Find in terminal"
      className="absolute right-1 top-1 z-10 flex max-w-[calc(100%-0.5rem)] items-center gap-0.5 rounded-lg border border-content/10 bg-surface p-1 shadow-lg"
      // The terminal behind refocuses on any press; presses in the bar must
      // keep the caret where the user clicked.
      onMouseDown={(event) => event.stopPropagation()}
    >
      <Search className="ml-1 size-3.5 shrink-0 text-content/50" strokeWidth={1.75} />
      <input
        ref={field}
        type="text"
        value={query}
        aria-label="Find in terminal"
        placeholder="Find"
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (event.shiftKey) onPrevious();
            else onNext();
          }
        }}
        className="w-32 min-w-0 bg-transparent text-[12px] text-content outline-none placeholder:text-content-muted"
      />
      {noResults && query && (
        <span className="shrink-0 whitespace-nowrap px-1 text-[11px] text-content-muted">
          No results
        </span>
      )}
      <FindButton label="Match case" pressed={caseSensitive} onClick={onToggleCase}>
        <span className="text-[11px] font-semibold leading-none">Aa</span>
      </FindButton>
      <FindButton label="Previous match" onClick={onPrevious}>
        <ChevronUp className="size-3.5" strokeWidth={1.75} />
      </FindButton>
      <FindButton label="Next match" onClick={onNext}>
        <ChevronDown className="size-3.5" strokeWidth={1.75} />
      </FindButton>
      <FindButton label="Close find" onClick={onClose}>
        <X className="size-3.5" strokeWidth={1.75} />
      </FindButton>
    </div>
  );
}
