import type { CiRepairRequest } from "../../features/inbox/model/ciRepair";
import type { NoteComposerCard } from "../../features/notes";
import type { ControlOutcome } from "../../features/orchestration/model/orchestration";
import type { OrchestrationProposal } from "../../features/orchestration/model/orchestrationPlan";
import type { HandoffComposerCard } from "../../features/sessions/model/handoff";
import type {
  Attachment,
  Block,
  ComposerTurnOptions,
  LinkedWorkItem,
  PlanBuildTarget,
  SecondOpinionMeta,
} from "../../features/sessions/model/session";
import type { FollowUpBehavior } from "../../features/settings/model/settings";
import type { SubmissionAcceptance } from "./submissionAcceptance";

export type LinkedWorkItemPanelState = {
  item: LinkedWorkItem;
  sessionId: string;
  cwd: string;
};

export type SubmitOptions = ComposerTurnOptions & {
  watchModel?: string;
  crewAttemptedModels?:string[];
  ciRepair?: CiRepairRequest;
  ciContext?: string;
  secondOpinion?: SecondOpinionMeta;
  followUpBehavior?: FollowUpBehavior;
  noteCard?: NoteComposerCard;
  handoffCard?: HandoffComposerCard;
  queuedMessageId?: string;
  goalContinuation?: boolean;
  planBlockId?: string;
  buildTarget?: PlanBuildTarget;
  managed?: boolean;
  orchestrationRetry?: OrchestrationProposal;
  orchestrationRevision?: OrchestrationProposal;
  appRequestId?: string;
  followsUp?: boolean;
  monoSessionCompletion?: Block["monoSessionCompletion"];
  onSettled?: (outcome: ControlOutcome) => void;
  refreshTitle?: boolean;
  projectLocationReady?: boolean;
  coldCacheBypass?: boolean;
  hiddenPrompt?: boolean;
};

export type Submit = (
  sessionId: string,
  text: string,
  attachments?: Attachment[],
  options?: SubmitOptions,
) => SubmissionAcceptance;

export type ColdResumePromptState = {
  sessionId: string;
  text: string;
  attachments: Attachment[];
  options: SubmitOptions | undefined;
  contextTokens: number;
  idleMs: number;
};

export type WorkspacePropsInput = {
  windowTransfer: import("./windowTransfer").WindowTransferPayload | null;
  resumed: import("./appLifecycle").ResumedWorkspace | null;
  installedUpdate: import("./updateNotice").InstalledUpdate | null;
  bootHistory: import("../../features/sessions/data/sessionStore").SessionSummary[];
  bootHistoryCwd: string | null;
};
