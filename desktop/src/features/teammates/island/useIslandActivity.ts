import { useEffect, useRef } from "react";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { isWindowFocused } from "../../notifications/model/notifications";
import {
  allowsProjectNotificationIndicator,
  loadNotificationPreferences,
  subscribeNotificationPreferences,
  isProjectMuted,
} from "../../notifications/model/notificationPreferences";
import { knownNotificationProject } from "../../notifications/model/notificationProjects";
import {
  islandActivity,
  type ActivityInput,
  type ActivityHistory,
  type IslandRow,
} from "./islandActivity";
import { useIslandPreferences } from "./islandPreferences";

export function useIslandActivity(input: ActivityInput) {
  const prefs = useIslandPreferences();
  const latest = useRef(input);
  const schedule = useRef<() => void>(() => {});
  const history = useRef<ActivityHistory>(new Map());
  const sent = useRef("[]");
  useEffect(() => {
    if (!isTauri()) return;
    function publish(rows: IslandRow[]) {
      const idle = !!(prefs.enabled && prefs.showIdle);
      const floating = !!(prefs.enabled && prefs.floating);
      const forceNotch = !!(prefs.enabled && prefs.forceNotch);
      const snapshot =
        JSON.stringify(rows) +
        String(forceNotch) +
        (idle ? "idle" : "") +
        (floating ? "floating" : "");
      if (sent.current === snapshot) return;
      sent.current = snapshot;
      void invoke("dynamic_island_push_state", {
        rows,
        idle,
        floating,
        forceNotch,
      }).catch(() => {
        if (sent.current === snapshot) sent.current = "";
      });
    }
    if (!prefs.enabled) {
      history.current.clear();
      publish([]);
      return;
    }
    let timer: number | undefined;
    let expiry: number | undefined;
    let preferences = loadNotificationPreferences();
    function update() {
      clearTimeout(timer);
      timer = undefined;
      clearTimeout(expiry);
      const active = isWindowFocused() && !document.hidden;
      const result = islandActivity(
        {
          ...latest.current,
          ...(!active
            ? { visibleSession: null, visibleTask: null, visibleMate: null }
            : {}),
          allowed(cwd, mode) {
            if (!Object.keys(preferences).length) return true;
            const project = knownNotificationProject(cwd);
            if (!project) return true;
            if (mode === "working" || mode === "queued")
              return !isProjectMuted(preferences[project.id]);
            return allowsProjectNotificationIndicator(
              {
                projectId: project.id,
                category:
                  mode === "question" || mode === "approval"
                    ? "agentInput"
                    : "agentFinished",
              },
              preferences,
            );
          },
        },
        prefs,
        history.current,
        Date.now(),
      );
      history.current = result.history;
      publish(result.rows);
      if (Number.isFinite(result.nextExpiry))
        expiry = window.setTimeout(
          update,
          Math.max(0, result.nextExpiry - Date.now()),
        );
    }
    schedule.current = () => {
      timer ??= window.setTimeout(update, 100);
    };
    const unsub = subscribeNotificationPreferences(() => {
      preferences = loadNotificationPreferences();
      update();
    });
    window.addEventListener("vibegrid:workspace-focus", update);
    document.addEventListener("visibilitychange", update);
    update();
    return () => {
      clearTimeout(timer);
      clearTimeout(expiry);
      unsub();
      schedule.current = () => {};
      window.removeEventListener("vibegrid:workspace-focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [prefs]);
  useEffect(() => {
    latest.current = input;
    schedule.current();
  }, [
    input.selected,
    input.sessions,
    input.tasks,
    input.profiles,
    input.excluded,
    input.visibleSession,
    input.visibleTask,
    input.visibleMate,
  ]);
}
