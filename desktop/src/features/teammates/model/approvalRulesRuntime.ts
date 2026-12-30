import {sideThreadOwner} from "./teammateThreads";
import { invoke } from "@tauri-apps/api/core";
import type { HarnessEvent } from "../../../integrations/harness/core/types";
import { getTeammatesState } from "./teammatesStore";
import { isShellToolKind } from "./shellCommand";
import {
  DEFAULT_TEAMMATE_CAPABILITIES,
  evaluateTeammateCapability,
  loadTeammateCapabilities,
  type TeammateCapabilities,
} from "./capabilityGuard";

type ApprovalRequestedEvent = Extract<
  HarnessEvent,
  { type: "approval.requested" }
>;

const sessionAllowedCommands = new Map<string, Set<string>>();

export function allowCommandForSession(
  sessionId: string,
  command: string,
): boolean {
  const trimmed = command.trim();
  if (!sessionId || !trimmed) return false;
  let set = sessionAllowedCommands.get(sessionId);
  if (!set) {
    set = new Set();
    sessionAllowedCommands.set(sessionId, set);
  }
  set.add(trimmed);
  return true;
}

export function isCommandAllowedForSession(
  sessionId: string,
  command: string,
): boolean {
  return (
    sessionAllowedCommands.get(sessionId)?.has(command.trim()) ?? false
  );
}

export function clearSessionAllowedCommands(sessionId: string): void {
  sessionAllowedCommands.delete(sessionId);
}

export function clearSessionAllowedCommandsForTests(): void {
  sessionAllowedCommands.clear();
}

function clearPrefixKeys(set: Set<string>, sessionId: string): void {
  const prefix = `${sessionId}::`;
  for (const key of set) {
    if (key.startsWith(prefix)) set.delete(key);
  }
}

export function approvalEventCommand(
  event: ApprovalRequestedEvent,
): string {
  if (typeof event.command === "string" && event.command.trim()) {
    return event.command.trim();
  }
  if (isShellToolKind(event.kind)) {
    const candidate = (event.preview?.title || event.title).trim();
    return candidate;
  }
  return "";
}

export function syncTeammateOwnerForSession(
  sessionId: string,
): string | null {
  const state = getTeammatesState();
  const profile = state.profiles.find((p) => p.sessionId === sessionId);
  if (profile) return profile.id;
  const task = state.tasks.find((t) => t.workerSessionId === sessionId);
  if (task) return task.teammateId;
  return sideThreadOwner(sessionId)??null;
}

const GIT_PUSH_COMMAND =
  /\bgit(?:\s+(?:-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+)|-[\w-]+(?:=\S+)?))*\s+push\b/i;
const READ_ONLY_KIND = /^(?:read|search|fetch|think|task|todo)/;
const WRITE_KIND = /write|edit|patch|file|delete|move/;
const BROWSER_KIND = /browser|computer|playwright/;

type GuardedAction = "shell" | "git-push" | "write-file" | "browser" | "other";

export function classifyApprovalAction(
  event: ApprovalRequestedEvent,
  command: string,
  toolPaths: readonly string[] = [],
): { readonly action: GuardedAction; readonly paths: string[] } {
  const kind = (event.kind ?? "").toLowerCase();
  if (GIT_PUSH_COMMAND.test(command)) return { action: "git-push", paths: [] };
  if (READ_ONLY_KIND.test(kind)) return { action: "other", paths: [] };
  if (isShellToolKind(kind) || command) return { action: "shell", paths: [] };
  if (BROWSER_KIND.test(kind)) return { action: "browser", paths: [] };
  if (WRITE_KIND.test(kind) || event.preview?.kind === "write") {
    const paths = [event.preview?.path, ...toolPaths].filter(
      (path): path is string => Boolean(path?.trim()),
    );
    return { action: "write-file", paths: [...new Set(paths)] };
  }
  if (BROWSER_KIND.test(event.title.toLowerCase())) {
    return { action: "browser", paths: [] };
  }
  return { action: "other", paths: [] };
}

export function decideAutoApproval(input: {
  readonly command: string;
  readonly ownerTeammateId: string | null;
  readonly sessionAllowed: boolean;
  readonly persistedRule: boolean;
  readonly vetoedByHook?: boolean;
  readonly alreadyAutoApproved?: boolean;
  readonly capabilityDeniedReason?: string | null;
}): { readonly approve: boolean; readonly reason: string } {
  if (!input.command.trim()) {
    return { approve: false, reason: "not-a-command" };
  }
  if (!input.ownerTeammateId) {
    return { approve: false, reason: "not-a-teammate-session" };
  }
  if (input.capabilityDeniedReason) {
    return { approve: false, reason: "capability-blocked" };
  }
  if (input.vetoedByHook) {
    return { approve: false, reason: "hook-veto" };
  }
  if (input.alreadyAutoApproved) {
    return { approve: false, reason: "already-approved" };
  }
  if (input.sessionAllowed) {
    return { approve: true, reason: "session-allowlist" };
  }
  if (input.persistedRule) {
    return { approve: true, reason: "mate-rule" };
  }
  return { approve: false, reason: "no-rule" };
}

export function ruleAllowedNoticeText(command: string): string {
  return `Rule allowed: ${command.trim()}`;
}

export function observeApprovalLifecycleEvents(
  sessionId: string,
  events: readonly HarnessEvent[],
  invokeFn: (command: string, args?: Record<string, unknown>) => Promise<unknown> = (c, a) =>
    invoke(c, a),
): void {
  for (const event of events) {
    if (event.type === "approval.resolved") {
      void invokeFn("teammates_clear_pending_command", {
        sessionId,
        requestId: event.requestId,
      }).catch(() => undefined);
    } else if (event.type === "session.ended") {
      clearSessionAllowedCommands(sessionId);
      void invokeFn("teammates_clear_pending_command", {
        sessionId,
        requestId: null,
      }).catch(() => undefined);
    }
  }
}

export type ApprovalGateSession = {
  id: string;
  harness: string;
  cwd?: string;
  worktreeCwd?: string;
};

const MAX_TRACKED_TOOL_PATHS = 400;

export type ApprovalRulesRuntimeDeps = {
  readonly approve: (
    session: { id: string; harness: string },
    requestId: number,
  ) => void;
  readonly deny: (
    session: { id: string; harness: string },
    requestId: number,
  ) => void;
  readonly acceptsEditsUnasked?: (sessionId: string) => boolean;
  readonly notify: (sessionId: string, text: string) => void;
  readonly invokeFn?: (
    command: string,
    args?: Record<string, unknown>,
  ) => Promise<unknown>;
  readonly isApprovalPending?: (
    sessionId: string,
    requestId: number,
  ) => boolean;
  readonly getCapabilities?: (
    teammateId: string,
  ) => Promise<TeammateCapabilities>;
};

export type ApprovalRulesRuntime = {
  readonly handleGatePassed: (
    session: ApprovalGateSession,
    event: ApprovalRequestedEvent,
  ) => Promise<void>;
  readonly observeLifecycle: (
    sessionId: string,
    events: readonly HarnessEvent[],
  ) => void;
  readonly markVetoed: (sessionId: string, requestId: number) => void;
  readonly idle: () => Promise<void>;
};

export function createApprovalRulesRuntime(
  deps: ApprovalRulesRuntimeDeps,
): ApprovalRulesRuntime {
  const call =
    deps.invokeFn ??
    ((command: string, args?: Record<string, unknown>) =>
      invoke(command, args));
  const vetoed = new Set<string>();
  const autoApproved = new Set<string>();
  const ownerCache = new Map<string, string | null>();
  const pendingClears = new Set<string>();
  const toolPaths = new Map<string, readonly string[]>();
  let chain: Promise<void> = Promise.resolve();

  const key = (sessionId: string, requestId: number) =>
    `${sessionId}::${requestId}`;

  const clearPending = (sessionId: string, requestId: number) => {
    const k = key(sessionId, requestId);
    if (pendingClears.has(k)) return;
    pendingClears.add(k);
    void call("teammates_clear_pending_command", {
      sessionId,
      requestId,
    })
      .catch(() => undefined)
      .finally(() => {
        pendingClears.delete(k);
      });
  };

  const ownerFor = async (sessionId: string): Promise<string | null> => {
    const syncOwner = syncTeammateOwnerForSession(sessionId);
    if (syncOwner) {
      ownerCache.set(sessionId, syncOwner);
      return syncOwner;
    }
    if (ownerCache.has(sessionId)) return ownerCache.get(sessionId)!;
    try {
      const owner = (await call("teammates_session_owner", {
        sessionId,
      })) as string | null;
      if (owner) ownerCache.set(sessionId, owner);
      return owner ?? null;
    } catch {
      return null;
    }
  };

  const runGatePassed = async (
    session: ApprovalGateSession,
    event: ApprovalRequestedEvent,
  ) => {
    const requestKey = key(session.id, event.requestId);
    if (vetoed.has(requestKey)) return;
    const command = approvalEventCommand(event);
    const owner = await ownerFor(session.id);
    if (!owner || vetoed.has(requestKey)) return;

    if (command) {
      await call("teammates_register_pending_command", {
        sessionId: session.id,
        requestId: event.requestId,
        command,
        harness: session.harness,
      }).catch(() => undefined);
    }
    if (vetoed.has(requestKey)) return;

    const sessionAllowed = command
      ? isCommandAllowedForSession(session.id, command)
      : false;
    let persistedRule = false;
    if (!sessionAllowed && command) {
      const rule = (await call("teammates_matching_rule", {
        sessionId: session.id,
        command,
      }).catch(() => null)) as { command: string } | null;
      persistedRule = !!rule;
    }

    let capabilityDeniedReason: string | null = null;
    let scopeUnverified = false;
    let editInScope = false;
    const classified = classifyApprovalAction(
      event,
      command,
      event.callId ? toolPaths.get(`${session.id}::${event.callId}`) : undefined,
    );
    if (classified.action !== "other") {
      const capabilities = await (deps.getCapabilities ?? loadTeammateCapabilities)(
        owner,
      ).catch(() => DEFAULT_TEAMMATE_CAPABILITIES);
      const state = getTeammatesState();
      const scopePaths =
        state.profiles.find((p) => p.id === owner)?.scope?.paths ?? [];
      const roots = [
        session.worktreeCwd,
        session.cwd,
        state.tasks.find((t) => t.workerSessionId === session.id)?.targetProjectCwd,
      ].filter((root): root is string => Boolean(root));
      const actions =
        classified.action === "git-push"
          ? (["shell", "git-push"] as const)
          : ([classified.action] as const);
      const targets = classified.paths.length > 0 ? classified.paths : [undefined];
      for (const action of actions) {
        for (const targetPath of targets) {
          const check = evaluateTeammateCapability({
            capabilities,
            action,
            targetPath,
            scopePaths,
            roots,
          });
          if (!check.allowed) capabilityDeniedReason ??= check.reason;
        }
      }
      if (
        classified.action === "write-file" &&
        capabilities.enforcePathScope &&
        scopePaths.length > 0
      ) {
        scopeUnverified = classified.paths.length === 0;
        editInScope = !scopeUnverified;
      }
    }

    if (vetoed.has(requestKey)) return;
    const stillPending =
      deps.isApprovalPending?.(session.id, event.requestId) ?? true;
    if (capabilityDeniedReason) {
      if (!stillPending) return;
      vetoed.add(requestKey);
      deps.deny(session, event.requestId);
      deps.notify(session.id, `Guardrail blocked: ${capabilityDeniedReason}`);
      clearPending(session.id, event.requestId);
      return;
    }
    if (scopeUnverified) {
      deps.notify(
        session.id,
        "Guardrail check: this edit does not say which files it touches. Review it against the folder scope before allowing it.",
      );
      return;
    }
    if (editInScope && deps.acceptsEditsUnasked?.(session.id)) {
      if (stillPending) deps.approve(session, event.requestId);
      return;
    }

    const decision = decideAutoApproval({
      command,
      ownerTeammateId: owner,
      sessionAllowed,
      persistedRule,
      vetoedByHook: vetoed.has(requestKey),
      alreadyAutoApproved: autoApproved.has(requestKey),
    });
    if (!decision.approve) {
      return;
    }
    if (deps.isApprovalPending && !deps.isApprovalPending(session.id, event.requestId)) {
      return;
    }
    autoApproved.add(requestKey);
    deps.approve(session, event.requestId);
    deps.notify(session.id, ruleAllowedNoticeText(command));
    clearPending(session.id, event.requestId);
  };

  return {
    handleGatePassed(session, event) {
      chain = chain.then(() => runGatePassed(session, event)).catch(() => undefined);
      return chain;
    },
    observeLifecycle(sessionId, events) {
      for (const event of events) {
        if (
          (event.type === "tool.started" || event.type === "tool.updated") &&
          event.paths?.length
        ) {
          const toolKey = `${sessionId}::${event.callId}`;
          toolPaths.delete(toolKey);
          toolPaths.set(toolKey, event.paths);
          if (toolPaths.size > MAX_TRACKED_TOOL_PATHS) {
            toolPaths.delete(toolPaths.keys().next().value!);
          }
        } else if (event.type === "approval.resolved") {
          clearPending(sessionId, event.requestId);
        } else if (event.type === "session.ended") {
          clearSessionAllowedCommands(sessionId);
          clearPrefixKeys(vetoed, sessionId);
          clearPrefixKeys(autoApproved, sessionId);
          for (const toolKey of toolPaths.keys()) {
            if (toolKey.startsWith(`${sessionId}::`)) toolPaths.delete(toolKey);
          }
          ownerCache.delete(sessionId);
        }
      }
    },
    markVetoed(sessionId, requestId) {
      vetoed.add(key(sessionId, requestId));
    },
    async idle() {
      await chain;
    },
  };
}
