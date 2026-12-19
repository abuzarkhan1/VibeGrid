import type { MarkdownViewMode } from "../../sessions/ui/MarkdownModeToggle";

const KEY = "vibegrid.fileViewMode";

let unsaved: MarkdownViewMode | null = null;

export function loadFileViewMode(): MarkdownViewMode {
  if (unsaved) return unsaved;
  try {
    return localStorage.getItem(KEY) === "source" ? "source" : "preview";
  } catch {
    return "preview";
  }
}

export function saveFileViewMode(mode: MarkdownViewMode): void {
  try {
    localStorage.setItem(KEY, mode);
    unsaved = null;
  } catch {
    unsaved = mode;
  }
}
