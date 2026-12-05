import { useEffect, useRef } from "react";
import {
  externalIntegrations,
  externalRespond,
  onExternalRequest,
  type ExternalRequest,
} from "../../../platform/tauri/externalAccess";
import {
  mobileMessages,
  mobileProjectId,
} from "../../mobile/model/mobileWorkspace";
import { projectName } from "../../../shared/lib/paths";
import type { Session } from "../../sessions/model/session";

const LIST_CAP = 50;
const WAIT_POLL_MS = 500;
const WAIT_BUDGET_MS = 25_000;

type Options = {
  sessions: readonly Session[];
  /** The desktop's command dispatcher; create and reply ride its idempotent paths. */
  command: (
    method: string,
    params: Record<string, unknown>,
    commandId: string,
  ) => Promise<unknown>;
};

function argString(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value.trim() : "";
}

export function useExternalWorkspace(options: Options) {
  const current = useRef(options);
  current.current = options;
  useEffect(() => {
    const answer = async (request: ExternalRequest) => {
      const records = await externalIntegrations();
      const record = records.find(
        (entry) => entry.id === request.params.integrationId,
      );
      if (!record) throw new Error("This integration no longer exists.");
      const allowed = record.projectIds;
      const args = request.params.arguments ?? {};
      const live = current.current.sessions;
      const threadOf = (id: string) =>
        live.find((session) => session.id === id && !session.sidebarHidden);
      const allowedThread = (id: string) => {
        const thread = threadOf(id);
        if (!thread) throw new Error("That thread was not found.");
        if (!allowed.includes(thread.cwd))
          throw new Error("That thread's project is not allowed.");
        return thread;
      };
      switch (request.method) {
        case "vibegrid_overview":
          return {
            app: "VibeGrid",
            connected: true,
            projects: allowed.map(projectName),
          };
        case "vibegrid_list_projects":
          return {
            projects: allowed.map((id) => ({
              id,
              name: projectName(id),
              threadCount: live.filter(
                (session) => session.cwd === id && !session.sidebarHidden,
              ).length,
            })),
          };
        case "vibegrid_list_threads": {
          const project = argString(args, "projectId");
          const status = argString(args, "status");
          return {
            threads: live
              .filter(
                (session) =>
                  !session.sidebarHidden && allowed.includes(session.cwd),
              )
              .filter((session) => project === "" || session.cwd === project)
              .map((session) => ({
                id: session.id,
                projectId: session.cwd,
                title: session.title,
                status: session.busy ? "running" : "idle",
              }))
              .filter((thread) => status === "" || thread.status === status)
              .slice(0, LIST_CAP),
          };
        }
        case "vibegrid_read_thread": {
          const threadId = argString(args, "threadId");
          if (!threadId) throw new Error("Missing thread ID.");
          const thread = allowedThread(threadId);
          return {
            threadId,
            projectId: thread.cwd,
            title: thread.title,
            status: thread.busy ? "running" : "idle",
            messages: mobileMessages(thread).map(
              (message) => `${message.role}: ${message.text}`,
            ),
          };
        }
        case "vibegrid_create_task": {
          const projectId = argString(args, "projectId");
          if (!allowed.includes(projectId))
            throw new Error("That project is not allowed.");
          const prompt = argString(args, "prompt");
          if (!prompt) throw new Error("Enter a prompt.");
          const result = (await current.current.command(
            "session.start",
            {
              projectId: mobileProjectId(projectId),
              sessionId: crypto.randomUUID(),
              text: prompt,
            },
            request.commandId,
          )) as { sessionId?: string } | undefined;
          return {
            threadId: result?.sessionId ?? "",
            projectId,
          };
        }
        case "vibegrid_wait_for_task": {
          const threadId = argString(args, "threadId");
          if (!threadId) throw new Error("Missing thread ID.");
          allowedThread(threadId);
          const deadline = Date.now() + WAIT_BUDGET_MS;
          for (;;) {
            const thread = allowedThread(threadId);
            if (!thread.busy)
              return { threadId, status: "done" as const };
            if (Date.now() >= deadline)
              return { threadId, status: "timeout" as const };
            await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
          }
        }
        case "vibegrid_reply": {
          const threadId = argString(args, "threadId");
          if (!threadId) throw new Error("Missing thread ID.");
          allowedThread(threadId);
          const message = argString(args, "prompt");
          if (!message) throw new Error("Enter a message.");
          await current.current.command(
            "conversation.send",
            { conversationId: threadId, text: message },
            request.commandId,
          );
          return { threadId };
        }
        case "vibegrid_checkout_path": {
          const projectId = argString(args, "projectId");
          if (!allowed.includes(projectId))
            throw new Error("That project is not allowed.");
          return { path: projectId };
        }
        default:
          throw new Error(`Unsupported tool ${request.method}.`);
      }
    };
    let disposed = false;
    const stop = onExternalRequest((request) => {
      void (async () => {
        let response: unknown;
        try {
          response = { ok: true, result: await answer(request) };
        } catch (error) {
          response = {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
        if (disposed) return;
        await externalRespond(request.id, response).catch((error) => {
          if (!disposed) console.error("External reply failed", error);
        });
      })();
    });
    return () => {
      disposed = true;
      stop();
    };
  }, []);
}
