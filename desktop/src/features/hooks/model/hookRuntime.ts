import { useSyncExternalStore } from "react";
import type { HarnessEvent } from "../../../integrations/harness/core/types";
import { tauriHookBackend, type HookBackend } from "./hookBackend";
import {
  effectiveHookDefinitions,
  parseHookConfig,
  selectMatchingHooks,
} from "./hookConfig";
import { runHookCommand } from "./hookRunner";
import { getHookSettings } from "./hookSettings";
import type {
  HookDefinition,
  HookDispatchResult,
  HookEventContext,
  HookEventName,
  HookPayload,
  HookRunRecord,
  HookSettings,
} from "./types";

/** The session fields hook dispatch needs; keeps tests free of full sessions. */
export type HookHarnessSession = {
  id: string;
  harness: string;
  cwd: string;
  worktreeCwd?: string;
};

export type HookSeamEvent = {
  event: HookEventName;
  data: Record<string, unknown>;
  targets: string[];
  /** Present when a gate veto can deny this approval request. */
  approvalRequestId?: number;
  canVeto: boolean;
};

export type HookRuntimeHandlers = {
  denyApproval?: (sessionId: string, requestId: number, reason: string) => void;
  status?: (sessionId: string, text: string) => void;
};

export type HookRuntimeDeps = {
  backend: HookBackend;
  now?: () => number;
  getSettings?: () => HookSettings;
  maxRecords?: number;
};

export function hookSessionCwd(session: HookHarnessSession): string {
  return session.worktreeCwd ?? session.cwd;
}

function compactTargets(values: Array<string | undefined | null>): string[] {
  return values.filter(
    (value): value is string => typeof value === "string" && value.trim() !== "",
  );
}

/**
 * Map shared HarnessEvents onto workspace hook events. Every provider feeds
 * the same HarnessEvent seam, so hooks fire centrally without per-provider
 * code.
 */
export function mapHarnessEventToHooks(
  event: HarnessEvent,
  provider: string,
): HookSeamEvent | null {
  switch (event.type) {
    case "session.started":
      return {
        event: "session.start",
        data: { provider },
        targets: [provider],
        canVeto: false,
      };
    case "session.ended":
      return {
        event: "session.end",
        data: { provider, code: event.code ?? null },
        targets: [provider],
        canVeto: false,
      };
    case "tool.started":
      return {
        event: "tool.request",
        data: {
          phase: "started",
          provider,
          callId: event.callId,
          title: event.title,
          kind: event.kind,
          status: event.status,
          preview: event.preview,
          paths: event.paths,
        },
        targets: compactTargets([
          event.kind,
          event.title,
          event.callId,
          ...(event.paths ?? []),
          event.preview?.path,
          event.preview?.query,
        ]),
        canVeto: false,
      };
    case "approval.requested":
      return {
        event: "tool.request",
        data: {
          phase: "approval",
          provider,
          requestId: event.requestId,
          callId: event.callId,
          title: event.title,
          kind: event.kind,
          preview: event.preview,
        },
        targets: compactTargets([
          event.kind,
          event.title,
          event.callId,
          event.preview?.path,
          event.preview?.query,
        ]),
        approvalRequestId: event.requestId,
        canVeto: true,
      };
    default:
      return null;
  }
}

type WorkspaceConfigCache = {
  hooks: HookDefinition[];
  issues: string[];
};

/**
 * Workspace hook runtime: loads effective config, runs matching hooks in order,
 * records recent runs/errors, and enforces the documented gate semantics.
 */
export class HookRuntime {
  private readonly backend: HookBackend;
  private readonly now: () => number;
  private readonly getSettings: () => HookSettings;
  private readonly maxRecords: number;
  private readonly configCache = new Map<string, WorkspaceConfigCache>();
  private readonly reportedConfigErrors = new Map<string, string>();
  private readonly listeners = new Set<() => void>();
  private handlers: HookRuntimeHandlers = {};
  private records: HookRunRecord[] = [];
  private chain: Promise<unknown> = Promise.resolve();

  constructor(deps: HookRuntimeDeps) {
    this.backend = deps.backend;
    this.now = deps.now ?? Date.now;
    this.getSettings = deps.getSettings ?? getHookSettings;
    this.maxRecords = deps.maxRecords ?? 50;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): readonly HookRunRecord[] => this.records;

  recentErrors(): HookRunRecord[] {
    return this.records.filter(
      (record) =>
        record.status === "failed" ||
        record.status === "timeout" ||
        record.status === "vetoed",
    );
  }

  clearRecords() {
    if (this.records.length === 0) return;
    this.records = [];
    this.notify();
  }

  setHandlers(handlers: HookRuntimeHandlers) {
    this.handlers = handlers;
  }

  invalidateWorkspace(cwd?: string) {
    if (cwd) {
      this.configCache.delete(cwd);
      this.reportedConfigErrors.delete(cwd);
    } else {
      this.configCache.clear();
      this.reportedConfigErrors.clear();
    }
  }

  /** Wait for every queued hook dispatch to finish (tests and shutdown). */
  flush(): Promise<void> {
    return this.chain.then(() => undefined);
  }

  private notify() {
    for (const listener of this.listeners) listener();
  }

  private pushRecord(record: HookRunRecord) {
    this.records = [record, ...this.records].slice(0, this.maxRecords);
    this.notify();
  }

  private recordConfigError(cwd: string, event: HookEventName, message: string) {
    if (this.reportedConfigErrors.get(cwd) === message) return;
    this.reportedConfigErrors.set(cwd, message);
    this.pushRecord({
      id: `config:${this.now()}`,
      hookId: "(workspace config)",
      event,
      status: "failed",
      message,
      timestamp: this.now(),
      durationMs: 0,
    });
  }

  private async effectiveHooks(
    cwd: string,
    event: HookEventName,
  ): Promise<HookDefinition[]> {
    const settings = this.getSettings();
    if (!settings.enabled) return [];
    let workspace: WorkspaceConfigCache | undefined;
    if (settings.trustWorkspaceConfig) {
      workspace = this.configCache.get(cwd);
      if (!workspace) {
        try {
          const raw = await this.backend.loadWorkspaceConfig(cwd);
          const parsed =
            raw == null
              ? { config: { version: 1 as const, hooks: [] }, issues: [] }
              : parseHookConfig(raw);
          workspace = {
            hooks: parsed.config.hooks,
            issues: parsed.issues,
          };
          this.configCache.set(cwd, workspace);
          if (parsed.issues.length > 0) {
            this.recordConfigError(cwd, event, parsed.issues.join("; "));
          }
        } catch (error) {
          const message = `Could not load .vibegrid/hooks.json: ${
            error instanceof Error ? error.message : String(error)
          }`;
          this.recordConfigError(cwd, event, message);
          workspace = { hooks: [], issues: [message] };
        }
      }
    }
    return effectiveHookDefinitions(workspace?.hooks ?? [], settings);
  }

  /**
   * Run every hook matching one lifecycle event, deterministically in config
   * order. `gate` enables veto/modify semantics for gate-mode hooks only.
   */
  dispatch(
    event: HookEventName,
    context: HookEventContext,
    options: { gate?: boolean } = {},
  ): Promise<HookDispatchResult> {
    const run = this.chain.then(() => this.runEvent(event, context, options));
    this.chain = run.catch(() => undefined);
    return run;
  }

  private async runEvent(
    event: HookEventName,
    context: HookEventContext,
    options: { gate?: boolean },
  ): Promise<HookDispatchResult> {
    const hooks = await this.effectiveHooks(context.cwd, event);
    const matching = selectMatchingHooks(
      hooks,
      event,
      context.targets ?? [event],
    );
    const ran: HookRunRecord[] = [];
    let blocked = false;
    let reason: string | undefined;
    let promptSuffix = "";
    for (const hook of matching) {
      const payload: HookPayload = {
        event,
        hookId: hook.id,
        workspace: context.cwd,
        cwd: context.cwd,
        ...(context.sessionId ? { sessionId: context.sessionId } : {}),
        ...(context.provider ? { provider: context.provider } : {}),
        ...(context.turnId ? { turnId: context.turnId } : {}),
        timestamp: this.now(),
        data: context.data ?? {},
      };
      const { record, result, decision } = await runHookCommand(
        hook,
        payload,
        this.backend,
        { now: this.now },
      );
      let finalRecord = record;
      const gateEnabled = options.gate === true && hook.mode === "gate";
      if (gateEnabled) {
        const denied =
          result.exitCode === 2 || decision?.decision === "deny";
        if (denied) {
          const vetoReason =
            decision?.reason ||
            result.stderr.trim().slice(0, 500) ||
            `Hook ${hook.id} vetoed ${event}`;
          finalRecord = { ...record, status: "vetoed", message: vetoReason };
          blocked = true;
          reason = vetoReason;
        } else if (record.status === "failed" || record.status === "timeout") {
          if (hook.onFailure === "block") {
            const blockReason =
              record.message ?? `Hook ${hook.id} failed and blocked ${event}`;
            finalRecord = { ...record, status: "vetoed", message: blockReason };
            blocked = true;
            reason = blockReason;
          }
        } else if (
          decision?.decision === "modify" &&
          decision.promptSuffix &&
          event === "turn.before"
        ) {
          promptSuffix += decision.promptSuffix;
          finalRecord = {
            ...record,
            status: "modified",
            message: decision.reason ?? "Prompt modified by hook",
          };
        }
      }
      this.pushRecord(finalRecord);
      ran.push(finalRecord);
      if (blocked) break;
    }
    return {
      blocked,
      ...(reason ? { reason } : {}),
      ...(promptSuffix ? { promptSuffix } : {}),
      ran,
    };
  }

  /**
   * Observe one flushed HarnessEvent batch. Fires session.start, tool.request
   * (started/approval phases), and session.end. Gate vetoes on approval
   * requests deny the pending approval and surface a status line.
   */
  observeHarnessEvents(
    session: HookHarnessSession,
    events: readonly HarnessEvent[],
  ): void {
    const cwd = hookSessionCwd(session);
    for (const event of events) {
      const mapped = mapHarnessEventToHooks(event, session.harness);
      if (!mapped) continue;
      void this.dispatch(
        mapped.event,
        {
          cwd,
          sessionId: session.id,
          provider: session.harness,
          data: mapped.data,
          targets: mapped.targets,
        },
        { gate: mapped.canVeto },
      )
        .then((outcome) => {
          if (!outcome.blocked || mapped.approvalRequestId == null) return;
          const vetoReason = outcome.reason ?? "Denied by workspace hook";
          this.handlers.denyApproval?.(
            session.id,
            mapped.approvalRequestId,
            vetoReason,
          );
          const title =
            typeof mapped.data.title === "string" && mapped.data.title.trim()
              ? mapped.data.title
              : "tool request";
          this.handlers.status?.(
            session.id,
            `Workspace hook vetoed ${title}: ${vetoReason}`,
          );
        })
        .catch(() => undefined);
    }
  }

  /** `turn.before`: gate hooks may block the submission or append to the prompt. */
  runTurnBefore(context: {
    cwd: string;
    sessionId: string;
    provider: string;
    prompt: string;
    intent?: string;
  }): Promise<HookDispatchResult> {
    return this.dispatch(
      "turn.before",
      {
        cwd: context.cwd,
        sessionId: context.sessionId,
        provider: context.provider,
        data: {
          prompt: context.prompt,
          intent: context.intent ?? "default",
        },
      },
      { gate: true },
    );
  }

  /** `turn.after`: observation only; fires when a turn settles. */
  runTurnAfter(context: {
    cwd: string;
    sessionId: string;
    provider: string;
    status: string;
    text?: string;
    error?: string;
  }): Promise<HookDispatchResult> {
    return this.dispatch(
      "turn.after",
      {
        cwd: context.cwd,
        sessionId: context.sessionId,
        provider: context.provider,
        data: {
          status: context.status,
          text: context.text?.slice(0, 4_000),
          error: context.error,
        },
      },
      { gate: false },
    );
  }
}

/** Shared app runtime wired to the Tauri hook backend and settings store. */
export const hookRuntime = new HookRuntime({
  backend: tauriHookBackend,
  getSettings: getHookSettings,
});

export function useHookRecords(): readonly HookRunRecord[] {
  return useSyncExternalStore(
    hookRuntime.subscribe,
    hookRuntime.getSnapshot,
    hookRuntime.getSnapshot,
  );
}
