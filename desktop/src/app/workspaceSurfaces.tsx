import { lazySurface } from "../shared/ui/lazySurface";
import { CANVAS_INCLUDED } from "../features/canvas/model/canvasFeature";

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
    const module = await import("../features/board/ui/BoardWorkspace");
    return { default: module.BoardWorkspace };
  },
  { suspense: false },
);
type CanvasViewProps = Parameters<
  (typeof import("../features/canvas/ui/CanvasLibraryView"))["CanvasView"]
>[0];

export const CanvasView = lazySurface<CanvasViewProps>(
  async () => {
    if (CANVAS_INCLUDED) {
      const module = await import("../features/canvas/ui/CanvasLibraryView");
      return { default: module.CanvasView };
    }
    return { default: () => null };
  },
  { suspense: false },
);

export const CanvasRuntime = lazySurface(
  async () => {
    if (CANVAS_INCLUDED) {
      const module = await import("../features/canvas/model/canvasRuntime");
      return { default: module.CanvasRuntime };
    }
    return { default: () => null };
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
export const PluginsView = lazySurface(async () => {
  const module = await import("../features/plugins/ui/PluginsView");
  return { default: module.PluginsView };
});
export const HubView = lazySurface(async () => {
  const module = await import("../features/hubs/ui/HubView");
  return { default: module.HubView };
});
export const ImportDialog = lazySurface(async () => {
  const module = await import("../features/import/ui/ImportDialog");
  return { default: module.ImportDialog };
});
export const FeedbackDialog = lazySurface(async () => {
  const module = await import("../features/feedback/ui/FeedbackDialog");
  return { default: module.FeedbackDialog };
});
export const TeammatesPage = lazySurface(async () => {
  const module = await import("../features/teammates/ui/TeammatesPage");
  return { default: module.TeammatesPage };
});

export const NO_TITLE_TABS: [] = [];
