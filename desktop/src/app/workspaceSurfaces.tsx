import { lazySurface } from "../shared/ui/lazySurface";

export const SearchView = lazySurface(
  async () => {
    const module = await import("../features/search/ui/SearchView");
    return { default: module.SearchView };
  },
  { suspense: false },
);
export const SettingsView = lazySurface(
  async () => {
    const module = await import("../features/settings/ui/SettingsView");
    return { default: module.SettingsView };
  },
  { suspense: false },
);
export const InboxView = lazySurface(
  async () => {
    const module = await import("../features/inbox/ui/InboxView");
    return { default: module.InboxView };
  },
  { suspense: false },
);
export const LinkedWorkItemPanel = lazySurface(async () => {
  const module = await import("../features/inbox/ui/InboxView");
  return { default: module.LinkedWorkItemPanel };
});
export const NotesView = lazySurface(
  async () => {
    const module = await import("../features/notes/ui/NotesView");
    return { default: module.NotesView };
  },
  { suspense: false },
);
export const AutomationsView = lazySurface(
  async () => {
    const module = await import("../features/automations/ui/AutomationsView");
    return { default: module.AutomationsView };
  },
  { suspense: false },
);
export const AgentsView = lazySurface(
  async () => {
    const module = await import("../features/fleet/ui/AgentsView");
    return { default: module.AgentsView };
  },
  { suspense: false },
);
export const TasksView = lazySurface(
  async () => {
    const module = await import("../features/todos/ui/TasksView");
    return { default: module.TasksView };
  },
  { suspense: false },
);
export const BoardView = lazySurface(
  async () => {
    const module = await import("../features/board/ui/BoardView");
    return { default: module.BoardView };
  },
  { suspense: false },
);
export const CanvasView = lazySurface(
  async () => {
    const module = await import("../features/canvas/ui/CanvasLibraryView");
    return { default: module.CanvasView };
  },
  { suspense: false },
);
export const UsageView = lazySurface(
  async () => {
    const module = await import("../features/usage/ui/UsageView");
    return { default: module.UsageView };
  },
  { suspense: false },
);

/** Stable empty tab list for the title bar while a Mono is in full view. */
export const NO_TITLE_TABS: [] = [];

