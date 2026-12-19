export type HookEventName =
  | "session.start"
  | "turn.before"
  | "turn.after"
  | "tool.request"
  | "session.end";

export const HOOK_EVENTS: readonly HookEventName[] = [
  "session.start",
  "turn.before",
  "turn.after",
  "tool.request",
  "session.end",
];

export type HookMode = "observe" | "gate";

export type HookFailurePolicy = "continue" | "block";

export type HookDefinition = {
  id: string;
  event: HookEventName;
  command: string;
  matcher?: string;
  timeoutMs?: number;
  mode?: HookMode;
  onFailure?: HookFailurePolicy;
  enabled?: boolean;
};

export type HookConfigFile = {
  version: 1;
  hooks: HookDefinition[];
};

export type HookSettings = {
  enabled: boolean;
  trustWorkspaceConfig: boolean;
  hooks: HookDefinition[];
};

export type HookPayload = {
  event: HookEventName;
  hookId: string;
  workspace: string;
  cwd: string;
  sessionId?: string;
  provider?: string;
  turnId?: string;
  timestamp: number;
  data: Record<string, unknown>;
};

export type HookCommandRequest = {
  command: string;
  cwd: string;
  timeoutMs: number;
  env: Record<string, string>;
  stdin: string;
};

export type HookCommandResult = {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
  error?: string;
};

export type HookDecision = {
  decision?: "allow" | "deny" | "modify";
  reason?: string;
  promptSuffix?: string;
};

export type HookRecordStatus =
  | "ok"
  | "failed"
  | "timeout"
  | "vetoed"
  | "modified";

export type HookRunRecord = {
  id: string;
  hookId: string;
  event: HookEventName;
  sessionId?: string;
  status: HookRecordStatus;
  message?: string;
  timestamp: number;
  durationMs: number;
};

export type HookEventContext = {
  cwd: string;
  sessionId?: string;
  provider?: string;
  turnId?: string;
  data?: Record<string, unknown>;
  targets?: readonly string[];
};

export type HookDispatchResult = {
  blocked: boolean;
  reason?: string;
  promptSuffix?: string;
  ran: HookRunRecord[];
};
