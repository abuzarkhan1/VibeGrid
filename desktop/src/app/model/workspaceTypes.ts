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
  ciRepair?: CiRepairRequest;
  /** Saved alongside the user turn; does not replace the submitted prompt. */
  ciContext?: string;
  secondOpinion?: SecondOpinionMeta;
  followUpBehavior?: FollowUpBehavior;
  noteCard?: NoteComposerCard;
  handoffCard?: HandoffComposerCard;
  queuedMessageId?: string;
  /** The goal loop feeding itself; never renews the auto-continue budget. */
  goalContinuation?: boolean;
  planBlockId?: string;
  buildTarget?: PlanBuildTarget;
  managed?: boolean;
  orchestrationRetry?: OrchestrationProposal;
  appRequestId?: string;
  /** An app request that may arrive mid-turn, steering or queuing as one typed here would. */
  followsUp?: boolean;
  monoSessionCompletion?: Block["monoSessionCompletion"];
  onSettled?: (outcome: ControlOutcome) => void;
  /** Generate a fresh title even when this is not the session's first turn. */
  refreshTitle?: boolean;
  /** Internal guard for the retry after resolving a renamed project. */
  projectLocationReady?: boolean;
  /** The user already answered the cold-resume prompt; send without asking. */
  coldCacheBypass?: boolean;
  /**
   * A provider-only continuation: deliver the prompt without appending a user
   * block (or its draft/queue side effects). Resume and quit auto-continue
   * ride this path so the chat gains no message (VibeGrid hidden continuation).
   */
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
