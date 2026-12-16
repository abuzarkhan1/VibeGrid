import { ask } from "@tauri-apps/plugin-dialog";
import { useSessionSnapshot } from "../model/sessionStateStore";
import { lazySurface } from "../../../shared/ui/lazySurface";
import { useRememberThreadPullRequests } from "../model/pullRequestLedger";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { isOwnChatWorkspace } from "../model/chatWorkspace";
import {
  selectedProviderAccountId,
  supportsProviderAccounts,
} from "../../providers/model/providerAccounts";
import { Composer } from "./Composer";
const EnvironmentPanel = lazySurface(async () => {
  const module = await import("../../environment/ui/EnvironmentPanel");
  return { default: module.EnvironmentPanel };
});
import type { ProjectAction } from "../../environment/model/projectActions";
import type { Worktree } from "../../source-control/model/worktrees";
import {
  orchestrationCheckoutCwd,
  orchestrator,
  sameCheckout,
} from "../../orchestration/model/orchestration";
import { DiscussionEmpty } from "./DiscussionEmpty";
import { LinkedWorkItemUpdateNotice } from "../../inbox/ui/LinkedWorkItemUpdateNotice";
import { SessionReview } from "./SessionReview";
import { sessionEditPaths } from "../model/checkpointEdits";
import { PromptOutline } from "./PromptOutline";
import {
  canCompactHarnessContext,
  type ApprovalDecision,
  type UserQuestionReply,
} from "../../../integrations/harness";
import { hasTextRunner } from "../../../integrations/harness/core/textHarness";
import {
  looksLikeProject,
  type RecentProject,
} from "../../projects/model/recents";
import {
  sessionDisplayTitle,
  sessionDraftBlock,
  sessionNeedsInput,
  sessionWorkCwd,
  type Attachment,
  type Block,
  type HarnessId,
  type LinkedWorkItem,
  type ModelTarget,
  type PlanBuildTarget,
  type RuntimeMode,
  type Session,
  type TaskListItem,
  type WorkspaceMode,
  type ComposerTurnOptions,
} from "../model/session";
import { sessionHasBtwThreads, supportsBtwHarness } from "../model/btw";
import {
  shouldOfferComposerResume,
  shouldOfferFailedTurnContinue,
} from "../model/turnResume";
import {
  composerPredictionMessages,
  resolveComposerPredictionTarget,
} from "../model/composerPrediction";
import { useComposerPredictions } from "../../settings/model/displayPrefs";
import {
  resolveComposerPredictionHarness,
  useComposerPrediction,
} from "./useComposerPrediction";
import { touchSessionInteraction } from "../model/screenshotRouting";
import { BtwSheet, useBtwConversation } from "./BtwSheet";
import { AgentTranscript } from "./AgentTranscript";
import { PooledTranscript, type TranscriptPool } from "./TranscriptPool";
import { TranscriptFind } from "./TranscriptFind";
import {
  TranscriptJumpToBottom,
  useTranscriptJumpVisibility,
} from "./TranscriptJumpToBottom";
import {
  clearTranscriptJump,
  peekTranscriptJump,
  subscribeTranscriptJump,
} from "../model/transcriptJump";
import {
  registerAnnotationSubmitter,
  unregisterAnnotationSubmitter,
} from "../model/annotationSubmit";
import {
  pinLabelFor,
  pinMessage,
  unpinMessage,
  usePinnedMessages,
} from "../model/pinnedMessages";
import { useThreadRecap } from "./useThreadRecap";
import { EmptySession } from "./EmptySession";
import { InkFieldBackground } from "./InkFieldBackground";
import {
  vibeForSession,
  vibeLook,
  vibesSnapshot,
  subscribeVibes,
} from "../../vibes/model/vibe";
import { VibeHeader } from "../../vibes/ui/VibeHeader";
import { VibeComposer } from "../../vibes/ui/VibeComposer";
import type { LaunchedSessionView } from "../../vibes/model/vibeSpawnedSessions";
import { ModelControlPills, ModelPicker } from "./ModelPicker";
import { ContextMeter } from "./ContextMeter";
import { UsageChips } from "../../../app/shell/UsageFooter";
import type { RateLimitProvider } from "../../providers/model/rateLimits";
import { VibeUsageLimitNotice } from "../../vibes/ui/VibeUsageLimitNotice";
import { MonoRateLimitWarning } from "./VibeRateLimitWarning";
import { QuestionForm } from "./QuestionForm";
import {
  vibeMessageDeliveries,
  vibePendingTranscriptBlocks,
  visibleVibeCompletionMessages,
} from "../../vibes/model/vibeMessaging";
import { MessageQueue } from "./MessageQueue";
import { SessionGoalBar } from "./SessionGoalBar";
import { TaskStrip } from "./TaskStrip";
import { currentTaskList } from "../model/currentTaskList";
import { saveTaskAsTodo } from "../model/saveTaskAsTodo";
import { useThreadHasOpenTodo } from "../../todos/model/todoStore";
import { useVibeTranscript } from "../../vibes/hooks/useVibeTranscript";
import { MONO_PAGE_TURNS } from "../data/sessionStore";
import { useComposerDockMotion } from "./useComposerDockMotion";
import {
  acknowledgeQuoteRequest,
  ADD_TO_CHAT_EVENT,
  type AddToChatRequest,
  type QuoteRequest,
} from "../model/quoteDraft";
import { createNote, noteTitle } from "../../notes";
import {
  loadNotesEnabled,
  subscribeNotesEnabled,
} from "../../settings/model/settings";
import { getComposerDraft, setComposerDraft } from "../model/draftCache";
import { resolveModel } from "../model/models";
import { harnessVersions } from "../../../integrations/harness/core/harnessVersions";
import { SplitPaneHeader } from "./SplitPaneHeader";
import { isAstraModel } from "../model/astraWelcome";
import { isOpus55Model } from "../model/opusWelcome";
import { AstraWelcome } from "./AstraWelcome";
import { OpusWelcome } from "./OpusWelcome";
import { FolderOpen, ChevronRight } from "../../../shared/ui/icons";
import { projectKey, projectName } from "../../../shared/lib/paths";
import { canEditLastTurn, lastTurnRecall } from "../model/editLastTurn";
import { canForkFromTurn } from "../model/fork";
import {
  loadProjectChatBackgroundSettings,
  projectChatBackgroundImageRevision,
  projectChatBackgroundRevision,
  subscribeProjectChatBackground,
} from "../../projects/model/projectChatBackground";
import { useProjectBackgroundEffect } from "../../projects/ui/useProjectBackgroundEffect";
import { vibeChatBackground } from "../../vibes/model/vibeBackground";
import { GradientBlurBackground } from "../../settings/ui/GradientBlurBackground";
import {
  loadChatBackgroundPath,
  loadNewThreadBackgroundEffect,
  subscribeChatBackgroundPath,
} from "../../settings/model/appearance";
import type { SessionFolderTarget } from "../model/sessionFolders";
import { markLinkedSessionUpdateSeen } from "../../inbox/model/linkedSessionSeen";
import { RemoteSession } from "../../connections/ui/RemoteSession";
import { isRemoteProjectPath } from "../../projects/model/recents";
import type { HostSession } from "../../connections/model/protocol";

export type SessionPaneProps = {
  session: Session;
  workspaceSwitchingSessionId?: string;
  reviewUndoLocked?: boolean;
  visible: boolean;
  focused: boolean;
  addToChatTarget?: boolean;
  inSplit: boolean;
  composerFocused: boolean;
  composerFocusToken?: number;
  /** Per-session counters that clear the composer after an app-level send. */
  composerDraftResetTokens?: Record<string, number>;
  onShowMonoActivity?: (
    sessionId: string,
    turnId: string,
    blocks: Block[],
  ) => void;
  monoActivityTurnId?: string;
  /** Open a session a Mono's turn launched, in the Mono's sidebar. */
  onOpenMonoSession?: (
    sessionId: string,
    turnId: string,
    blocks: Block[],
    launchedId: string,
  ) => void;
  /** Live status of the sessions this Mono launched, by id. */
  monoLaunchedSessions?: ReadonlyMap<string, LaunchedSessionView>;
  /** The launched session open in the Mono's sidebar. */
  openMonoSessionId?: string;
  /** Shows plan usage by a Mono's composer; off where a footer shows it. */
  monoComposerUsage?: boolean;
  recents: RecentProject[];
  hideProjectPicker?: boolean;
  /** Shows the floating Environment card over the chat column's right gutter. */
  environmentOpen?: boolean;
  /** Runs a saved project action in a dock terminal. Omitted = cannot run. */
  onRunProjectAction?: (cwd: string, action: ProjectAction) => void;
  onFocus: (sessionId: string) => void;
  onClose: (sessionId: string) => void;
  onOpenLandingProject?: () => void;
  onGeneralChat?: () => void;
  onCwdChange: (sessionId: string, cwd: string) => void;
  onBranchChange: (sessionId: string) => void;
  onWorktreeChange?: (sessionId: string, tree: Worktree) => Promise<void>;
  onRemoteSnapshot?: (shellId: string, snapshot?: HostSession) => void;
  onWorkspaceModeChange: (
    sessionId: string,
    mode: WorkspaceMode,
    base?: string,
  ) => void;
  onWorktreeBaseChange: (sessionId: string, base: string) => void;
  onManageWorktrees?: () => void;
  onModelChange: (sessionId: string, harness: HarnessId, model: string) => void;
  onModelSettingsChange: (
    sessionId: string,
    settings: Record<string, string>,
  ) => void;
  onRuntimeModeChange: (sessionId: string, mode: RuntimeMode) => void;
  onSubmit: (
    sessionId: string,
    text: string,
    attachments: Attachment[],
    options?: ComposerTurnOptions,
  ) => boolean | void | Promise<boolean | void>;
  onSaveDraft: (
    sessionId: string,
    text: string,
    attachments: Attachment[],
  ) => boolean | void;
  onRemoveDraft: (sessionId: string, draftBlockId: string) => boolean | void;
  onStop: (sessionId: string) => void;
  onCompactContext: (sessionId: string) => boolean;
  onExportSession?: (sessionId: string) => void;
  onOpenStatuslineSettings?: () => void;
  onPlaceSessionInFolder: (
    sessionId: string,
    target: SessionFolderTarget,
  ) => void;
  onDeleteQueuedMessage: (sessionId: string, messageId: string) => void;
  onEditQueuedMessage: (
    sessionId: string,
    messageId: string,
    text: string,
  ) => void;
  onQueuedMessageEditingChange: (sessionId: string, messageId?: string) => void;
  onSteerQueuedMessage: (sessionId: string, messageId: string) => void;
  onResumeQueue: (sessionId: string) => void;
  onMoveQueuedMessage?: (sessionId: string, messageId: string, direction: -1 | 1) => void;
  /** Resume the interrupted turn; omitted when the app owns no resume path. */
  onResume?: (sessionId: string) => boolean | void;
  onUsageLimitResume: (sessionId: string) => void;
  onUsageLimitResumeAtReset: (sessionId: string, enabled: boolean) => void;
  onUsageLimitDismiss: (sessionId: string) => void;
  onUsageLimitAccountChange?: (sessionId: string, accountId: string) => void;
  onInboxCardDismiss?: (sessionId: string) => void;
  onLinkedWorkItemUpdateCardDismiss?: (sessionId: string) => void;
  onNoteCardDismiss?: (sessionId: string) => void;
  onOpenArtifact?: (sessionId: string, id: string) => void;
  onHandoffCardDismiss?: (sessionId: string) => void;
  onOpenLinkedWorkItem?: (item: LinkedWorkItem, sessionId: string) => void;
  onArchiveSession?: (sessionId: string, archived: boolean) => Promise<boolean>;
  onDeleteSession?: (sessionId: string) => Promise<boolean>;
  onApproval: (
    sessionId: string,
    requestId: number,
    decision: ApprovalDecision,
  ) => void;
  onQuestionReply: (
    sessionId: string,
    requestId: number,
    reply: UserQuestionReply,
  ) => void;
  onQuestionInteraction?: (sessionId: string, requestId: number) => void;
  onOpenFile: (path: string) => void;
  onOpenDiff: (
    path?: string,
    session?: { sessionId: string; cwd: string },
  ) => void;
  /** Offer committing a settled turn's changes from its review card. */
  onCommitChanges?: (session: { sessionId: string; cwd: string }) => void;
  onOpenPlan: (sessionId: string, blockId: string) => void;
  onBuildPlan: (
    sessionId: string,
    blockId: string,
    target?: PlanBuildTarget,
  ) => void;
  onSecondOpinion?: (
    sessionId: string,
    target: ModelTarget,
    turn: Block[],
  ) => void;
  onHandoff?: (sessionId: string, target: ModelTarget, turn: Block[]) => void;
  onForkFromTurn?: (sessionId: string, blockId: string) => void;
  onBtwSubmit?: (
    sessionId: string,
    turn: Block[],
    threadId: string,
    messageId: string,
    text: string,
    model?: string,
    modelSettings?: Record<string, string>,
  ) => boolean | void;
  onBtwRetry?: (sessionId: string, turn: Block[], threadId: string) => void;
  onBtwDelete?: (sessionId: string, turn: Block[], threadId: string) => void;
  onBtwStop?: (sessionId: string, turn: Block[], threadId: string) => void;
  onBtwModelChange?: (
    sessionId: string,
    turn: Block[],
    threadId: string,
    model: string,
    modelSettings: Record<string, string>,
  ) => void;
  onNewTerminal: (sessionId: string) => void;

  onPaneDragStart?: (event: ReactPointerEvent<HTMLElement>) => void;
  /** Keeps this transcript mounted after the pane closes. */
  transcriptPool?: TranscriptPool;
};

type Props = SessionPaneProps & {
  /** The session runtime is on another machine. */
  remoteSession?: boolean;
  remoteFeatures?: { attachments: boolean; plan: boolean; draft: boolean };
  /** An opened host conversation whose transcript has not arrived yet. */
  remoteSessionLoading?: boolean;
  remoteSessionStarted?: boolean;
  allowedModelHarnesses?: readonly HarnessId[];
};

export const SessionPane = memo(function SessionPane(input: SessionPaneProps) {
  const session = useSessionSnapshot(input.session, input.visible);
  const props = session === input.session ? input : { ...input, session };
  // Sessions in a project on another machine render this same pane, backed by
  // the host instead of this computer's session runtime.
  if (isRemoteProjectPath(props.session.cwd))
    return (
      <RemoteSession
        shell={props.session}
        visible={props.visible}
        onSnapshot={props.onRemoteSnapshot}
        onOpenFile={props.onOpenFile}
        onOpenDiff={props.onOpenDiff}
        onOpenPlan={props.onOpenPlan}
        render={(remote) => <LocalSessionPane {...props} {...remote} />}
      />
    );
  return <LocalSessionPane {...props} />;
});

const LocalSessionPane = memo(function LocalSessionPane({
  remoteSession = false,
  remoteFeatures,
  remoteSessionLoading = false,
  remoteSessionStarted = false,
  allowedModelHarnesses,
  session,
  workspaceSwitchingSessionId,
  reviewUndoLocked = false,
  visible,
  focused,
  addToChatTarget = focused,
  inSplit,
  composerFocused,
  composerFocusToken,
  composerDraftResetTokens,
  recents,
  hideProjectPicker,
  environmentOpen = false,
  onRunProjectAction,
  onFocus,
  onClose,
  onCwdChange,
  onOpenLandingProject,
  onGeneralChat,
  onBranchChange,
  onWorktreeChange,
  onWorkspaceModeChange,
  onWorktreeBaseChange,
  onManageWorktrees,
  onModelChange,
  onModelSettingsChange,
  onRuntimeModeChange,
  onSaveDraft,
  onRemoveDraft,
  onSubmit,
  onStop,
  onCompactContext,
  onExportSession,
  onOpenStatuslineSettings,
  onPlaceSessionInFolder,
  onDeleteQueuedMessage,
  onEditQueuedMessage,
  onQueuedMessageEditingChange,
  onSteerQueuedMessage,
  onResumeQueue,
  onMoveQueuedMessage,
  onResume,
  onUsageLimitResume,
  onUsageLimitResumeAtReset,
  onUsageLimitDismiss,
  onUsageLimitAccountChange,
  onInboxCardDismiss,
  onLinkedWorkItemUpdateCardDismiss,
  onNoteCardDismiss,
  onOpenArtifact,
  onHandoffCardDismiss,
  onOpenLinkedWorkItem,
  onArchiveSession,
  onDeleteSession,
  onApproval,
  onQuestionReply,
  onQuestionInteraction,
  onOpenFile,
  onOpenDiff,
  onCommitChanges,
  onShowMonoActivity,
  monoActivityTurnId,
  onOpenMonoSession,
  monoLaunchedSessions,
  openMonoSessionId,
  monoComposerUsage = true,
  onOpenPlan,
  onBuildPlan,
  onSecondOpinion,
  onHandoff,
  onForkFromTurn,
  onBtwSubmit,
  onBtwRetry,
  onBtwDelete,
  onBtwStop,
  onBtwModelChange,
  onNewTerminal,
  onPaneDragStart,
  transcriptPool,
}: Props) {
  const orchestrationRuns = useSyncExternalStore(
    orchestrator.subscribe,
    orchestrator.snapshot,
    orchestrator.snapshot,
  );
  const managed = orchestrationRuns.some(
    (run) =>
      (run.status === "active" || run.status === "paused") &&
      sameCheckout(orchestrationCheckoutCwd(run), sessionWorkCwd(session)),
  );
  const title = sessionDisplayTitle(session.title, session.harness);
  const harnessVersion = useSyncExternalStore(
    harnessVersions.subscribe,
    () => harnessVersions.cached(session.harness),
    () => harnessVersions.cached(session.harness),
  );
  useEffect(() => {
    if (inSplit) void harnessVersions.ensure(session.harness);
  }, [inSplit, session.harness]);

  // The browser pane's annotate flow submits through this session's composer
  // path; a tiny registry bridges the pane to it without prop drilling.
  useEffect(() => {
    if (remoteSession || session.worktreeRemoved) return;
    registerAnnotationSubmitter(session.id, (text) =>
      onSubmit(session.id, text, []),
    );
    return () => unregisterAnnotationSubmitter(session.id);
  }, [onSubmit, remoteSession, session.id, session.worktreeRemoved]);

  const isEmpty = session.blocks.length === 0;
  const editedPaths = useMemo(
    () => (session.busy ? undefined : sessionEditPaths(session.blocks)),
    [session.blocks, session.busy],
  );
  const messageDeliveries = useMemo(
    () => vibeMessageDeliveries(session),
    [session.queuedMessages, session.queueStatus],
  );
  const recallLastTurnRef = useRef<(() => void) | null>(null);
  const remote = remoteSession;
  // A Mono's chat is a running conversation; what was said stays said.
  const editLastTurnSupported =
    !remote && !vibeForSession(session.id) && canEditLastTurn(session);
  const turnRecall = editLastTurnSupported ? lastTurnRecall(session) : null;
  const forkableUserBlockIds = useMemo(() => {
    const ids = new Set<string>();
    if (remote || vibeForSession(session.id) || session.worktreeRemoved) {
      return ids;
    }
    if (!onForkFromTurn) return ids;
    session.blocks.forEach((block, index) => {
      if (canForkFromTurn(session, index)) ids.add(block.id);
    });
    return ids;
  }, [session, remote, onForkFromTurn]);
  const draftBlock = sessionDraftBlock(session);
  useSyncExternalStore(
    subscribeProjectChatBackground,
    projectChatBackgroundRevision,
    projectChatBackgroundRevision,
  );
  const globalBackgroundPath = useSyncExternalStore(
    subscribeChatBackgroundPath,
    loadChatBackgroundPath,
    loadChatBackgroundPath,
  );
  const globalBackgroundEffect = useSyncExternalStore(
    subscribeChatBackgroundPath,
    loadNewThreadBackgroundEffect,
    loadNewThreadBackgroundEffect,
  );
  // Renames, instructions and color picks re-render the agent's look.
  useSyncExternalStore(subscribeVibes, vibesSnapshot);
  const mono = vibeForSession(session.id);
  const agent = mono ? vibeLook(mono) : undefined;
  // A Mono shows only its own background, never the project's or the app's.
  const projectBackground = mono
    ? vibeChatBackground(mono.id)
    : loadProjectChatBackgroundSettings(projectKey(session.cwd));
  const projectBackgroundUrl = useProjectBackgroundEffect(
    projectBackground?.path ?? null,
    projectBackground?.effect ?? "none",
    projectChatBackgroundImageRevision(),
  );
  const projectBackgroundStyle = projectBackground
    ? ({
        "--chat-background-image": projectBackgroundUrl
          ? `url(${JSON.stringify(projectBackgroundUrl)})`
          : "none",
        "--chat-background-empty-opacity": String(
          projectBackground.emptyOpacity,
        ),
        "--chat-background-session-opacity": String(
          projectBackground.sessionOpacity,
        ),
      } as CSSProperties)
    : undefined;
  const approve = useCallback(
    (requestId: number, decision: ApprovalDecision) =>
      onApproval(session.id, requestId, decision),
    [onApproval, session.id],
  );
  const replyQuestion = useCallback(
    (requestId: number, reply: UserQuestionReply) =>
      onQuestionReply(session.id, requestId, reply),
    [onQuestionReply, session.id],
  );
  const openPlan = useCallback(
    (blockId: string) => onOpenPlan(session.id, blockId),
    [onOpenPlan, session.id],
  );
  const buildPlan = useCallback(
    (blockId: string, target?: PlanBuildTarget) =>
      onBuildPlan(session.id, blockId, target),
    [onBuildPlan, session.id],
  );
  const jumpToBottomRef = useRef<(() => void) | null>(null);
  const transcriptScope = useRef<HTMLDivElement>(null);
  const [transcriptScroller, setTranscriptScroller] =
    useState<HTMLDivElement | null>(null);
  const focusPane = useCallback(
    () => onFocus(session.id),
    [onFocus, session.id],
  );
  // A freshly captured screenshot lands in the chat the user touched last;
  // focusing the composer is that signal, distinct from selecting the chat.
  const focusComposer = useCallback(() => {
    touchSessionInteraction(session.id, "composer");
    onFocus(session.id);
  }, [onFocus, session.id]);
  const quoteRequestId = useRef(0);
  const jumpVisibility = useTranscriptJumpVisibility();
  const [editingLastTurn, setEditingLastTurn] = useState(false);
  useEffect(() => {
    setEditingLastTurn(false);
  }, [session.id, editLastTurnSupported]);
  const modelWelcomeSequence = useRef(0);
  const [modelWelcome, setModelWelcome] = useState<{
    kind: "astra" | "opus";
    run: number;
  } | null>(null);
  const dismissModelWelcome = useCallback(() => setModelWelcome(null), []);
  useEffect(() => {
    if (!visible) setModelWelcome(null);
  }, [visible]);
  // Restore a saved run for this lead; its agents render on the sidebar card.
  useEffect(() => {
    if (!remote && !session.inboxAsk && !session.worktreeRemoved)
      void orchestrator.hydrate(session.id).catch(console.error);
  }, [remote, session.id, session.inboxAsk, session.worktreeRemoved]);
  const [quoteRequest, setQuoteRequest] = useState<QuoteRequest>();
  const btw = useBtwConversation({
    available:
      !remote &&
      !isEmpty &&
      !managed &&
      !session.inboxAsk &&
      !session.worktreeRemoved &&
      !!onBtwSubmit &&
      !!onBtwRetry &&
      (supportsBtwHarness(session.harness) ||
        sessionHasBtwThreads(session.blocks)),
    blocks: session.blocks,
    harness: session.harness,
    managed,
    model: session.model,
    modelSettings: session.modelSettings,
    onSubmit: (turn, threadId, messageId, text, model, modelSettings) =>
      onBtwSubmit?.(
        session.id,
        turn,
        threadId,
        messageId,
        text,
        model,
        modelSettings,
      ),
    onRetry: (turn, threadId) => onBtwRetry?.(session.id, turn, threadId),
    onDelete: (turn, threadId) => onBtwDelete?.(session.id, turn, threadId),
    onStop: (turn, threadId) => onBtwStop?.(session.id, turn, threadId),
    onModelChange: (turn, threadId, model, modelSettings) =>
      onBtwModelChange?.(session.id, turn, threadId, model, modelSettings),
  });
  const onJumpToBottomReady = useCallback((jump: () => void) => {
    jumpToBottomRef.current = jump;
  }, []);
  const monoTranscript = useVibeTranscript(
    session,
    !!vibeForSession(session.id),
  );
  const revealBlockRef = useRef<((blockId: string) => boolean) | null>(null);
  const onRevealReady = useCallback((reveal: (blockId: string) => boolean) => {
    revealBlockRef.current = reveal;
  }, []);
  const revealBlock = useCallback(
    (blockId: string) => revealBlockRef.current?.(blockId) ?? false,
    [],
  );
  const navigateBlockRef = useRef<
    ((blockId: string | null, query?: string) => boolean) | null
  >(null);
  const [navigatorReady, setNavigatorReady] = useState(false);
  const onNavigateReady = useCallback(
    (navigate: (blockId: string | null, query?: string) => boolean) => {
      navigateBlockRef.current = navigate;
      setNavigatorReady(true);
    },
    [],
  );
  const navigateBlock = useCallback(
    async (blockId: string | null, query?: string) => {
      if (navigateBlockRef.current?.(blockId, query)) return true;
      if (!blockId) return false;
      if (!(await monoTranscript.reveal(blockId))) return false;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
      return navigateBlockRef.current?.(blockId, query) ?? false;
    },
    [monoTranscript.reveal],
  );
  const jumpRequest = useSyncExternalStore(
    subscribeTranscriptJump,
    () => peekTranscriptJump(session.id),
    () => null,
  );
  useEffect(() => {
    if (!visible || !navigatorReady || !jumpRequest) return;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      void navigateBlock(jumpRequest.blockId, jumpRequest.query)
        .then((found) => {
          if (found && !cancelled)
            clearTranscriptJump(session.id, jumpRequest.token);
        })
        .catch(() => undefined);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [visible, navigatorReady, jumpRequest, navigateBlock, session.id]);
  const addSelectionToChat = useCallback(
    (text: string, mode?: QuoteRequest["mode"]) => {
      quoteRequestId.current += 1;
      setQuoteRequest({ id: quoteRequestId.current, text, mode });
    },
    [],
  );
  const acknowledgeQuote = useCallback((handledId: number) => {
    setQuoteRequest((current) => acknowledgeQuoteRequest(current, handledId));
  }, []);
  const notesEnabled = useSyncExternalStore(
    subscribeNotesEnabled,
    loadNotesEnabled,
    () => true,
  );
  const saveNote = useCallback(
    async (text: string) => {
      const sessionTitle = sessionDisplayTitle(session.title, session.harness);
      await createNote({
        title:
          sessionTitle && sessionTitle !== "New session"
            ? sessionTitle
            : noteTitle(text),
        body: text,
        sourceSessionId: session.id,
        sourceCwd: session.cwd,
      });
    },
    [session.cwd, session.harness, session.id, session.title],
  );
  const saveSelectionNote = useCallback(
    async (text: string) => {
      await createNote({
        title: noteTitle(text),
        body: text,
        sourceSessionId: session.id,
        sourceCwd: session.cwd,
      });
    },
    [session.cwd, session.id],
  );
  const pinnedMessages = usePinnedMessages(session.id);
  useThreadRecap(session, focused);
  const pinnedMessageIds = useMemo(
    () => new Set(pinnedMessages.map((pin) => pin.messageId)),
    [pinnedMessages],
  );
  const togglePinnedMessage = useCallback(
    (blockId: string, text: string, nextPinned: boolean) => {
      const request = nextPinned
        ? pinMessage(session.id, blockId, pinLabelFor(text))
        : unpinMessage(session.id, blockId);
      void request.catch(() => undefined);
    },
    [session.id],
  );

  useEffect(() => {
    if (!addToChatTarget) return;
    const onAdd = (event: Event) => {
      const detail = (event as CustomEvent<AddToChatRequest>).detail;
      if (!detail?.text) return;
      addSelectionToChat(detail.text, detail.mode);
    };
    window.addEventListener(ADD_TO_CHAT_EVENT, onAdd);
    return () => window.removeEventListener(ADD_TO_CHAT_EVENT, onAdd);
  }, [addSelectionToChat, addToChatTarget]);
  const workCwd = sessionWorkCwd(session);
  const reviewHidden =
    remote ||
    !!session.inboxAsk ||
    !!session.worktreeRemoved ||
    monoTranscript.viewingOlderPage ||
    !!draftBlock;
  const projectless = isOwnChatWorkspace(session.cwd, session.id);
  const showDeckProjectPicker = isEmpty && (projectless || !looksLikeProject(session.cwd));
  const composerProjectPickerHidden =
    !!session.inboxAsk || (hideProjectPicker ? !showDeckProjectPicker : false);
  // The agent's input always sits at the bottom, like a chat.
  const dockComposer =
    remoteSessionLoading ||
    !!session.pendingQuestion ||
    (!draftBlock && (!isEmpty || inSplit || !!session.inboxAsk || !!agent));
  const composerDockMotion = useComposerDockMotion(dockComposer);
  const stripTaskList = useMemo(
    () =>
      currentTaskList({
        blocks: session.blocks,
        busy: session.busy,
        queuedMessages: session.queuedMessages,
      }),
    [session.blocks, session.busy, session.queuedMessages],
  );
  const stripHasOpenTask = useThreadHasOpenTodo(session.id);
  const saveStripTask = useCallback(
    async (item: TaskListItem) => {
      await saveTaskAsTodo({
        text: item.text,
        sessionId: session.id,
        projectId: session.cwd || null,
      });
    },
    [session.id, session.cwd],
  );
  // A thread's pull requests are read from its own transcript and kept in a
  // small ledger, so the rail can say how many it has without loading it.
  useRememberThreadPullRequests(session.id, session.blocks);
  const draftRef = useRef<string | undefined>(getComposerDraft(session.id));
  const [hasAttachments, setHasAttachments] = useState(false);
  const changeProject = async (change: () => void) => {
    if (hasAttachments && !(await ask(
      "The new project may use a model that removes your attachments. Switch projects anyway?",
      { title: "Switch project", kind: "warning" },
    ))) return;
    change();
  };
  const selectProject = (path: string) => void changeProject(() => onCwdChange(session.id, path));
  const composerPredictionsEnabled = useComposerPredictions();
  // Mirror the send path: an existing session keeps its account, a draft falls
  // back to the project's selected account for the session's provider.
  const resolvedProviderAccountId = supportsProviderAccounts(session.harness)
    ? (session.providerAccountId ??
      selectedProviderAccountId(session.harness, session.cwd))
    : undefined;
  const predictionMessages = useMemo(
    () => composerPredictionMessages(session.blocks),
    [session.blocks],
  );
  const predictionTarget = useMemo(
    () =>
      resolveComposerPredictionTarget({
        enabled:
          composerPredictionsEnabled &&
          !remoteSession &&
          !session.inboxAsk &&
          !session.worktreeRemoved &&
          sessionDraftBlock(session) === undefined,
        sessionId: session.id,
        harness: session.harness,
        model: session.model,
        providerAccountId: resolvedProviderAccountId,
        canGenerate: resolveComposerPredictionHarness(session.harness) !== null,
        busy: !!session.busy,
        hasPendingUserInput: sessionNeedsInput(session),
        messages: predictionMessages,
      }),
    [composerPredictionsEnabled, remoteSession, session, predictionMessages, resolvedProviderAccountId],
  );
  const predictionRequest = useMemo(
    () => ({
      harness: session.harness,
      cwd: workCwd,
      providerAccountId: resolvedProviderAccountId,
      model: session.model,
      modelSettings: session.modelSettings,
    }),
    [
      session.harness,
      resolvedProviderAccountId,
      session.model,
      session.modelSettings,
      workCwd,
    ],
  );
  // The composer reports when its ghost could show; only then is a request worth
  // a CLI spawn, and only then is the stored suggestion allowed to surface.
  const [predictionCanShow, setPredictionCanShow] = useState(false);
  const composerPrediction = useComposerPrediction({
    target: predictionCanShow ? predictionTarget : null,
    canShow: predictionCanShow,
    request: predictionRequest,
  });
  const acceptVisiblePrediction = useCallback(() => {
    const visible = composerPrediction.readVisible();
    if (visible) composerPrediction.accept(visible);
  }, [composerPrediction.readVisible, composerPrediction.accept]);
  const dismissVisiblePrediction = useCallback(() => {
    const visible = composerPrediction.readVisible();
    if (visible) composerPrediction.dismiss(visible);
  }, [composerPrediction.readVisible, composerPrediction.dismiss]);
  const composer = (
    <Composer
      key={session.id}
      disabled={workspaceSwitchingSessionId === session.id}
      remoteSession={remoteSession}
      remoteFeatures={remoteFeatures}
      allowedModelHarnesses={allowedModelHarnesses}
      enabled={visible}
      focused={focused && composerFocused && !btw.open}
      focusToken={composerFocusToken}
      hotkeys={focused && !btw.open}
      shell={!dockComposer}
      harness={session.harness}
      model={session.model}
      modelSettings={session.modelSettings}
      runtimeMode={session.runtimeMode}
      cwd={session.cwd}
      executionCwd={workCwd}
      sessionId={session.id}
      compactSupported={
        canCompactHarnessContext(session.harness) || hasTextRunner()
      }
      recents={recents}
      hideProjectPicker={composerProjectPickerHidden}
      hideBranchPicker={!!session.inboxAsk || managed || projectless}
      hideTopBar={!!session.inboxAsk}
      context={session.context}
      quoteRequest={quoteRequest}
      draftResetToken={composerDraftResetTokens?.[session.id]}
      initialDraft={
        draftRef.current ??
        (session.inboxCard || session.noteCard || session.handoffCard
          ? undefined
          : session.composerSeed)
      }
      onDraftChange={(text) => {
        draftRef.current = text;
        setComposerDraft(session.id, text);
      }}
      inboxCard={session.inboxCard}
      noteCard={session.noteCard}
      handoffCard={session.handoffCard}
      question={session.pendingQuestion}
      prediction={composerPrediction.suggestion}
      readPrediction={composerPrediction.readVisible}
      readPredictionEntry={composerPrediction.readEntry}
      onPredictionAccepted={acceptVisiblePrediction}
      onPredictionDismissed={dismissVisiblePrediction}
      onPredictionVisibilityChange={setPredictionCanShow}
      onQuoteRequestConsumed={acknowledgeQuote}
      onInboxCardDismiss={() => onInboxCardDismiss?.(session.id)}
      onNoteCardDismiss={() => onNoteCardDismiss?.(session.id)}
      onHandoffCardDismiss={() => onHandoffCardDismiss?.(session.id)}
      onQuestionReply={replyQuestion}
      onQuestionInteraction={(id) => onQuestionInteraction?.(session.id, id)}
      questionShortcuts={focused && visible ? "global" : "local"}
      onFocus={focusComposer}
      onHasAttachmentsChange={setHasAttachments}
      onCwdChange={selectProject}
      onBranchChange={() => onBranchChange(session.id)}
      onWorktreeChange={
        onWorktreeChange
          ? (tree) => onWorktreeChange(session.id, tree)
          : undefined
      }
      draftWorkspace={
        !session.inboxAsk &&
        !session.worktreeRemoved &&
        !managed &&
        (remote
          ? !remoteSessionStarted
          : (isEmpty || !!session.workspaceMode) && !session.worktreeCwd)
      }
      workspaceMode={session.workspaceMode}
      worktreeBase={session.worktreeBase}
      onWorkspaceModeChange={(mode, base) =>
        onWorkspaceModeChange(session.id, mode, base)
      }
      onWorktreeBaseChange={(base) => onWorktreeBaseChange(session.id, base)}
      worktreeRemoved={session.worktreeRemoved}
      onManageWorktrees={onManageWorktrees}
      onNewTerminal={() => onNewTerminal(session.id)}
      onModelChange={(harness, model) => {
        onModelChange(session.id, harness, model);
        const selected = resolveModel(harness, model);
        // A new key restarts the animation and its cleanup timer on every pick.
        const kind = isAstraModel(selected)
          ? "astra"
          : isOpus55Model(selected)
            ? "opus"
            : null;
        setModelWelcome(kind && { kind, run: ++modelWelcomeSequence.current });
      }}
      onModelSettingsChange={(settings) =>
        onModelSettingsChange(session.id, settings)
      }
      onRuntimeModeChange={(mode) => onRuntimeModeChange(session.id, mode)}
      canSaveDraft={
        (!remote || !!remoteFeatures?.draft) &&
        !session.busy &&
        !draftBlock &&
        !session.inboxAsk &&
        !session.inboxCard &&
        !session.noteCard &&
        !session.handoffCard
      }
      onSaveDraft={(text, attachments) =>
        onSaveDraft(session.id, text, attachments)
      }
      onSubmit={(text, attachments, options) => {
        if (!dockComposer) composerDockMotion.captureLaunch();
        return onSubmit(session.id, text, attachments, options);
      }}
      onBtwCommand={btw.openWith}
      onStop={() => onStop(session.id)}
      onCompactContext={() => onCompactContext(session.id)}
      onExportSession={
        onExportSession ? () => onExportSession(session.id) : undefined
      }
      onOpenStatuslineSettings={onOpenStatuslineSettings}
      sessionBlocks={session.blocks}
      onPlaceInFolder={(target) => onPlaceSessionInFolder(session.id, target)}
      queuedMessages={session.queuedMessages}
      queueStatus={session.queueStatus}
      queueSendingId={session.sendingQueuedMessageId}
      queueWaitingForApproval={sessionNeedsInput(session)}
      onMoveQueuedMessage={(messageId, direction) => onMoveQueuedMessage?.(session.id, messageId, direction)}
      onDeleteQueuedMessage={(messageId) =>
        onDeleteQueuedMessage(session.id, messageId)
      }
      onEditQueuedMessage={(messageId, text) =>
        onEditQueuedMessage(session.id, messageId, text)
      }
      onQueuedMessageEditingChange={(messageId) =>
        onQueuedMessageEditingChange(session.id, messageId)
      }
      onSteerQueuedMessage={(messageId) =>
        onSteerQueuedMessage(session.id, messageId)
      }
      onResumeQueue={() => onResumeQueue(session.id)}
      onResume={onResume ? () => onResume(session.id) : undefined}
      resumeOffered={shouldOfferComposerResume(session)}
      failedTurn={shouldOfferFailedTurnContinue(session)}
      usageLimit={session.usageLimit}
      rateLimitWarning={session.rateLimitWarning}
      onUsageLimitResume={() => onUsageLimitResume(session.id)}
      onUsageLimitResumeAtReset={(enabled) =>
        onUsageLimitResumeAtReset(session.id, enabled)
      }
      onUsageLimitDismiss={() => onUsageLimitDismiss(session.id)}
      providerAccountId={resolvedProviderAccountId}
      onUsageLimitAccountChange={
        onUsageLimitAccountChange
          ? (accountId) => onUsageLimitAccountChange(session.id, accountId)
          : undefined
      }
      onOpenFile={onOpenFile}
      busy={!!session.busy}
      editLastTurnSupported={editLastTurnSupported}
      lastTurnRecall={turnRecall}
      onRecallLastTurnReady={(recall) => {
        recallLastTurnRef.current = recall;
      }}
      onEditingLastTurnChange={setEditingLastTurn}
    />
  );

  return (
    <div
      data-session-drop={session.id}
      data-session-empty={isEmpty}
      data-global-chat-background={!!globalBackgroundPath}
      data-project-chat-background={!!projectBackground}
      data-project-background-effect={projectBackground?.effect}
      data-project-background-scope={projectBackground?.scope}
      style={projectBackgroundStyle}
      className={`${
        agent && !projectBackground ? "" : "chat-pane-background "
      }relative isolate flex h-full min-h-0 min-w-0 flex-1 flex-col`}
      onMouseDown={() => onFocus(session.id)}
    >
      {isEmpty &&
      visible &&
      !agent &&
      !session.inboxAsk &&
      !remoteSessionLoading &&
      !projectBackground &&
      !globalBackgroundPath ? (
        <InkFieldBackground />
      ) : null}
      {projectBackground?.effect === "gradient-blur" ||
      (!agent &&
        !projectBackground &&
        globalBackgroundPath &&
        globalBackgroundEffect === "gradient-blur") ? (
        <GradientBlurBackground />
      ) : null}
      {modelWelcome && visible ? (
        modelWelcome.kind === "astra" ? (
          <AstraWelcome key={modelWelcome.run} onDone={dismissModelWelcome} />
        ) : (
          <OpusWelcome key={modelWelcome.run} onDone={dismissModelWelcome} />
        )
      ) : null}
      {!inSplit && !agent && !isEmpty ? (
        <div className="flex h-10 shrink-0 items-center gap-2 px-4 text-[13px] text-content-muted">
          {!projectless ? (
            <>
              <FolderOpen className="size-4 shrink-0" />
              <span className="max-w-[40%] truncate" title={session.cwd}>{projectName(session.cwd)}</span>
              <ChevronRight className="size-3 shrink-0" />
            </>
          ) : null}
          <span className="truncate text-content/85">{title}</span>
        </div>
      ) : null}
      {inSplit ? (
        <SplitPaneHeader
          title={title}
          harness={session.harness}
          model={session.model}
          runtimeMode={session.runtimeMode}
          cwd={workCwd}
          version={harnessVersion}
          focused={focused}
          onClose={() => onClose(session.id)}
          onPaneDragStart={onPaneDragStart}
        />
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1">
        <div
          className={`relative flex min-h-0 min-w-0 flex-1 flex-col${
            environmentOpen && focused && !agent ? " pr-[312px]" : ""
          }`}
        >
          <div
            ref={transcriptScope}
            className={`relative min-h-0 flex-1${
              dockComposer && !agent ? " transcript-composer-fade" : ""
            }`}
          >
            {visible && focused && !session.inboxAsk ? (
              <LinkedWorkItemUpdateNotice
                sessionId={session.id}
                card={session.linkedWorkItemUpdateCard}
                onAcknowledge={() => {
                  const updatedAt = session.linkedWorkItemUpdateCard?.updatedAt;
                  if (updatedAt != null) {
                    markLinkedSessionUpdateSeen(session.id, updatedAt);
                  }
                }}
                onDismiss={() =>
                  onLinkedWorkItemUpdateCardDismiss?.(session.id)
                }
                onOpenDiscussion={() => {
                  if (session.linkedWorkItem) {
                    onOpenLinkedWorkItem?.(session.linkedWorkItem, session.id);
                  }
                }}
                onAddToChat={(text) => addSelectionToChat(text, "plain")}
                onArchiveSession={
                  onArchiveSession
                    ? () => onArchiveSession(session.id, true)
                    : undefined
                }
                onDeleteSession={
                  onDeleteSession
                    ? () => onDeleteSession(session.id)
                    : undefined
                }
              />
            ) : null}
            {remoteSessionLoading ? null : isEmpty ? (
              agent ? (
                <div className="scrollbar-none h-full min-h-0 overflow-y-auto">
                  <VibeHeader agent={agent} greeting />
                </div>
              ) : session.inboxAsk ? (
                <div className="scrollbar-none h-full min-h-0 overflow-y-auto">
                  <DiscussionEmpty message="Explore this item with your agent." />
                </div>
              ) : (
                <EmptySession
                  visible={visible}
                  onOpenProject={onOpenLandingProject ? () => void changeProject(onOpenLandingProject) : undefined}
                  onGeneralChat={onGeneralChat}
                  onInsertPrompt={
                    workspaceSwitchingSessionId === session.id
                      ? undefined
                      : (text) => addSelectionToChat(text, "plain")
                  }
                  cwd={projectless ? "~" : session.cwd}
                  recents={recents}
                  onSelectProject={remote ? undefined : selectProject}
                  composer={
                    dockComposer ? undefined : (
                      <div
                        ref={composerDockMotion.centeredRef}
                        data-session-composer
                      >
                        {composer}
                      </div>
                    )
                  }
                />
              )
            ) : (
              <>
                <PooledTranscript
                  pool={transcriptPool}
                  sessionId={session.id}
                  onMouseDown={focusPane}
                >
                  <AgentTranscript
                    blocks={
                      agent && !monoTranscript.viewingOlderPage
                        ? vibePendingTranscriptBlocks(
                            session,
                            monoTranscript.blocks,
                          )
                        : monoTranscript.blocks
                    }
                    sessionId={remoteSession ? undefined : session.id}
                    historicalBlockIds={monoTranscript.historicalBlockIds}
                    currentTaskBlockId={stripTaskList?.blockId}
                    initialTurns={agent ? MONO_PAGE_TURNS : undefined}
                    pageSize={agent ? MONO_PAGE_TURNS : undefined}
                    hasEarlier={monoTranscript.hasEarlier}
                    loadEarlierOnScroll={!!agent}
                    onLoadEarlier={
                      agent ? monoTranscript.loadEarlier : undefined
                    }
                    onReturnToLatest={
                      monoTranscript.viewingOlderPage
                        ? monoTranscript.latest
                        : undefined
                    }
                    busy={!!session.busy && !monoTranscript.viewingOlderPage}
                    visible={visible}
                    cwd={workCwd}
                    agentName={agent?.name}
                    onOpenArtifact={
                      onOpenArtifact
                        ? (id) => onOpenArtifact(session.id, id)
                        : undefined
                    }
                    agentColor={agent}
                    bottomAligned={!!agent}
                    inlineWork={!!agent}
                    messageDeliveries={agent ? messageDeliveries : undefined}
                    onRetryMessage={
                      agent ? () => onResumeQueue(session.id) : undefined
                    }
                    onShowWork={
                      agent && onShowMonoActivity
                        ? (turnId, blocks) =>
                            onShowMonoActivity(session.id, turnId, blocks)
                        : undefined
                    }
                    activeWorkTurnId={monoActivityTurnId}
                    onOpenSession={
                      agent && onOpenMonoSession
                        ? (turnId, blocks, launchedId) =>
                            onOpenMonoSession(
                              session.id,
                              turnId,
                              blocks,
                              launchedId,
                            )
                        : undefined
                    }
                    launchedSessions={monoLaunchedSessions}
                    openSessionId={openMonoSessionId}
                    // A Mono's turn keeps copy, save as note and the time.
                    daySeparators={!!agent}
                    hideTurnMetrics={!!agent}
                    harness={session.harness}
                    model={session.model}
                    modelSettings={session.modelSettings}
                    pendingQuestion={!!session.pendingQuestion}
                    backgroundTasks={session.backgroundTasks}
                    onApproval={session.worktreeRemoved ? undefined : approve}
                    onAddToChat={addSelectionToChat}
                    onSaveNote={notesEnabled ? saveNote : undefined}
                    pinnedMessageIds={pinnedMessageIds}
                    onTogglePinnedMessage={togglePinnedMessage}
                    onSendDraft={
                      draftBlock
                        ? (block) =>
                            onSubmit(
                              session.id,
                              block.text,
                              block.attachments ?? [],
                              {
                                draftBlockId: block.id,
                                ...(block.appRequestId
                                  ? { appRequestId: block.appRequestId }
                                  : {}),
                              },
                            )
                        : undefined
                    }
                    onSendMessage={
                      session.worktreeRemoved
                        ? undefined
                        : (text) => onSubmit(session.id, text, [])
                    }
                    onRemoveDraft={
                      draftBlock
                        ? (block) => onRemoveDraft(session.id, block.id)
                        : undefined
                    }
                    onSaveSelectionNote={
                      notesEnabled ? saveSelectionNote : undefined
                    }
                    onOpenFile={onOpenFile}
                    onOpenDiff={onOpenDiff}
                    onOpenPlan={openPlan}
                    onBuildPlan={
                      session.worktreeRemoved ? undefined : buildPlan
                    }
                    planBuildTargets={!remote}
                    onSecondOpinion={
                      !agent &&
                      !session.inboxAsk &&
                      !session.worktreeRemoved &&
                      onSecondOpinion
                        ? (target, turn) =>
                            onSecondOpinion(session.id, target, turn)
                        : undefined
                    }
                    onHandoff={
                      !agent &&
                      !session.inboxAsk &&
                      !session.worktreeRemoved &&
                      onHandoff
                        ? (target, turn) => onHandoff(session.id, target, turn)
                        : undefined
                    }
                    onJumpToBottomChange={jumpVisibility.setVisible}
                    onJumpToBottomReady={onJumpToBottomReady}
                    onRevealReady={onRevealReady}
                    onNavigateReady={onNavigateReady}
                    onScrollerChange={setTranscriptScroller}
                    editingLastTurn={editingLastTurn}
                    onEditLastTurn={
                      editLastTurnSupported && !monoTranscript.viewingOlderPage
                        ? () => {
                            onFocus(session.id);
                            recallLastTurnRef.current?.();
                          }
                        : undefined
                    }
                    forkableUserBlockIds={forkableUserBlockIds}
                    onForkFromTurn={
                      onForkFromTurn && !monoTranscript.viewingOlderPage
                        ? (blockId) => onForkFromTurn(session.id, blockId)
                        : undefined
                    }
                    latestTurnAccessory={
                      reviewHidden || agent ? undefined : (
                        <SessionReview
                          sessionId={session.id}
                          editedPaths={editedPaths}
                          cwd={workCwd}
                          enabled={visible}
                          busy={!!session.busy}
                          undoLocked={
                            reviewUndoLocked ||
                            orchestrationRuns.some(
                              (run) =>
                                (run.status === "active" ||
                                  run.status === "paused") &&
                                (run.leadId === session.id ||
                                  run.tasks.some(
                                    (task) => task.sessionId === session.id,
                                  )),
                            )
                          }
                          onOpenDiff={onOpenDiff}
                          onCommit={onCommitChanges}
                        />
                      )
                    }
                  />
                </PooledTranscript>
                {!session.inboxAsk ? (
                  <TranscriptFind
                    blocks={session.blocks}
                    visible={visible}
                    focused={focused}
                    onNavigate={navigateBlock}
                    onSearch={monoTranscript.search}
                    side={
                      session.linkedWorkItemUpdateCard &&
                      session.linkedWorkItemUpdateCard.status !== "loading"
                        ? "left"
                        : "right"
                    }
                  />
                ) : null}
                {/* One mark per message would crowd a Mono's endless chat. */}
                {agent ? null : (
                  <PromptOutline
                    blocks={session.blocks}
                    scope={transcriptScope}
                    scroller={transcriptScroller}
                    visible={visible}
                    revealBlock={revealBlock}
                  />
                )}
                <TranscriptJumpToBottom
                  visibility={jumpVisibility}
                  onJump={() => {
                    if (monoTranscript.viewingOlderPage) {
                      monoTranscript.latest();
                      requestAnimationFrame(() => jumpToBottomRef.current?.());
                    } else jumpToBottomRef.current?.();
                  }}
                />
              </>
            )}
          </div>
          {dockComposer ? (
            <div
              ref={composerDockMotion.dockedRef}
              data-session-composer
              inert={btw.open}
              className={`mx-auto w-full max-w-[min(56rem,var(--chat-column-max-width))] shrink-0${
                // The chat composer's own frame adds 6px; this tops the docked
                // gap up to the landing slot's 12/16px so the first send never
                // moves the box. The Mono plate keeps its own spacing.
                agent ? "" : " pb-1.5 sm:pb-2.5"
              }`}
            >
              {stripTaskList ? (
                <div className="mx-auto mb-1.5 flex w-full max-w-[var(--chat-column-max-width)] justify-center px-2">
                  <TaskStrip
                    key={stripTaskList.key}
                    listKey={stripTaskList.key}
                    items={stripTaskList.items}
                    explanation={stripTaskList.explanation}
                    source={stripTaskList.source}
                    onSaveAsTask={saveStripTask}
                    saveBlockedReason={
                      stripHasOpenTask
                        ? "This chat already has an open task"
                        : undefined
                    }
                  />
                </div>
              ) : null}
              <SessionGoalBar
                sessionId={session.id}
                onDropContinuations={() => {
                  for (const message of session.queuedMessages ?? [])
                    if (message.goalContinuation)
                      onDeleteQueuedMessage(session.id, message.id);
                }}
              />
              {agent ? (
                <>
                  <MessageQueue
                    messages={visibleVibeCompletionMessages(session)}
                    status={session.queueStatus}
                    sendingId={session.sendingQueuedMessageId}
                    onDelete={(messageId) =>
                      onDeleteQueuedMessage(session.id, messageId)
                    }
                    onResume={() => onResumeQueue(session.id)}
                    variant="messages"
                  />
                  {session.pendingQuestion ? (
                    <QuestionForm
                      prompt={session.pendingQuestion}
                      onReply={replyQuestion}
                      onInteraction={(id) =>
                        onQuestionInteraction?.(session.id, id)
                      }
                      keyboardShortcuts={
                        focused && visible ? "global" : "local"
                      }
                    />
                  ) : null}
                  {session.usageLimit ? (
                    <VibeUsageLimitNotice
                      session={session}
                      onModelChange={(harness, model) =>
                        onModelChange(session.id, harness, model)
                      }
                      onAccountChange={
                        onUsageLimitAccountChange
                          ? (accountId) =>
                              onUsageLimitAccountChange(session.id, accountId)
                          : undefined
                      }
                      onResume={() => onUsageLimitResume(session.id)}
                      onResumeAtReset={(enabled) =>
                        onUsageLimitResumeAtReset(session.id, enabled)
                      }
                    />
                  ) : null}
                  <MonoRateLimitWarning session={session} />
                  <VibeComposer
                    key={session.id}
                    sessionId={session.id}
                    name={agent.name}
                    enabled={visible}
                    quoteRequest={quoteRequest}
                    onQuoteRequestConsumed={acknowledgeQuote}
                    onDraftChange={(text) => {
                      draftRef.current = text;
                    }}
                    focusToken={
                      focused && composerFocused
                        ? composerFocusToken
                        : undefined
                    }
                    onFocus={() => onFocus(session.id)}
                    onSubmit={(text, attachments) =>
                      onSubmit(session.id, text, attachments)
                    }
                    // The plan's usage, as the session footer shows it,
                    // which a Mono in full view covers. Its account moves
                    // with the usage-limit notice, not here. A narrow chat
                    // drops it first, then shows the model controls as icons.
                    tools={
                      monoComposerUsage ? (
                        <div className="flex shrink-0 items-center gap-0.5 text-[11px] text-content/55 @max-md:hidden">
                          <UsageChips
                            providers={monoUsageProviders(session.harness)}
                            session={{
                              id: session.id,
                              harness: session.harness,
                              model: session.model,
                              providerAccountId: session.providerAccountId,
                            }}
                            project={session.cwd}
                            accountPicker={false}
                            variant="composer"
                          />
                        </div>
                      ) : undefined
                    }
                    controls={
                      <>
                        <ModelPicker
                          harness={session.harness}
                          model={session.model}
                          values={session.modelSettings}
                          allowedHarnesses={allowedModelHarnesses}
                          project={workCwd}
                          hideSettings
                          hotkeys={focused && !btw.open}
                          variant="text"
                          labelClassName="@max-sm:hidden"
                          onChange={(harness, model) =>
                            onModelChange(session.id, harness, model)
                          }
                          onSettingsChange={(settings) =>
                            onModelSettingsChange(session.id, settings)
                          }
                        />
                        <ModelControlPills
                          harness={session.harness}
                          model={session.model}
                          values={session.modelSettings}
                          variant="text"
                          labelClassName="@max-sm:hidden"
                          onSettingsChange={(settings) =>
                            onModelSettingsChange(session.id, settings)
                          }
                        />
                        {/* A Mono is one long conversation; this is how full
                            its current thread is. It rotates threads itself,
                            so there is nothing to compact here. */}
                        <ContextMeter
                          usage={session.context}
                          blocks={session.blocks}
                        />
                      </>
                    }
                  />
                </>
              ) : (
                composer
              )}
            </div>
          ) : null}
          {environmentOpen && focused && !agent ? (
            <div
              data-environment-card
              className="absolute right-0 top-0 z-30 flex h-full w-[312px] flex-col items-end p-3"
            >
              <div className="flex max-h-full w-72 flex-col">
                <EnvironmentPanel
                  onRunAction={onRunProjectAction}
                  onOpenDiff={onOpenDiff}
                  onCommitChanges={onCommitChanges}
                  onBranchChange={onBranchChange}
                  worktree={Boolean(session.worktreeCwd)}
                  context={{
                    cwd: workCwd,
                    session: {
                      id: session.id,
                      title: session.title,
                      branch: session.branch,
                      harness: session.harness,
                      providerAccountId: session.providerAccountId,
                      linkedWorkItem: session.linkedWorkItem,
                      blocks: session.blocks,
                      backgroundTaskInfos: session.backgroundTaskInfos,
                    },
                  }}
                />
              </div>
            </div>
          ) : null}
          <BtwSheet
            btw={btw}
            cwd={workCwd}
            visible={visible}
            origin={() =>
              composerDockMotion.dockedRef.current?.querySelector<HTMLElement>(
                "[data-composer-origin]",
              ) ?? null
            }
            onSaveNote={notesEnabled ? saveNote : undefined}
            onOpenFile={onOpenFile}
            onOpenDiff={onOpenDiff}
          />
        </div>
      </div>
    </div>
  );
});

/** The providers whose plan usage a Mono on `harness` shows by its composer. */
function monoUsageProviders(harness: HarnessId): RateLimitProvider[] {
  return harness === "claude" ||
    harness === "codex" ||
    harness === "opencode" ||
    harness === "devin"
    ? [harness]
    : [];
}
