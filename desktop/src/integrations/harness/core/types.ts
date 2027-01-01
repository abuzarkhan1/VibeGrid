import type {
  AgentStepKind,
  Attachment,
  InterjectionMeta,
  RuntimeMode,
  TaskListItem,
  ToolPreview,
  TurnIntent,
  TurnMetrics,
} from "../../../features/sessions/model/session";
import type { UserQuestion } from "../../../features/sessions/model/userQuestion";
import type { CacheObservation } from "../../../features/sessions/model/claudeCache";
import type { BackgroundTaskInfo } from "../../../features/sessions/model/backgroundTasks";

export type HarnessEvent =
  | { type: "session.started" }
  | { type: "session.ended"; code?: number | null }
  | { type: "session.error"; message: string }
  | { type: "session.providerBound"; providerSessionId: string }
  | { type: "turn.started"; providerTurnId: string }
  | { type: "turn.ready" }
  | {
      type: "session.configChanged";
      model?: string;
      modelSettings?: Record<string, string>;
    }
  | { type: "status"; text: string; key?: string }
  | { type: "usage.limited"; resetsAt?: number }
  | {
      type: "rate_limit.warning";
      warning: { utilization?: number; resetsAt?: number } | null;
    }
  | { type: "background.updated"; tasks: BackgroundTaskInfo[] }
  | ({ type: "interjection"; text: string } & InterjectionMeta)
  | { type: "message.delta"; text: string }
  | { type: "message.completed" }
  | {
      type: "image.generated";
      itemId: string;
      data: string;
      name: string;
      alt?: string;
    }
  | {
      type: "image.generated";
      itemId: string;
      path: string;
      name: string;
      mimeType: string;
      size: number;
      alt?: string;
    }
  | { type: "reasoning.delta"; text: string }
  | { type: "reasoning.completed" }
  | {
      type: "tool.started";
      agentModel?: string;
      callId: string;
      title: string;
      kind?: string;
      status?: string;
      background?: boolean;
      preview?: ToolPreview;
      paths?: string[];
    }
  | {
      type: "tool.updated";
      agentModel?: string;
      callId: string;
      title?: string;
      kind?: string;
      status?: string;
      detail?: string;
      preview?: ToolPreview;
      paths?: string[];
    }
  | {
      type: "agent.step";
      callId: string;
      stepId: string;
      kind: AgentStepKind;
      text: string;
      toolKind?: string;
      status?: string;
      detail?: string;
      preview?: ToolPreview;
      agentName?: string;
      agentType?: string;
    }
  | {
      type: "approval.requested";
      requestId: number;
      title: string;
      kind?: string;
      callId?: string;
      preview?: ToolPreview;
      command?: string;
    }
  | {
      type: "approval.resolved";
      requestId: number;
      decision: "allow" | "deny" | "cancelled";
    }
  | {
      type: "question.asked";
      requestId: number;
      title?: string;
      questions: UserQuestion[];
      callId?: string;
      autoResolveAt?: number;
    }
  | {
      type: "question.updated";
      requestId: number;
      autoResolveAt?: number;
    }
  | {
      type: "question.resolved";
      requestId: number;
      decision: "answered" | "skipped" | "cancelled";
    }
  | {
      type: "tasks.updated";
      key?: string;
      explanation?: string;
      merge?: boolean;
      authoritative?: boolean;
      providerSessionId?: string;
      clear?: boolean;
      items: TaskListItem[];
    }
  | {
      type: "plan";
      text: string;
      key?: string;
      append?: boolean;
      streaming?: boolean;
    }
  | {
      type: "context";
      used?: number;
      window?: number;
      cache?: CacheObservation;
    }
  | ({ type: "turn.metrics" } & TurnMetrics)
  | { type: "turn.credits"; amount: number };

export type ApprovalDecision = "allow" | "deny";

export class TurnNotReadyError extends Error {}

export type HarnessSessionInput = {
  sessionId: string;
  cwd: string;
  model: string;
  modelSettings?: Record<string, string>;
  providerAccountId?: string;
  runtimeMode: RuntimeMode;
  ephemeral?: boolean;
  codexStore?: "mono";
  intent?: TurnIntent;
  controlsAgents?: boolean;
  appAccess?: boolean;
  teammateTurn?: boolean;
  additionalFolders?: readonly string[];
  onEvent: (event: HarnessEvent) => void;
};

export type SendTurnInput = HarnessSessionInput & {
  text: string;
  attachments?: Attachment[];
  signal?: AbortSignal;
  onAccepted?: () => void;
};

export type CompactContextInput = HarnessSessionInput;

export type SteerTurnInput = {
  sessionId: string;
  cwd: string;
  model: string;
  modelSettings?: Record<string, string>;
  text: string;
  attachments?: Attachment[];
  signal?: AbortSignal;
};

export type RewindLastTurnInput = CompactContextInput & {
  providerTurnId?: string;
  text?: string;
  attachments?: Attachment[];
};

export type RewindLastTurnResult = {
  submitted: boolean;
};

export type ForkFromTurnInput = CompactContextInput & {
  turnText: string;
  providerTurnId?: string;
};

export type ForkFromTurnResult = {
  providerSessionId: string;
};
