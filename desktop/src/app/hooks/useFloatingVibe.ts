import { useEffect, useRef, useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { IS_MAC } from "../../platform/tauri/platform";
import type { Session } from "../../features/sessions/model/session";
import { findVibe } from "../../features/vibes/model/vibe";
import {
  loadMonoMenuBarIcon,
  subscribeMonoMenuBarIcon,
} from "../../features/settings/model/settings";
import { useTeammatesState } from "../../features/teammates/model/teammatesStore";
import type { TeammatesStoreState } from "../../features/teammates/model/teammatesStore";
import type { TeammateProfile } from "../../features/teammates/model/types";
import {
  deliverFloatingVibeRequest,
  floatingCrewRoster,
  floatingVibeRoster,
  floatingVibeSession,
  FLOATING_VIBE_REQUEST,
  type FloatingVibeEntry,
  type FloatingVibeHost,
  type FloatingVibeRequest,
} from "../../features/vibes/model/floatingVibe";

type Host = Omit<FloatingVibeHost, "create"> & {
  create(): string;
  openCrew?(profile: TeammateProfile): Promise<Session | undefined>;
  revealCrew?(profile: TeammateProfile): Promise<void>;
};

export function combinedFloatingRoster(
  enabled: boolean,
  sessions: Session[],
  teammates: Pick<TeammatesStoreState, "profiles" | "tasks" | "delegations" | "settings">,
): FloatingVibeEntry[] {
  const crewIds = new Set(teammates.profiles.map((p) => p.id));
  const crewSessionIds = new Set(
    teammates.profiles.map((p) => p.sessionId).filter(Boolean),
  );
  const vibes = floatingVibeRoster(enabled, sessions).filter(
    (entry) =>
      !crewIds.has(entry.id) &&
      (!entry.sessionId || !crewSessionIds.has(entry.sessionId)),
  );
  if (!teammates.settings.floatingTrayEnabled) return vibes;
  return [
    ...vibes,
    ...floatingCrewRoster(true, teammates.profiles, {
      tasks: teammates.tasks,
      delegations: teammates.delegations,
    }),
  ];
}

export function useFloatingMono(
  sessions: Session[],
  rosterKey: string,
  enabled: boolean,
  host: Host,
) {
  const teammates = useTeammatesState();
  const current = useRef({ sessions, enabled, host, teammates });
  current.current = { sessions, enabled, host, teammates };
  const active = useRef(new Set<string>());
  const syncing = useRef(Promise.resolve());
  const refresh = useRef<() => void>(() => {});
  const publish = useRef<() => void>(() => {});

  useEffect(() => {
    if (!IS_MAC || !isTauri()) return;
    let disposed = false;
    let draining = false;
    let again = false;
    let unlisten: (() => void) | undefined;
    const lastSessions = new Map<string, Session>();
    const crewProfile = (monoId: string) =>
      current.current.teammates.profiles.find((profile) => profile.id === monoId);
    const entrySessionId = (monoId: string) =>
      findVibe(monoId)?.sessionId ?? crewProfile(monoId)?.sessionId ?? undefined;
    const publishSession = (monoId: string, fallback?: Session) => {
      const sessionId = entrySessionId(monoId);
      const session =
        current.current.sessions.find((s) => s.id === sessionId) ?? fallback;
      if (!session) return;
      lastSessions.set(monoId, session);
      void invoke("vibe_chat_publish", {
        monoId,
        session: floatingVibeSession(session),
      }).catch(console.error);
    };
    publish.current = () => {
      for (const monoId of active.current) {
        const mono = findVibe(monoId);
        const crew = crewProfile(monoId);
        const keep =
          (Boolean(mono) && current.current.enabled) ||
          (Boolean(crew) && current.current.teammates.settings.floatingTrayEnabled);
        if (!keep) {
          active.current.delete(monoId);
          lastSessions.delete(monoId);
          continue;
        }
        const sessionId = mono?.sessionId ?? crew?.sessionId;
        const session = current.current.sessions.find(
          (s) => s.id === sessionId,
        );
        if (session && session !== lastSessions.get(monoId)) {
          publishSession(monoId);
        }
      }
    };
    const drain = async () => {
      again = true;
      if (draining || disposed) return;
      draining = true;
      try {
        while (again && !disposed) {
          again = false;
          const requests =
            await invoke<FloatingVibeRequest[]>("vibe_chat_take");
          for (const request of requests) {
            if (disposed) break;
            let error: string | null = null;
            try {
              const cur = current.current;
              const session = await deliverFloatingVibeRequest(
                request,
                {
                  ...cur.host,
                  create,
                  open: (monoId) => {
                    const crew = crewProfile(monoId);
                    if (crew && cur.host.openCrew) return cur.host.openCrew(crew);
                    return cur.host.open(monoId);
                  },
                  reveal: (monoId) => {
                    const crew = crewProfile(monoId);
                    if (crew && cur.host.revealCrew) return cur.host.revealCrew(crew);
                    return cur.host.reveal(monoId);
                  },
                },
                () =>
                  disposed
                    ? Promise.resolve(false)
                    : invoke<boolean>("vibe_chat_accept", { id: request.id }),
              );
              if (session) {
                active.current.add(request.monoId);
                publishSession(request.monoId, session);
              }
            } catch (reason) {
              error = reason instanceof Error ? reason.message : String(reason);
            }
            await invoke("vibe_chat_reply", { id: request.id, error });
          }
        }
      } finally {
        draining = false;
      }
    };
    const roster = () => {
      const cur = current.current;
      const monos = combinedFloatingRoster(cur.enabled, cur.sessions, cur.teammates);
      const hosted = monos.flatMap((mono) => {
        const session = cur.sessions.find(
          (s) => s.id === mono.sessionId,
        );
        return session ? [{ monoId: mono.id, busy: !!session.busy }] : [];
      });
      return { monos, hosted };
    };
    const create = async (from: string) => {
      const to = current.current.host.create();
      await invoke("vibe_chat_sync", roster());
      await invoke("vibe_chat_switch", { from, to });
    };
    const sync = () => {
      const args = roster();
      syncing.current = syncing.current
        .catch(() => undefined)
        .then(async () => {
          if (disposed) return;
          await invoke("vibe_chat_sync", args);
          await drain();
          publish.current();
        })
        .catch(console.error);
    };
    void getCurrentWebviewWindow()
      .listen(FLOATING_VIBE_REQUEST, () => {
        void drain().catch(console.error);
      })
      .then((stop) => {
        if (disposed) {
          stop();
          return;
        }
        unlisten = stop;
        refresh.current = sync;
        sync();
      })
      .catch(console.error);
    return () => {
      disposed = true;
      refresh.current = () => {};
      publish.current = () => {};
      unlisten?.();
    };
  }, []);

  const roster = combinedFloatingRoster(enabled, sessions, teammates);
  const hostedKey = roster
    .map((m) => {
      const session = sessions.find((s) => s.id === m.sessionId);
      return `${m.sessionId}:${!!session?.busy}:${m.status}:${m.color}:${m.name}`;
    })
    .join("|");
  useEffect(() => {
    refresh.current();
  }, [rosterKey, enabled, hostedKey, teammates.settings.floatingTrayEnabled]);

  const menuBarIcon = useSyncExternalStore(
    subscribeMonoMenuBarIcon,
    loadMonoMenuBarIcon,
  );
  const floatingTrayEnabled = teammates.settings.floatingTrayEnabled;
  useEffect(() => {
    if (!IS_MAC || !isTauri()) return;
    void invoke("vibe_menu_bar_set_visible", {
      visible: menuBarIcon && floatingTrayEnabled,
    }).catch(console.error);
  }, [menuBarIcon, floatingTrayEnabled]);

  useEffect(() => {
    publish.current();
  }, [sessions, teammates.profiles, teammates.settings.floatingTrayEnabled]);
}
