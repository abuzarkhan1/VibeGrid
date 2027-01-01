import { useEffect, useRef, useState } from "react";
import {
  mobileOwnerPublish,
  mobileOwnerRegister,
  mobileOwnerReply,
  mobileStatus,
  onMobileRequest,
  onMobileStatus,
  type MobileRequest,
} from "../../platform/tauri/mobile";
import { loadPinnedProjects } from "../projects/model/recents";
import {
  listSessionsByProject,
  readSession,
  type SessionSummary,
} from "../sessions/data/sessionStore";
import type { Session } from "../sessions/model/session";
import {
  createDispatcher,
  type MobileAction,
  type OwnerPort,
} from "./dispatch";
import { localProjects } from "./projects";
import { createOwnerPort, hiddenFromPhone, type MobileHost } from "./sessionActions";
import {
  buildSnapshot,
  MobileFailure,
  sessionExport,
  sessionPage,
} from "./snapshot";
import { workspaceRecords, type WorkspaceQuery } from "./workspace";

const PUBLISH_MS = 200;
const STORED_MS = 30_000;

export type MobileBridgeInput = MobileHost & {
  sessions: readonly Session[];
  history: readonly SessionSummary[];
};

const optional = (value: unknown) =>
  typeof value === "string" && value ? value : null;

export async function answerMobileRequest(
  request: Pick<MobileRequest, "method" | "params">,
  sources: {
    port: OwnerPort;
    dispatch: (action: MobileAction) => Promise<unknown>;
    sessions: () => readonly Session[];
    stored: () => readonly SessionSummary[];
    read: (id: string) => Promise<Session | null>;
  },
): Promise<unknown> {
  const { method, params } = request;
  if (method === "action")
    return sources.dispatch(params as unknown as MobileAction);
  if (method === "workspace")
    return workspaceRecords(
      { sessions: sources.sessions(), stored: sources.stored() },
      params as unknown as WorkspaceQuery,
    );
  if (method === "session.page" || method === "session.export") {
    const id = optional(params.sessionId) ?? "";
    const session = sources.port.find(id) ?? (await sources.read(id));
    if (!session) throw new MobileFailure("not_found");
    return method === "session.page"
      ? sessionPage(session, optional(params.before))
      : sessionExport(session, optional(params.from), optional(params.to));
  }
  throw new MobileFailure("unsupported");
}

export function useMobileBridge(input: MobileBridgeInput): void {
  const host = useRef<MobileBridgeInput>(input);
  host.current = input;
  const [enabled, setEnabled] = useState(false);
  const publishRef = useRef<() => void>(() => {});
  const { sessions, history } = input;

  useEffect(() => {
    let current = true;
    const refresh = () =>
      void mobileStatus()
        .then((status) => {
          if (current) setEnabled(status.enabled);
        })
        .catch(() => {});
    refresh();
    const stop = onMobileStatus(refresh);
    return () => {
      current = false;
      stop();
    };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    let generation = 0;
    let registering: Promise<void> | undefined;
    let timer: number | undefined;
    let stored: SessionSummary[] = [];
    const port = createOwnerPort(host);
    const dispatch = createDispatcher(port);
    const known = () => {
      const newest = new Map(stored.map((entry) => [entry.id, entry]));
      for (const entry of host.current.history) {
        const other = newest.get(entry.id);
        if (!other || other.updatedAt <= entry.updatedAt)
          newest.set(entry.id, entry);
      }
      return [...newest.values()];
    };

    const register = () =>
      (registering ??= mobileOwnerRegister()
        .then((next) => {
          generation = next;
        })
        .finally(() => {
          registering = undefined;
        }));

    const publish = async (retry = true): Promise<void> => {
      if (!current) return;
      if (generation === 0) await register();
      const accepted = await mobileOwnerPublish(
        generation,
        buildSnapshot({
          sessions: host.current.sessionsRef.current,
          stored: known(),
          projects: localProjects(),
          pinned: loadPinnedProjects(),
          hidden: hiddenFromPhone,
        }),
      );
      if (!accepted && retry && current) {
        generation = 0;
        await publish(false);
      }
    };
    const schedule = () => {
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        void publish().catch(() => {});
      }, PUBLISH_MS);
    };
    publishRef.current = schedule;

    const reload = async () => {
      const pages = await Promise.all(
        localProjects().map((path) =>
          listSessionsByProject(path).catch((): SessionSummary[] => []),
        ),
      );
      if (!current) return;
      stored = pages.flat();
      schedule();
    };

    const stop = onMobileRequest((request) => {
      if (request.generation !== generation) return;
      void answerMobileRequest(request, {
        port,
        dispatch,
        sessions: () => host.current.sessionsRef.current,
        stored: known,
        read: readSession,
      })
        .then(
          (result) => ({ ok: true, result: result ?? null }),
          (error: unknown) => {
            if (error instanceof MobileFailure)
              return { ok: false, code: error.code };
            return request.method === "action"
              ? { ok: true, result: { state: "unknown", code: "failed" } }
              : { ok: false, code: "failed" };
          },
        )
        .then(async (reply) => {
          if (request.method === "action") await publish().catch(() => {});
          await mobileOwnerReply(request.id, request.generation, reply);
        })
        .catch(() => {});
    });
    schedule();
    void reload();
    const refresh = window.setInterval(() => void reload(), STORED_MS);
    return () => {
      current = false;
      publishRef.current = () => {};
      stop();
      window.clearInterval(refresh);
      window.clearTimeout(timer);
    };
  }, [enabled]);

  useEffect(() => {
    publishRef.current();
  }, [sessions, history]);
}
