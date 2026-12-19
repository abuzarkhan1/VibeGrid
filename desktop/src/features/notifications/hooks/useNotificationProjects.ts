import { useSyncExternalStore } from "react";
import {
  knownNotificationProjectSelection,
  notificationProjectsSnapshot,
  subscribeNotificationProjects,
} from "../model/notificationProjects";

export function useNotificationProjects(paths: readonly string[]) {
  useSyncExternalStore(
    subscribeNotificationProjects,
    notificationProjectsSnapshot,
    notificationProjectsSnapshot,
  );
  const selection = knownNotificationProjectSelection(paths);
  return {
    projects: selection.projects,
  };
}
