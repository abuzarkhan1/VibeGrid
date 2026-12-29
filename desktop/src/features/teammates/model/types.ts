export const TEAMMATE_PRODUCT_NAME = "Crew";
export const TEAMMATE_MAIN_NAME = "Lead";
export const TEAMMATE_MAIN_ROLE = "Coordinates your crew and routes work";

export type TeammateKind = "main" | "specialist";
export type TeammateAutonomy = "auto" | "ask";
export type TeammateStatus = "idle" | "working" | "waiting" | "paused";
export type TeammateRecapMode = "request" | "task";

export type MascotShape =
  | "vibegrid"
  | "circle"
  | "square"
  | "pill"
  | "triangle"
  | "hexagon"
  | "gem"
  | "clover"
  | "star"
  | "drop"
  | "heart";

export type TeammateMascot = {
  shape: MascotShape;
  color: string;
};

export type TeammateScope = {
  projects: "all" | string[];
  paths: string[];
};

export type TeammateModelSelection = {
  harness: string;
  model: string;
  modelSettings?: Record<string, string>;
};

export type PinnedSkill = {
  name: string;
  path: string;
};

export type ApprovalRule = {
  command: string;
  createdAt: number;
};

export type TeammateProfile = {
  id: string;
  kind: TeammateKind;
  name: string;
  role: string;
  mascot: TeammateMascot;
  scope: TeammateScope;
  chatModelSelection: TeammateModelSelection;
  taskModelSelection?: TeammateModelSelection;
  autonomy: TeammateAutonomy;
  pinnedSkills: PinnedSkill[];
  pinned: boolean;
  sessionId: string;
  status: TeammateStatus;
  revision: number;
  createdAt: number;
  updatedAt: number;
  instructions: string;
  memory: string;
  requestId?: string;
  readAt?: number;
  markedUnread?: boolean;
  rules: ApprovalRule[];
};

export type TeammateSettings = {
  recapMode: TeammateRecapMode;
  controlWithoutAsking: boolean;
  mergeProofEnabled: boolean;
  maxParallelTasks: number;
  floatingTrayEnabled: boolean;
};

export type TeammateDelegationState =
  | "awaiting-start"
  | "sent"
  | "working"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled";

export type TeammateDelegation = {
  delegationId: string;
  requestId: string;
  rootId: string;
  depth: number;
  chain: string[];
  fromTeammateId: string;
  fromSessionId: string;
  fromTurnId?: string;
  toTeammateId: string;
  toSessionId: string;
  messageId: string;
  brief: string;
  sourceMessages: string[];
  humanRooted: boolean;
  state: TeammateDelegationState;
  resultSummary?: string;
  taskIds: string[];
  reportedAt?: number;
  reportMessageId?: string;
  createdAt: number;
  startedAt?: number;
  settledAt?: number;
  updatedAt: number;
};

export type TeammateTaskState =
  | "queued"
  | "starting"
  | "working"
  | "waiting"
  | "idle"
  | "completed"
  | "failed"
  | "cancelled";

export type TeammateTaskProgress = {
  steps?: { id?: string; text: string; done?: boolean }[];
  currentStep?: string;
  startedAt?: number;
  pr?: {
    number: number;
    url: string;
    state: "open" | "closed" | "merged";
    isDraft?: boolean;
    headSha?: string;
    baseBranch?: string;
  };
  attention?: string;
  recapAttempts?: number;
  lastRecapAttemptAt?: number;
  recapKey?: string;
  recapDeliveredAt?: number;
  recapFallbackAt?: number;
  selfStep?: boolean;
  brief?: string;
  endedAt?: number;
  shipCardId?: string;
  mergeCardId?: string;
  appliedLocalAt?: number;
  worktreeCleanedAt?: number;
  worktreeError?: string;
  visualProof?: Array<{
    id: string;
    label: string;
    path: string;
    kind: "before" | "after" | "capture";
    capturedAt: number;
  }>;
  branch?: string;
  baseRef?: string;
  [key: string]: unknown;
};

export type QueueReasonCode =
  | "browser-lock"
  | "worktree-lock"
  | "concurrency-cap"
  | "rate-limit"
  | "teammate-busy";

export type TeammateTask = {
  taskId: string;
  teammateId: string;
  sourceMessageId?: string;
  delegationTurnId?: string;
  targetProjectCwd: string;
  workerSessionId?: string;
  title: string;
  taskKey?: string;
  branch?: string;
  worktreeCwd?: string;
  state: TeammateTaskState;
  queueReason?: string;
  queueReasonCode?: QueueReasonCode;
  holderTeammateId?: string;
  progress?: TeammateTaskProgress;
  resultSummary?: string;
  stoppedByUser: boolean;
  revision: number;
  createdAt: number;
  updatedAt: number;
};

export type TeammateCardKind =
  | "mate-suggestions"
  | "mate-proposal"
  | "delegation-start"
  | "git-init"
  | "ship-pr"
  | "merge-pr"
  | "created";

export type TeammateCard = {
  cardId: string;
  sessionId: string;
  teammateId?: string;
  kind: TeammateCardKind | string;
  payload: Record<string, unknown>;
  optionId?: string;
  label?: string;
  outcome?: Record<string, unknown>;
  resolvedAt?: number;
  messageId?: string;
  createdAt: number;
  updatedAt: number;
};

export type TeammateReaction = {
  sessionId: string;
  messageId: string;
  emoji: string;
  actor: "user" | "teammate";
  createdAt: number;
};

export type TeammateWatch = {
  watchId: string;
  teammateId: string;
  sessionId: string;
  title: string;
  prompt: string;
  enabled: boolean;
  schedule: { type: string; [key: string]: unknown };
  watchGate?: Record<string, unknown> | null;
  watchGateState?: Record<string, unknown> | null;
  lastRunAt?: number;
  nextRunAt?: number;
  lastOutcome?: string;
  createdAt: number;
  updatedAt: number;
};

export type TeammateMemoryCursor = {
  teammateId: string;
  messageId?: string;
  messageCreatedAt?: number;
  reviewedAt?: number;
};

export type TeammatesSnapshot = {
  profiles: TeammateProfile[];
  settings: TeammateSettings;
  delegations: TeammateDelegation[];
  tasks: TeammateTask[];
  cards: TeammateCard[];
  reactions: TeammateReaction[];
  watches: TeammateWatch[];
  legacyImported: boolean;
  fetchedAt: number;
};

export type TeammateOutboxItem = {
  requestKey: string;
  teammateId: string;
  sessionId: string;
  kind: string;
  prompt: string;
  payload: Record<string, unknown>;
  createdAt: number;
};

export type CreateTeammateInput = {
  requestId?: string;
  id?: string;
  sessionId?: string;
  kind?: TeammateKind;
  name: string;
  role?: string;
  mascot?: TeammateMascot;
  scope?: TeammateScope;
  instructions?: string;
  chatHarness?: string;
  chatModel?: string;
  chatModelSettings?: Record<string, string>;
  taskHarness?: string;
  taskModel?: string;
  taskModelSettings?: Record<string, string>;
  autonomy?: TeammateAutonomy;
  pinnedSkills?: PinnedSkill[];
  pinned?: boolean;
  legacyProject?: string;
};

export type UpdateTeammateInput = {
  name?: string;
  role?: string;
  mascot?: TeammateMascot;
  scope?: TeammateScope;
  instructions?: string;
  chatHarness?: string;
  chatModel?: string;
  chatModelSettings?: Record<string, string>;
  clearChatModelSettings?: boolean;
  taskHarness?: string;
  taskModel?: string;
  taskModelSettings?: Record<string, string>;
  clearTaskModel?: boolean;
  autonomy?: TeammateAutonomy;
  pinnedSkills?: PinnedSkill[];
  pinned?: boolean;
  status?: TeammateStatus;
};

export type UpdateTeammateSettingsInput = {
  recapMode?: TeammateRecapMode;
  controlWithoutAsking?: boolean;
  mergeProofEnabled?: boolean;
  maxParallelTasks?: number;
  floatingTrayEnabled?: boolean;
};

export type TeammateEventPayload = {
  kind: string;
  at?: number;
  profile?: TeammateProfile;
  id?: string;
  status?: TeammateStatus;
  settings?: TeammateSettings;
  delegation?: TeammateDelegation;
  task?: TeammateTask;
  card?: TeammateCard;
  sessionId?: string;
  messageId?: string;
  reactions?: TeammateReaction[];
  teammateId?: string;
  readAt?: number;
  markedUnread?: boolean;
  rules?: ApprovalRule[];
  watch?: TeammateWatch;
  watchId?: string;
};
