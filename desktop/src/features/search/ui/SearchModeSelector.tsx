import type { ProjectSearchMode } from "../model/search";

export const SEARCH_MODES: { id: ProjectSearchMode; label: string }[] = [
  { id: "content", label: "Content" },
  { id: "files_with_matches", label: "Matching files" },
  { id: "count", label: "Match counts" },
];

export function SearchModeSelector({
  mode,
  onChange,
  className = "",
}: {
  mode: ProjectSearchMode;
  onChange: (mode: ProjectSearchMode) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="File result mode"
      className={`flex flex-wrap items-center gap-1 ${className}`}
    >
      {SEARCH_MODES.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={mode === item.id}
          onClick={() => onChange(item.id)}
          className={`rounded-md px-2.5 py-1 text-ui-sm ${
            mode === item.id
              ? "bg-selection text-content"
              : "text-content-muted hover:bg-content/5 hover:text-content"
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
