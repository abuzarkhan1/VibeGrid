import { dropContextWindow, type ContextUsage } from "./contextUsage";
import type { BackgroundTaskInfo } from "./backgroundTasks";
import type { UserQuestionPrompt } from "./userQuestion";
import type { HandoffComposerCard } from "./handoff";
import type { InboxComposerCard } from "../../inbox/model/githubTasks";
import type { InboxAskContext } from "../../inbox/model/inboxAsk";
import type { NoteCardMeta, NoteComposerCard } from "../../notes";
import type { OrchestrationProposal } from "../../orchestration/model/orchestrationPlan";
import type { LinkedWorkItemUpdateCard } from "../../inbox/model/linkedWorkItemActivity";
import {
  defaultSessionChoice,
  firstEnabledHarness,
  preferredModelId,
  preferredModelSettings,
  resolveModel,
} from "./models";
import { loadProjectProviderSettings } from "./projectProviders";

export type HarnessId =
  | "claude"
  | "codex"
  | "cursor"
  | "grok"
  | "opencode"
  | "pi"
  | "omp"
  | "fx"
  | "hermes"
  | "antigravity"
  | "devin"
  | "kimi"
  | "commandcode"
  | "minimax"
  | "alysis"
  | "stepcode"
  | "codebuddy";

export const HARNESSES: HarnessId[] = [
  "claude",
  "codex",
  "cursor",
  "grok",
  "opencode",
  "pi",
  "omp",
  "fx",
  "hermes",
  "antigravity",
  "devin",
  "kimi",
  "commandcode",
  "minimax",
  "alysis",
  "stepcode",
  "codebuddy",
];

export type BlockRole =
  | "user"
  | "assistant"
  | "image"
  | "reasoning"
  | "tool"
  | "approval"
  | "tasks"
  | "plan"
  | "system"
  | "handoff";

export type MonoSpawnedSession = {
  sessionId: string;
  cwd: string;
  title: string;
  harness: HarnessId;
  model: string;
};

export type TaskListItemStatus =
  "pending" | "in_progress" | "completed" | "cancelled";

export type TaskListItem = {
  id?: string;
  text: string;
  status: TaskListItemStatus;
};

export type TaskListMeta = {
  key?: string;
  providerSessionId?: string;
  explanation?: string;
  items: TaskListItem[];
};

export type TurnIntent = "default" | "plan" | "build" | "orchestrate";
export type EditedResendRejection = {
  providerRewound: boolean;
};
export type ComposerTurnOptions = {
  followUpBehavior?: "queue" | "steer";
  intent?: TurnIntent;
  resendEdited?: boolean;
  onResendRejected?: (recovery: EditedResendRejection) => void;
  draftBlockId?: string;
};

export type PlanStatus = "streaming" | "ready" | "building" | "built";

export type PlanBlockMeta = {
  key?: string;
  status: PlanStatus;
  originalText?: string;
  approvedText?: string;
  edited?: boolean;
};

export type ModelTarget = {
  harness: HarnessId;
  model: string;
  modelSettings: Record<string, string>;
};

export type PlanBuildTarget = ModelTarget;

export type HandoffStatus = "preparing" | "ready";

export type HandoffMeta = {
  from: HarnessId;
  to: HarnessId;
  status: HandoffStatus;
  pending?: boolean;
  fromAccount?: string;
  toAccount?: string;
};

export type BtwMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: number;
  blocks?: Block[];
};

export type BtwThreadStatus = "running" | "ready" | "error";

export type BtwThread = {
  id: string;
  sourceEndBlockId: string;
  createdAt: number;
  updatedAt: number;
  status: BtwThreadStatus;
  messages: BtwMessage[];
  harness?: HarnessId;
  model?: string;
  modelSettings?: Record<string, string>;
  providerThreadId?: string;
  error?: string;
  pendingBlocks?: Block[];
};

export type SecondOpinionMeta = {
  from: HarnessId;
  to: HarnessId;
  request?: string;
  files?: number;
  kind?: "handoff";
};

export type InterjectionSeverity = "nit" | "concern" | "blocker";

export type InterjectionMeta = {
  customType: string;
  severity?: InterjectionSeverity;
};

export type ToolPreviewKind = "read" | "write" | "shell" | "search";

export type ToolPreviewLineKind = "add" | "del" | "context";

export type ToolPreviewLine = {
  number?: number;
  kind: ToolPreviewLineKind;
  text: string;
};

export type ToolPreview = {
  kind: ToolPreviewKind;
  title?: string;
  path?: string;
  fileName?: string;
  startLine?: number;
  additions?: number;
  deletions?: number;
  contentOnly?: boolean;
  query?: string;
  lines?: ToolPreviewLine[];
  output?: string;
};

export type AgentStepKind = "tool" | "message" | "reasoning";

export type AgentStep = {
  id: string;
  kind: AgentStepKind;
  text: string;
  toolKind?: string;
  status?: string;
  detail?: string;
  detailOmitted?: boolean;
  preview?: ToolPreview;
};

export type AgentRunMeta = {
  name: string;
  agentType?: string;
  model?: string;
  steps: AgentStep[];
};

export type AttachmentKind = "image" | "audio" | "file";

export type GeneratedImageMeta = {
  path: string;
  name: string;
  mimeType: string;
  size: number;
  alt?: string;
};

export type Attachment = {
  copyFromPath?: boolean;
  id: string;
  name: string;
  mimeType: string;
  kind: AttachmentKind;
  size: number;
  path?: string;
  data?: string;
  previewUrl?: string;
};

export type MonoSessionCompletion = {
  sessionId: string;
  title: string;
  status: "completed" | "failed" | "cancelled";
  sessionCount?: number;
};

export type QueuedMessage = {
  id: string;
  blockId?: string;
  text: string;
  attachments: Attachment[];
  noteCard?: NoteComposerCard;
  handoffCard?: HandoffComposerCard;
  intent?: TurnIntent;
  monoSessionCompletion?: MonoSessionCompletion;
  goalContinuation?: boolean;
  steerWhenReady?: boolean;
  error?: string;
};

export type MessageQueueStatus = "active" | "paused" | "resuming";

export type UsageLimit = {
  resetsAt?: number;
  outOfCredits?: boolean;
  resumeAtReset?: boolean;
};

export type RateLimitWarning = {
  utilization?: number;
  resetsAt?: number;
};

export type TurnModel = {
  harness: HarnessId;
  id: string;
  name: string;
};

export type TurnMetrics = {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  cacheHitPercent?: number;
  reportedCostUsd?: number;
  credits?: number;
};

export type Block = {
  id: string;
  role: BlockRole;
  text: string;
  image?: GeneratedImageMeta;
  attachments?: Attachment[];
  streaming?: boolean;
  startedAt?: number;
  durationMs?: number;
  sentAt?: number;
  turnModel?: TurnModel;
  providerTurnId?: string;
  draft?: boolean;
  vibegrid?: boolean;
  intent?: Extract<TurnIntent, "plan" | "orchestrate">;
  appRequestId?: string;
  turnMetrics?: TurnMetrics;
  tool?: {
    callId?: string;
    title?: string;
    kind?: string;
    status?: string;
    detail?: string;
    detailOmitted?: boolean;
    preview?: ToolPreview;
    paths?: string[];
    background?: boolean;
  };
  approval?: {
    requestId: number;
    decided?: "allow" | "deny" | "cancelled";
  };
  agentRun?: AgentRunMeta;
  taskList?: TaskListMeta;
  plan?: PlanBlockMeta;
  orchestration?: OrchestrationProposal;
  orchestrationLeadId?: string;
  internal?: boolean;
  monoSessionCompletion?: MonoSessionCompletion;
  monoSpawnedSessions?: MonoSpawnedSession[];
  handoff?: HandoffMeta;
  secondOpinion?: SecondOpinionMeta;
  btwThreads?: BtwThread[];
  noteCard?: NoteCardMeta;
  artifactCards?: import("../../artifacts/artifacts").ArtifactCard[];
  canvasCards?: import("../../canvas/model/types").CanvasTurnHistoryCard[];
  ciContext?: string;
  interjection?: InterjectionMeta;
  notice?: "error" | "interrupt";
  statusKey?: string;
  monoHabit?: { id: string; name: string; at: number };
  monoCard?: import("../../vibes/model/vibeCards").VibeCard;
  monoReaction?: string;
};

export function isUserTurnStart(
  block: Block,
  queuedMessages: readonly Pick<QueuedMessage, "id" | "blockId">[] = [],
): boolean {
  return (
    block.role === "user" &&
    !block.draft &&
    !block.internal &&
    !(block.sentAt != null && block.startedAt == null) &&
    !queuedMessages.some(
      (message) => (message.blockId ?? message.id) === block.id,
    )
  );
}

export type RuntimeMode =
  "supervised" | "auto-accept-edits" | "auto" | "full-access";

export type LinkedWorkItem = {
  kind: "issue" | "pr";
  repo: string;
  number: number;
  url: string;
};

export const RUNTIME_MODES: RuntimeMode[] = [
  "supervised",
  "auto-accept-edits",
  "auto",
  "full-access",
];

export const DEFAULT_RUNTIME_MODE: RuntimeMode = "supervised";

export function nextRuntimeMode(mode: RuntimeMode): RuntimeMode {
  const index = RUNTIME_MODES.indexOf(mode);
  return (
    RUNTIME_MODES[(index + 1) % RUNTIME_MODES.length] ?? DEFAULT_RUNTIME_MODE
  );
}

export const RUNTIME_MODE_LABEL: Record<RuntimeMode, string> = {
  supervised: "Supervised",
  "auto-accept-edits": "Auto-accept edits",
  auto: "Auto",
  "full-access": "Full access",
};

export const RUNTIME_MODE_HINT: Record<RuntimeMode, string> = {
  supervised: "Ask before commands and file changes.",
  "auto-accept-edits": "Auto-approve edits, ask before other actions.",
  auto: "An AI reviewer can approve or deny actions.",
  "full-access":
    "Allow commands, edits, and supported MCP confirmations in non-plan turns without prompts.",
};

const UNENFORCED_ACCESS: Partial<Record<HarnessId, string>> = {
  pi: "Pi has no permission system, so it always runs with your full permissions. Plan mode limits it to read-only tools.",
  omp: "omp has no permission system, so it always runs with your full permissions. Plan mode limits it to read-only tools.",
  fx: "VibeGrid approves every fx request outside Plan mode. Limit what fx may do with its own /permissions rules.",
};

export function unenforcedAccessNotice(harness: HarnessId): string | undefined {
  return UNENFORCED_ACCESS[harness];
}

const NO_AI_REVIEWER: ReadonlySet<HarnessId> = new Set<HarnessId>([
  "cursor",
  "hermes",
  "antigravity",
  "kimi",
  "commandcode",
  "minimax",
  "alysis",
  "codebuddy",
]);

export function runtimeModeHint(mode: RuntimeMode, harness?: HarnessId): string {
  if (mode === "auto" && harness === "opencode") {
    return "No AI reviewer for OpenCode. Auto-approves reads and edits, asks before other actions.";
  }
  if (mode === "auto" && harness === "stepcode") {
    return "No AI reviewer for Step Code. Its own rules approve routine work and ask before dangerous commands.";
  }
  if (mode === "auto" && harness && NO_AI_REVIEWER.has(harness)) {
    return `No AI reviewer for ${HARNESS_TITLE[harness]}. Asks before commands and file changes.`;
  }
  return RUNTIME_MODE_HINT[mode];
}

export type WorkspaceMode = "current" | "worktree";

export type TurnState =
  "idle" | "starting" | "running" | "interrupted" | "failed" | "completed";

export type SessionCreationSource =
  "user" | "agent" | "automation" | "subagent";

export type FleetMetadata = {
  launchGroupId: string;
  paneIndex: number;
  autonomous: boolean;
};

export function sanitizeFleetMetadata(
  value: unknown,
): FleetMetadata | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return undefined;
  const fleet = value as Record<string, unknown>;
  if (
    typeof fleet.launchGroupId !== "string" ||
    !/^[A-Za-z0-9_-]{1,80}$/.test(fleet.launchGroupId) ||
    typeof fleet.paneIndex !== "number" ||
    !Number.isInteger(fleet.paneIndex) ||
    fleet.paneIndex < 0 ||
    fleet.paneIndex > 15 ||
    typeof fleet.autonomous !== "boolean"
  )
    return undefined;
  return {
    launchGroupId: fleet.launchGroupId,
    paneIndex: fleet.paneIndex,
    autonomous: fleet.autonomous,
  };
}

export type Session = {
  sidebarHidden?: boolean;
  quickLaunchAccepted?: boolean;
  orchestrationLeadId?: string;
  inboxAsk?: InboxAskContext;
  id: string;
  harness: HarnessId;
  model: string;
  modelSettings: Record<string, string>;
  runtimeMode: RuntimeMode;
  title: string;
  cwd: string;
  blocks: Block[];
  monoTranscript?: { before: number | null; firstBlockId: string | null };
  busy?: boolean;
  turnReady?: boolean;
  turnState?: TurnState;
  turnStateAt?: number;
  pendingRequest?: string;
  backgroundTasks?: string[];
  backgroundTaskInfos?: BackgroundTaskInfo[];
  queuedMessages?: QueuedMessage[];
  queueStatus?: MessageQueueStatus;
  editingQueuedMessageId?: string;
  sendingQueuedMessageId?: string;
  usageLimit?: UsageLimit;
  rateLimitWarning?: RateLimitWarning;
  ephemeral?: boolean;
  providerSessionId?: string;
  providerAccountId?: string;
  fleet?: FleetMetadata;
  context?: ContextUsage;
  compactionBrief?: string;
  pendingSwitch?: PendingHarnessSwitch;
  accountHandoffRollback?: PendingHarnessSwitch;
  branch?: string;
  worktreeCwd?: string;
  workspaceMode?: WorkspaceMode;
  worktreeBase?: string;
  worktreePreparing?: boolean;
  worktreeRemoved?: boolean;
  composerSeed?: string;
  inboxCard?: InboxComposerCard;
  linkedWorkItem?: LinkedWorkItem;
  automationId?: string;
  sourceSessionId?: string;
  creationSource?: SessionCreationSource;
  parentSessionId?: string;
  linkedWorkItemUpdateCard?: LinkedWorkItemUpdateCard;
  noteCard?: NoteComposerCard;
  handoffCard?: HandoffComposerCard;
  pendingQuestion?: UserQuestionPrompt;
};

export type PendingHarnessSwitch = {
  from: HarnessId;
  fromModel: string;
  fromSettings: Record<string, string>;
  fromProviderSessionId?: string;
  fromProviderAccountId?: string;
  skipOutgoingRecap?: boolean;
};

export const HARNESS_LABEL: Record<HarnessId, string> = {
  claude: "claude",
  codex: "codex",
  cursor: "cursor",
  grok: "grok",
  opencode: "opencode",
  pi: "pi",
  omp: "omp",
  fx: "fx",
  hermes: "hermes",
  antigravity: "antigravity",
  devin: "devin",
  kimi: "kimi",
  commandcode: "commandcode",
  minimax: "minimax",
  alysis: "alysis",
  stepcode: "stepcode",
  codebuddy: "workbuddy",
};

export const HARNESS_TITLE: Record<HarnessId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  grok: "Grok Build",
  opencode: "OpenCode",
  pi: "Pi",
  omp: "omp",
  fx: "fx",
  hermes: "Hermes Agent",
  antigravity: "Antigravity",
  devin: "Devin",
  kimi: "Kimi Code",
  commandcode: "Command Code",
  minimax: "MiniMax Code",
  alysis: "Alysis Code",
  stepcode: "Step Code",
  codebuddy: "WorkBuddy Code",
};

// EXTERNAL(fx ACP): The fx ACP provider rejects attachment prompt blocks, so attachment support
// must be disabled for the fx harness.
export function harnessSupportsAttachments(id: HarnessId): boolean {
  return id !== "fx";
}

export function newSession(
  harness: HarnessId = "claude",
  cwd = "~",
  model?: string,
  runtimeMode: RuntimeMode = DEFAULT_RUNTIME_MODE,
  modelSettings?: Record<string, string>,
): Session {
  const resolved = resolveModel(harness, model ?? preferredModelId(harness));
  return {
    id: crypto.randomUUID(),
    harness,
    model: resolved.id,
    modelSettings: preferredModelSettings(resolved, modelSettings),
    runtimeMode,
    title: HARNESS_LABEL[harness],
    cwd,
    blocks: [],
  };
}

export function newDefaultSession(
  cwd = "~",
  runtimeMode: RuntimeMode = DEFAULT_RUNTIME_MODE,
): Session {
  const choice = defaultSessionChoice(cwd);
  return newSession(choice.harness, cwd, choice.model, runtimeMode);
}

function projectSessionChoice(
  seed: Pick<Session, "harness" | "model"> | undefined,
  cwd: string,
): { harness: HarnessId; model?: string } {
  const project = loadProjectProviderSettings(cwd);
  const seedHarness = seed?.harness ?? "claude";
  const harness = firstEnabledHarness(
    cwd,
    project.defaultHarness ?? seedHarness,
  );
  const model =
    project.models?.[harness] ??
    (project.defaultHarness === harness ? project.defaultModel : undefined) ??
    (project.defaultHarness == null && harness === seedHarness
      ? seed?.model
      : undefined);
  return { harness, model };
}

export function newSessionForProject(
  seed: Session | undefined,
  cwd: string,
): Session {
  const { harness, model } = projectSessionChoice(seed, cwd);
  const carriesSeed =
    model != null && model === seed?.model && harness === seed?.harness;
  return newSession(
    harness,
    cwd,
    model,
    seed?.runtimeMode,
    carriesSeed ? seed?.modelSettings : undefined,
  );
}

export function retargetSessionToProject(
  session: Session,
  cwd: string,
): Session {
  const { harness, model } = projectSessionChoice(session, cwd);
  const resolved = resolveModel(harness, model ?? preferredModelId(harness));
  const carriesSeed =
    model != null && model === session.model && harness === session.harness;
  return {
    ...session,
    cwd,
    harness,
    model: resolved.id,
    modelSettings: preferredModelSettings(
      resolved,
      carriesSeed ? session.modelSettings : undefined,
    ),
    title: HARNESS_LABEL[harness],
    ...(harness === session.harness
      ? {}
      : { providerSessionId: undefined, providerAccountId: undefined }),
    ...(cwd === session.cwd ? {} : { providerAccountId: undefined }),
    ...(resolved.id === session.model
      ? {}
      : { context: dropContextWindow(session.context) }),
  };
}

export function newSessionLike(
  seed: Session | undefined,
  cwd: string,
): Session {
  return newSession(
    seed?.harness ?? "claude",
    cwd,
    seed?.model,
    seed?.runtimeMode,
    seed?.modelSettings,
  );
}

export function titleFromPrompt(
  prompt: string,
  harness: HarnessId,
  attachments: Attachment[] = [],
): string {
  const line = prompt.trim().split(/\r?\n/)[0]?.trim() ?? "";
  const fromFiles =
    !line && attachments.length > 0
      ? attachments
          .map((file) => file.name)
          .filter(Boolean)
          .slice(0, 3)
          .join(", ")
      : "";
  const seed = line || fromFiles;
  if (!seed) return HARNESS_LABEL[harness];
  const max = 72;
  const short = seed.length > max ? `${seed.slice(0, max - 1)}…` : seed;
  return formatSessionTitle(harness, short);
}

export function formatSessionTitle(harness: HarnessId, title: string): string {
  const trimmed = title.trim();
  if (!trimmed) return HARNESS_LABEL[harness];
  return `${HARNESS_LABEL[harness]} · ${trimmed}`;
}

export function canReplaceSessionTitle(
  current: string,
  harness: HarnessId,
  seed: string,
): boolean {
  return (
    current === seed ||
    current === HARNESS_LABEL[harness] ||
    current === HARNESS_TITLE[harness]
  );
}

export function hasPendingApproval(blocks: Block[]): boolean {
  return blocks.some((block) => block.approval && !block.approval.decided);
}

export function sessionNeedsInput(session: Session): boolean {
  return (
    !session.worktreeRemoved &&
    (hasPendingApproval(session.blocks) || session.pendingQuestion != null)
  );
}

export function sessionDraftBlock(
  session: Pick<Session, "blocks">,
): Block | undefined {
  return session.blocks.find((block) => block.role === "user" && block.draft);
}

export function removeSessionDraft(
  session: Session,
  draftBlockId: string,
): Session | undefined {
  const draft = session.blocks.find(
    (block) =>
      block.id === draftBlockId && block.role === "user" && block.draft,
  );
  if (!draft) return undefined;
  const blocks = session.blocks.filter((block) => block.id !== draftBlockId);
  const draftTitle = titleFromPrompt(
    draft.text,
    session.harness,
    draft.attachments,
  );
  return {
    ...session,
    blocks,
    title:
      blocks.length === 0 && session.title === draftTitle
        ? HARNESS_LABEL[session.harness]
        : session.title,
  };
}

export function sessionDisplayTitle(title: string, harness: HarnessId): string {
  const prefix = `${HARNESS_LABEL[harness]} · `;
  if (title.startsWith(prefix)) return title.slice(prefix.length);
  if (title === HARNESS_LABEL[harness] || title === HARNESS_TITLE[harness]) {
    return "New session";
  }
  return title;
}

export function sessionWorkCwd(session: {
  cwd: string;
  worktreeCwd?: string;
}): string {
  return session.worktreeCwd || session.cwd;
}
