import { useSignatureDesign } from "../../themes/signature/effects";
import { signatureFeedback } from "../../themes/signature/feedback";
import { designStyle, useComposerDesign } from "../model/composerDesign";
import { FormatBar } from "./FormatBar";
import { isOwnChatWorkspace } from "../model/chatWorkspace";
import {
  MessageSquare,
  Mic,
  Play,
  Plus,
  Sparkles,
  Square,
  StickyNote,
  Undo2,
  X,
  SendArrow,
} from "../../../shared/ui/icons";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import {
  attachmentsFromFiles,
  filesFromClipboard,
  mergeAttachments,
  pickAttachments,
  revokeAttachment,
} from "../model/attachments";
import { resizeComposer, restoreComposerSize } from "../model/composerResize";
import {
  isFileReferenceText,
  messageFilesFromClipboard,
  nativeClipboardAttachments,
} from "../../../platform/tauri/clipboard";
import { useFileDrop } from "../hooks/useFileDrop";
import type { ContextUsage } from "../model/contextUsage";
import { contextWarningLevel } from "../model/contextUsage";
import {
  loadProjectFiles,
  peekProjectFiles,
  recentOpenedFiles,
  subscribeProjectFiles,
} from "../../files/model/fileIndex";
import {
  fileMentionParts,
  mentionLabel,
  mentionTokenAt,
  rankMentionFiles,
  replaceMentionToken,
  sharedMentionIndex,
  type MentionIndex,
  type MentionToken,
} from "../../files/model/fileMentions";
import type { ProjectFile } from "../../../platform/tauri/fs";
import {
  composeInboxMessage,
  type InboxComposerCard,
} from "../../inbox/model/githubTasks";
import type { HandoffComposerCard } from "../model/handoff";
import {
  looksLikeProject,
  type RecentProject,
} from "../../projects/model/recents";
import type {
  Attachment,
  Block,
  HarnessId,
  MessageQueueStatus,
  QueuedMessage,
  RateLimitWarning,
  UsageLimit,
  RuntimeMode,
  WorkspaceMode,
  ComposerTurnOptions,
} from "../model/session";
import {
  HARNESS_TITLE,
  harnessSupportsAttachments,
  nextRuntimeMode,
  unenforcedAccessNotice,
} from "../model/session";
import type {
  UserQuestionPrompt,
  UserQuestionReply,
} from "../model/userQuestion";
import {
  canShowComposerPrediction,
  shouldAcceptComposerPrediction,
  shouldDismissComposerPrediction,
  type ComposerPredictionEntry,
  type VisibleComposerPrediction,
} from "../model/composerPrediction";
import {
  COMPOSER_MARKDOWN_CLASSES,
  composerMarkdownAllowsTokens,
  composerMarkdownParts,
  type ComposerMarkdownPart,
} from "../model/composerMarkdown";
import { isImeComposition } from "../../../shared/lib/keyboard";
import {
  captureDraft,
  dropPastedText,
  insertRestoredText,
} from "../../../shared/lib/draftRestore";
import {
  createBlankSkill,
  rankSkills,
  hasNativeCommands,
  isNativeCommandPrompt,
  replaceSlashToken,
  skillTextParts,
  slashTokenAt,
  type Skill,
  type SlashToken,
} from "../../skills/model/skills";
import {
  claudeArtifactsHint,
  loadClaudeArtifacts,
} from "../../providers/model/claudeArtifacts";
import { AccessPicker } from "./AccessPicker";
import { ContextMeter } from "./ContextMeter";
import { useDictation } from "./useDictation";
import { insertDictationText } from "../model/dictation";
import { AttachmentChip } from "./AttachmentChip";
import { BranchPicker } from "../../source-control/ui/BranchPicker";
import { WorktreePicker } from "../../source-control/ui/WorktreePicker";
import {
  isWorkspaceModeShortcut,
  WorkspaceIdentity,
  WorkspacePicker,
} from "../../workspace/ui/WorkspacePicker";
import type { Worktree } from "../../source-control/model/worktrees";
import { CwdPicker } from "../../projects/ui/CwdPicker";
import { FileMentionPicker } from "./FileMentionPicker";
import { McpServerPicker } from "./McpServerPicker";
import { FileTypeIcon } from "../../files/ui/FileTypeIcon";
import { InboxMiniCard } from "../../inbox/ui/InboxMiniCard";
import { NoteMiniCard } from "../../notes/ui/NoteMiniCard";
import { HandoffMiniCard } from "./HandoffMiniCard";
import { ModelControlPills, ModelPicker } from "./ModelPicker";
import {
  selectedProviderAccountId,
  supportsProviderAccounts,
} from "../../providers/model/providerAccounts";
import { QuestionForm } from "./QuestionForm";
import { MessageQueue } from "./MessageQueue";
import { SkillPicker } from "../../skills/ui/SkillPicker";
import { pathKey, projectKey } from "../../../shared/lib/paths";
import { consumeQuoteRequest, type QuoteRequest } from "../model/quoteDraft";
import { useTabGroupLogos } from "../../projects/hooks/useTabGroupLogos";
import { useProjectBranchesState } from "../../source-control/hooks/useProjectBranches";
import {
  loadCanvasEnabled,
  loadModelControls,
  loadNotesEnabled,
  subscribeModelControls,
  subscribeNotesEnabled,
} from "../../settings/model/settings";
import {
  isNoteMentionPath,
  loadNotes,
  peekNotes,
  rankNoteFiles,
  notesAsProjectFiles,
  type Note,
  type NoteComposerCard,
} from "../../notes";
import { resolveTabGroupLogo } from "../../workspace/model/tabGroups";
import { subscribeAmbientMotion } from "../../../shared/lib/ambientMotion";
import {
  ComposerFrostBackdrop,
  ComposerWinterCrown,
} from "./ComposerFrostEffect";
import { ComposerPeekPet } from "./CompanionPet";
import { useComposerSkills } from "./useComposerSkills";
import { UsageLimitNotice } from "./UsageLimitNotice";
import { creditBalanceUrl } from "../model/credits";
import { RateLimitWarningNotice } from "./RateLimitWarningNotice";
import { ContextWarningNotice } from "./ContextWarning";
import { rateLimitWarningKey } from "../model/rateLimitWarning";
import { UsageLimitAccountPicker } from "./UsageLimitAccountPicker";
import { consumePlanCommand, PLAN_COMMAND } from "../model/plan";
import {
  consumeOperatorCommand,
  OPERATOR_COMMAND,
} from "../model/operatorCommand";
import {
  consumeOrchestratorCommand,
  ORCHESTRATOR_COMMAND,
} from "../model/orchestratorCommand";
import { consumeDraftCommand, DRAFT_COMMAND } from "../model/draftCommand";
import { InlineTheme, useInlineTheme } from "../../themes/InlineTheme";
import { THEME_COMMAND, themePrompt } from "../../themes/command";
import { CANVAS_INCLUDED } from "../../canvas/model/canvasFeature";
import type { RankedFile } from "../../files/model/fileIndex";
import { DESIGN_COMMAND } from "../../canvas/model/designSkill";
import {
  leadingModeCommand,
  MODE_COMMAND_INDENT,
  ModeCommandText,
  type ComposerMode,
  type ModeCommandToken,
} from "./modeCommands";
import {
  BTW_COMMAND,
  consumeBtwCommand,
  consumeBtwPrefix,
  supportsBtwHarness,
} from "../model/btw";
import { COMPACT_COMMAND, isCompactCommand } from "../model/compact";
import { CONTEXT_COMMAND, isContextCommand } from "../model/contextCommand";
import { EXPORT_COMMAND, isExportCommand } from "../model/exportCommand";
import {
  parseStatuslineCommand,
  STATUSLINE_COMMAND,
} from "../model/statuslineCommand";
import {
  CUSTOM_STATUSLINE_DEFAULT_PRESET,
  saveCustomStatusline,
} from "../../settings/model/statusline";
import { ContextInspector } from "./ContextInspector";
import { PromptHistoryPicker } from "./PromptHistoryPicker";
import {
  lastRestorableQueuedMessage,
  mergeRestoredQueuedText,
} from "../model/messageQueue";
import {
  recordPromptHistory,
  searchPromptHistory,
} from "../model/promptHistory";
import { keybindingPressed } from "../../settings/model/settings";
import {
  consumeSessionFolderCommand,
  isSessionFolderCommand,
  runsSessionFolderCommandOnSpace,
  SESSION_FOLDER_COMMAND,
} from "../model/sessionFolderCommand";
import {
  loadSessionFolders,
  type SessionFolderTarget,
  type SessionFolder,
} from "../model/sessionFolders";
import { SessionFolderPicker } from "./SessionFolderPicker";
import { MCP_COMMAND, isMcpCommand } from "../model/mcpCommand";
import {
  mcpContextText,
  mcpTagParts,
  newMcpTag,
  taggedMcpServers,
  type McpTag,
} from "../model/mcpPicker";
import { getComposerMcpTags, setComposerMcpTags } from "../model/draftCache";
import {
  peekPendingComposerAttachments,
  subscribePendingComposerAttachments,
  takePendingComposerAttachments,
} from "../model/composerAttachments";
import { type McpConnection } from "../../settings/model/mcp";
import {
  getCachedMcpSettings,
  loadMcpSettings,
  subscribeMcpSettings,
  type McpSettingsSnapshot,
} from "../../settings/model/mcpSettingsCache";
import type { LastTurnRecall } from "../model/editLastTurn";
import {
  useComposerAutocorrect,
  usePromptEnhanceEnabled,
  useShowRateLimitWarnings,
} from "../../settings/model/displayPrefs";
import { PROMPT_ENHANCE_MAX_INPUT_CHARS } from "../model/promptEnhance";
import { usePromptEnhance } from "./usePromptEnhance";

type Props = {
  enabled?: boolean;
  focused: boolean;
  focusToken?: number;
  shell?: boolean;
  compact?: boolean;
  placeholder?: string;
  inputAriaLabel?: string;
  disabled?: boolean;
  allowedModelHarnesses?: readonly HarnessId[];
  harness: HarnessId;
  model: string;
  modelSettings?: Record<string, string>;
  runtimeMode: RuntimeMode;
  cwd?: string;
  executionCwd: string;
  sessionId?: string;
  branch?: string;
  recents?: RecentProject[];
  hideProjectPicker?: boolean;
  hideBranchPicker?: boolean;
  hideTopBar?: boolean;
  remoteSession?: boolean;
  remoteFeatures?: { attachments: boolean; plan: boolean; draft: boolean };
  context?: ContextUsage;
  compactSupported?: boolean;
  quoteRequest?: QuoteRequest;
  initialDraft?: string;
  draftResetToken?: number;
  inboxCard?: InboxComposerCard;
  noteCard?: NoteComposerCard;
  handoffCard?: HandoffComposerCard;
  question?: UserQuestionPrompt;
  questionShortcuts?: "global" | "local";
  prediction?: string | null;
  onPredictionAccepted?: () => void;
  onPredictionDismissed?: () => void;
  onPredictionVisibilityChange?: (visible: boolean) => void;
  readPrediction?: () => VisibleComposerPrediction | null;
  readPredictionEntry?: (key: string) => ComposerPredictionEntry | undefined;
  busy?: boolean;
  allowBusySubmit?: boolean;
  editLastTurnSupported?: boolean;
  lastTurnRecall?: LastTurnRecall | null;
  queuedMessages?: QueuedMessage[];
  queueStatus?: MessageQueueStatus;
  usageLimit?: UsageLimit;
  rateLimitWarning?: RateLimitWarning;
  hotkeys?: boolean;
  onFocus: () => void;
  onCwdChange: (cwd: string) => void;
  onBranchChange?: () => void;
  onWorktreeChange?: (tree: Worktree) => Promise<void>;
  draftWorkspace?: boolean;
  workspaceMode?: WorkspaceMode;
  worktreeBase?: string;
  onWorkspaceModeChange?: (mode: WorkspaceMode, base?: string) => void;
  onWorktreeBaseChange?: (base: string) => void;
  worktreeRemoved?: boolean;
  onManageWorktrees?: () => void;
  onNewTerminal?: () => void;
  onModelChange: (harness: HarnessId, model: string) => void;
  onModelSettingsChange?: (settings: Record<string, string>) => void;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
  onQuoteRequestConsumed?: (id: number) => void;
  onInboxCardDismiss?: () => void;
  onNoteCardDismiss?: () => void;
  onHandoffCardDismiss?: () => void;
  onQuestionReply?: (requestId: number, reply: UserQuestionReply) => void;
  onQuestionInteraction?: (requestId: number) => void;
  onSubmit: (
    text: string,
    attachments: Attachment[],
    options?: ComposerTurnOptions,
  ) => boolean | void | Promise<boolean | void>;
  onBtwCommand?: (
    text: string,
    options?: { draft?: boolean },
  ) => boolean | void;
  canSaveDraft?: boolean;
  onSaveDraft?: (text: string, attachments: Attachment[]) => boolean | void;
  onStop?: () => void;
  onCompactContext?: () => boolean;
  onExportSession?: () => void;
  onOpenStatuslineSettings?: () => void;
  sessionBlocks?: readonly Block[];
  onPlaceInFolder?: (target: SessionFolderTarget) => void;
  onDeleteQueuedMessage?: (messageId: string) => void;
  onEditQueuedMessage?: (messageId: string, text: string) => void;
  onQueuedMessageEditingChange?: (messageId?: string) => void;
  onSteerQueuedMessage?: (messageId: string) => void;
  onResumeQueue?: () => void;
  onMoveQueuedMessage?: (messageId: string, direction: -1 | 1) => void;
  queueSendingId?: string;
  queueWaitingForApproval?: boolean;
  onResume?: () => void;
  resumeOffered?: boolean;
  failedTurn?: boolean;
  onUsageLimitResume?: () => void;
  onUsageLimitResumeAtReset?: (enabled: boolean) => void;
  onUsageLimitDismiss?: () => void;
  onUsageLimitAccountChange?: (accountId: string) => void;
  providerAccountId?: string;
  onOpenFile?: (path: string) => void;
  onHasAttachmentsChange?: (attached: boolean) => void;
  onDraftChange?: (text: string) => void;
  onRecallLastTurnReady?: (recall: () => void) => void;
  onEditingLastTurnChange?: (editing: boolean) => void;
  children?: ReactNode;
};

const ORBIT_TAIL = [24, 22, 20, 18, 16, 14, 12, 10, 8, 6, 4, 2];

function ToolButton({
  active,
  disabled,
  pressed,
  busy,
  label,
  title,
  onClick,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  pressed?: boolean;
  busy?: boolean;
  label: string;
  title?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title ?? label}
      aria-label={label}
      aria-pressed={pressed}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-7 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 ${
        active
          ? "bg-selection-emphasis text-content"
          : "text-content/60 hover:bg-content/[.07] hover:text-content"
      } disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-content/50`}
    >
      {children}
    </button>
  );
}

export function Composer({
  enabled = true,
  focused,
  focusToken,
  hotkeys = false,
  shell = false,
  compact = false,
  placeholder,
  inputAriaLabel,
  disabled = false,
  harness,
  model,
  allowedModelHarnesses,
  modelSettings = {},
  runtimeMode,
  cwd = "~",
  executionCwd,
  sessionId,
  branch,
  recents = [],
  hideProjectPicker = false,
  hideBranchPicker = false,
  hideTopBar = false,
  remoteSession = false,
  remoteFeatures,
  context,
  compactSupported = false,
  quoteRequest,
  initialDraft,
  draftResetToken,
  inboxCard,
  noteCard,
  handoffCard,
  question,
  prediction = null,
  onPredictionAccepted,
  onPredictionDismissed,
  onPredictionVisibilityChange,
  readPrediction,
  readPredictionEntry,
  busy = false,
  allowBusySubmit = true,
  editLastTurnSupported = false,
  lastTurnRecall = null,
  queuedMessages = [],
  queueStatus,
  usageLimit,
  rateLimitWarning,
  onFocus,
  onCwdChange,
  onBranchChange,
  onWorktreeChange,
  draftWorkspace = false,
  workspaceMode,
  worktreeBase,
  onWorkspaceModeChange,
  onWorktreeBaseChange,
  worktreeRemoved = false,
  onManageWorktrees,
  onNewTerminal,
  onModelChange,
  onModelSettingsChange,
  onRuntimeModeChange,
  onQuoteRequestConsumed,
  onInboxCardDismiss,
  onBtwCommand,
  onNoteCardDismiss,
  onHandoffCardDismiss,
  onQuestionReply,
  onQuestionInteraction,
  questionShortcuts = "global",
  onSubmit,
  canSaveDraft = false,
  onSaveDraft,
  onStop,
  onCompactContext,
  onExportSession,
  onOpenStatuslineSettings,
  sessionBlocks,
  onPlaceInFolder,
  onDeleteQueuedMessage,
  onEditQueuedMessage,
  onQueuedMessageEditingChange,
  onSteerQueuedMessage,
  onResumeQueue,
  onMoveQueuedMessage,
  queueSendingId,
  queueWaitingForApproval,
  onResume,
  resumeOffered = false,
  failedTurn = false,
  onUsageLimitResume,
  onUsageLimitResumeAtReset,
  onUsageLimitDismiss,
  onUsageLimitAccountChange,
  providerAccountId,
  onOpenFile,
  onHasAttachmentsChange,
  onDraftChange,
  onRecallLastTurnReady,
  onEditingLastTurnChange,
  children,
}: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const insertDictation = useCallback((text: string) => {
    const field = ref.current;
    if (!field) return;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    const next = insertDictationText(field.value, start, end, text);
    if (next.value === field.value) return;
    field.value = next.value;
    field.setSelectionRange(next.caret, next.caret);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }, []);
  const dictation = useDictation(insertDictation);
  const dictationActionLabel =
    dictation.status === "idle"
      ? "Dictate"
      : dictation.status === "starting"
        ? "Cancel dictation"
        : "Stop dictation";
  const dictationLabel = dictation.capability.supported
    ? dictationActionLabel
    : `${dictation.capability.label}: ${dictation.capability.reason}`;
  const dictationTitle = !dictation.capability.supported
    ? dictation.capability.reason
    : dictation.capability.provider === "web"
      ? `${dictationActionLabel}. ${dictation.capability.description}`
      : dictationActionLabel;
  const orbitId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const attachmentsRef = useRef<Attachment[]>([]);
  const borrowedAttachmentIdsRef = useRef(new Set<string>());
  const attachmentLifecycleRef = useRef(0);
  const consumedQuoteId = useRef<number | null>(null);
  const draftRevisionRef = useRef(0);
  const draftResetTokenRef = useRef(draftResetToken);
  const pasteGenerationRef = useRef(0);
  const pasteFlightRef = useRef<Promise<void> | null>(null);
  const submitLockRef = useRef(false);
  const positionedInitialDraft = useRef(false);
  const slashRef = useRef<SlashToken | null>(null);
  const mentionRef = useRef<MentionToken | null>(null);
  const [draft, setDraft] = useState(initialDraft ?? "");
  // EXTERNAL(WebKit): When React updates a textarea's `defaultValue`, it rewrites the text node
  // and causes WebKit to reset the field and prematurely commit active IME compositions.
  const [mountDraft] = useState(initialDraft);
  const { branches: draftBranches } = useProjectBranchesState(
    executionCwd,
    draftWorkspace && enabled && !busy,
  );
  const resolvedWorktreeBase =
    worktreeBase && worktreeBase !== "HEAD"
      ? worktreeBase
      : branch || draftBranches?.current || worktreeBase || undefined;
  useEffect(() => {
    if (
      draftWorkspace &&
      workspaceMode === "worktree" &&
      worktreeBase === "HEAD" &&
      draftBranches?.current
    ) {
      onWorktreeBaseChange?.(draftBranches.current);
    }
  }, [
    draftBranches?.current,
    draftWorkspace,
    onWorktreeBaseChange,
    workspaceMode,
    worktreeBase,
  ]);
  const [hasValue, setHasValue] = useState(
    () =>
      (initialDraft ?? "").trim().length > 0 ||
      !!inboxCard ||
      !!noteCard ||
      !!handoffCard,
  );
  const [questionExpanded, setQuestionExpanded] = useState(false);
  useEffect(() => {
    if (!question) setQuestionExpanded(false);
  }, [question]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  useEffect(() => {
    onHasAttachmentsChange?.(attachments.length > 0);
  }, [attachments.length, onHasAttachmentsChange]);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const routedAttachments = useSyncExternalStore(
    subscribePendingComposerAttachments,
    () => peekPendingComposerAttachments(sessionId),
    () => peekPendingComposerAttachments(sessionId),
  );
  useEffect(() => {
    if (routedAttachments.length === 0 || !sessionId) return;
    const taken = takePendingComposerAttachments(sessionId);
    if (taken.length > 0) setAttachments((prev) => [...prev, ...taken]);
  }, [routedAttachments, sessionId]);
  const [planSelected, setPlanSelected] = useState(false);
  const [operatorSelected, setOperatorSelected] = useState(false);
  const [orchestrationSelected, setOrchestrationSelected] = useState(false);
  const [draftSelected, setDraftSelected] = useState(false);
  const [slash, setSlash] = useState<SlashToken | null>(null);
  const [skillActive, setSkillActive] = useState(0);
  const [creatingSkill, setCreatingSkill] = useState(false);
  const [sessionFolderOpen, setSessionFolderOpen] = useState(false);
  const [sessionFolders, setSessionFolders] = useState<SessionFolder[]>([]);
  const [sessionFolderSelected, setSessionFolderSelected] = useState(false);
  const [mcpPickerOpen, setMcpPickerOpen] = useState(false);
  const [historySearchOpen, setHistorySearchOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState("");
  const [historyActive, setHistoryActive] = useState(0);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [contextInspectorOpen, setContextInspectorOpen] = useState(false);
  const [mcpConnections, setMcpConnections] = useState<McpConnection[]>([]);
  const [mcpStatus, setMcpStatus] = useState<Map<string, string>>(new Map());
  const [mcpLoading, setMcpLoading] = useState(false);
  const [mcpError, setMcpError] = useState("");
  const [selectedMcp, setSelectedMcp] = useState<McpTag[]>(() =>
    sessionId ? getComposerMcpTags(sessionId) : [],
  );
  const mcpInsertAt = useRef<number | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const remote = remoteSession;
  const localCwd = remote ? "" : executionCwd;
  const fileCwd = enabled ? localCwd : "";
  const [files, setFiles] = useState<ProjectFile[]>(
    () => peekProjectFiles(fileCwd) ?? [],
  );
  const notesEnabled = useSyncExternalStore(
    subscribeNotesEnabled,
    loadNotesEnabled,
    () => true,
  );
  const design = useComposerDesign();
  const storedModelControls = useSyncExternalStore(
    subscribeModelControls,
    loadModelControls,
    () => "menu" as const,
  );
  const modelControls =
    design.model === "Default"
      ? storedModelControls
      : design.model === "Beside"
        ? "beside"
        : "menu";
  const [wideToolbar, setWideToolbar] = useState(true);
  useEffect(() => {
    const box = boxRef.current;
    if (!box || modelControls !== "beside" || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (width <= 0) return;
      setWideToolbar((wide) => width >= (wide ? 600 : 632));
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [modelControls]);
  const controlsBeside = modelControls === "beside" && wideToolbar;
  const [notes, setNotes] = useState<Note[]>(() => peekNotes() ?? []);
  const [mention, setMention] = useState<MentionToken | null>(null);
  const [mentionActive, setMentionActive] = useState(0);
  const [resendEdited, setResendEdited] = useState(false);
  const autocorrect = useComposerAutocorrect();
  const showRateLimitWarnings = useShowRateLimitWarnings();
  const promptEnhanceEnabled = usePromptEnhanceEnabled();
  const pickerAccountId =
    providerAccountId ??
    (supportsProviderAccounts(harness)
      ? selectedProviderAccountId(harness, cwd)
      : undefined);
  const promptEnhance = usePromptEnhance({
    harness,
    cwd: executionCwd,
    model,
    modelSettings,
    providerAccountId: pickerAccountId,
  });
  const [enhancedOriginal, setEnhancedOriginal] = useState<{
    original: string;
    enhanced: string;
    local?: boolean;
  } | null>(null);
  const invalidateEnhancement = useCallback(() => {
    draftRevisionRef.current += 1;
    promptEnhance.cancel();
    promptEnhance.clearError();
    setEnhancedOriginal(null);
  }, [promptEnhance.cancel, promptEnhance.clearError]);
  const [dismissedWarningKey, setDismissedWarningKey] = useState<string | null>(
    null,
  );
  const warningKey = rateLimitWarningKey(sessionId, rateLimitWarning);
  const contextWarning = contextWarningLevel(context);
  const contextWarningKey = contextWarning
    ? `${sessionId ?? ""}:${contextWarning}`
    : null;
  const [dismissedContextWarningKey, setDismissedContextWarningKey] = useState<
    string | null
  >(null);
  const groupLogos = useTabGroupLogos();
  const projectLogoPath = resolveTabGroupLogo(projectKey(cwd), groupLogos);

  slashRef.current = slash;
  mentionRef.current = mention;

  attachmentsRef.current = attachments;

  const canvasSearch = CANVAS_INCLUDED && !remote && /^canvas(:|$)/i.test(mention?.query ?? "") && loadCanvasEnabled();
  const [screens, setScreens] = useState<RankedFile[]>([]);
  useEffect(() => {
    if (!CANVAS_INCLUDED || !canvasSearch || !sessionId) return;
    let disposed = false;
    void import("../../canvas/model/canvasMentions")
      .then(async ({linkedCanvas, canvasChoices}) => {
        const work = await linkedCanvas(sessionId);
        if (!disposed && work) setScreens(canvasChoices(work));
      }).catch(() => {});
    return () => { disposed = true; setScreens([]); };
  }, [canvasSearch, sessionId]);
  const mentionOpen =
    !remote && mention !== null && (looksLikeProject(cwd) || notesEnabled || canvasSearch);
  const navigationEmpty =
    draft.length === 0 &&
    attachments.length === 0 &&
    !inboxCard &&
    !noteCard &&
    !handoffCard;
  const [settledPrediction, setSettledPrediction] = useState<string | null>(null);
  const settledPredictionRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (settledPrediction !== null && prediction !== settledPrediction) {
      settledPredictionRef.current = null;
      setSettledPrediction(null);
    }
  }, [prediction, settledPrediction]);
  const settlePrediction = useCallback((suggestion: string) => {
    if (settledPredictionRef.current === suggestion) return false;
    settledPredictionRef.current = suggestion;
    setSettledPrediction(suggestion);
    return true;
  }, []);
  const dismissPrediction = useCallback(
    (suggestion: string) => {
      if (!settlePrediction(suggestion)) return;
      onPredictionDismissed?.();
    },
    [onPredictionDismissed, settlePrediction],
  );
  const predictionTargetOpen =
    navigationEmpty &&
    canShowComposerPrediction({
      prompt: draft,
      hasAttachments: attachments.length > 0,
      menuOpen:
        creatingSkill ||
        mcpPickerOpen ||
        sessionFolderOpen ||
        mention !== null ||
        slash !== null,
      hasLiveTurn: !!busy,
      hasQueuedTurns: queuedMessages.length > 0,
      hasPendingUserInput: Boolean(question),
      isApprovalState: false,
      isReadOnly: !!disabled || remote,
    });
  const predictionVisible =
    predictionTargetOpen &&
    prediction !== null &&
    prediction.length > 0 &&
    prediction !== settledPrediction;
  const readLivePrediction = (): {
    visible: VisibleComposerPrediction | null;
    entry: ComposerPredictionEntry | undefined;
  } => {
    if (!predictionTargetOpen) return { visible: null, entry: undefined };
    const visible = readPrediction
      ? readPrediction()
      : prediction
        ? { key: "", suggestion: prediction }
        : null;
    if (
      !visible ||
      visible.suggestion.length === 0 ||
      visible.suggestion === settledPredictionRef.current
    ) {
      return { visible: null, entry: undefined };
    }
    const entry = readPredictionEntry?.(visible.key) ?? {
      status: "ready" as const,
      suggestion: visible.suggestion,
    };
    return { visible, entry };
  };
  useEffect(() => {
    onPredictionVisibilityChange?.(predictionTargetOpen);
  }, [predictionTargetOpen, onPredictionVisibilityChange]);
  const skillPickerOpen = creatingSkill || slash !== null;
  const pickerOpen =
    skillPickerOpen ||
    sessionFolderOpen ||
    mcpPickerOpen ||
    historySearchOpen ||
    contextInspectorOpen;
  const skillCatalog = useComposerSkills({
    harness,
    executionCwd: localCwd,
    sessionId,
    pickerOpen: pickerOpen && !remote,
  });
  const skills = skillCatalog.skills;
  const slashItems = useMemo(
    () =>
      remote
        ? [
            ...(remoteFeatures?.plan ? [PLAN_COMMAND] : []),
            ...(remoteFeatures?.draft && canSaveDraft && onSaveDraft ? [DRAFT_COMMAND] : []),
            COMPACT_COMMAND,
            CONTEXT_COMMAND,
            ...(onExportSession ? [EXPORT_COMMAND] : []),
          ]
        : [
            SESSION_FOLDER_COMMAND,
            MCP_COMMAND,
            THEME_COMMAND,
            OPERATOR_COMMAND,
            ...(loadCanvasEnabled() ? [DESIGN_COMMAND] : []),
            ...(hideTopBar ? [] : [ORCHESTRATOR_COMMAND]),
            PLAN_COMMAND,
            ...(canSaveDraft && onSaveDraft ? [DRAFT_COMMAND] : []),
            COMPACT_COMMAND,
            CONTEXT_COMMAND,
            ...(onExportSession ? [EXPORT_COMMAND] : []),
            ...(!hideTopBar ? [STATUSLINE_COMMAND] : []),
            ...(supportsBtwHarness(harness) ? [BTW_COMMAND] : []),
            ...skills.filter(
              (skill) =>
                ![THEME_COMMAND.name, OPERATOR_COMMAND.name, "mono", "vibegrid"].includes(
                  skill.name,
                ) &&
                (skill.kind === "native" ||
                  (skill.name !== PLAN_COMMAND.name &&
                    skill.name !== COMPACT_COMMAND.name &&
                    skill.name !== CONTEXT_COMMAND.name &&
                    skill.name !== EXPORT_COMMAND.name &&
                    skill.name !== STATUSLINE_COMMAND.name &&
                    skill.name !== SESSION_FOLDER_COMMAND.name &&
                    skill.name !== MCP_COMMAND.name &&
                    skill.name !== ORCHESTRATOR_COMMAND.name &&
                    skill.name !== DRAFT_COMMAND.name &&
                    skill.name !== DESIGN_COMMAND.name &&
                    skill.name !== BTW_COMMAND.name)),
            ),
          ],
    [
      harness,
      skills,
      remote,
      remoteFeatures?.plan,
      remoteFeatures?.draft,
      hideTopBar,
      canSaveDraft,
      onSaveDraft,
      onExportSession,
    ],
  );
  const historyMatches = useMemo(
    () =>
      historySearchOpen
        ? searchPromptHistory({
            query: historyQuery,
            sessionBlocks,
            sessionId,
            cwd,
            harness,
          })
        : [],
    [historySearchOpen, historyQuery, sessionBlocks, sessionId, cwd, harness, historyRevision],
  );
  const skillLimit = hasNativeCommands(harness)
    ? Number.POSITIVE_INFINITY
    : undefined;
  const rankedSkills = rankSkills(slashItems, slash?.query ?? "", skillLimit);
  const inlineTheme = useInlineTheme(sessionId);
  const themeInput = remote ? null : themePrompt(draft);
  const attachmentsSupported =
    themeInput !== null ||
    ((!remote || !!remoteFeatures?.attachments) && harnessSupportsAttachments(harness));
  const artifactsHint =
    harness === "claude"
      ? claudeArtifactsHint(draft, loadClaudeArtifacts())
      : null;
  const skillNames = useMemo(
    () => new Set(slashItems.map((skill) => skill.invocation)),
    [slashItems],
  );
  const leadingMode = leadingModeCommand(draft, skillNames);
  const modeIndent = leadingMode ? MODE_COMMAND_INDENT : undefined;
  useLayoutEffect(() => {
    if (ref.current) resizeComposer(ref.current);
  }, [modeIndent]);
  useLayoutEffect(() => {
    if (ref.current) resizeComposer(ref.current);
  }, [design.size, design.leading, design.height, design.face, design.weight]);
  const mentionIndex = useMemo(
    () =>
      sharedMentionIndex(files, notesEnabled ? notesAsProjectFiles(notes) : []),
    [files, notes, notesEnabled],
  );
  const mentionIndexRef = useRef<MentionIndex>(mentionIndex);
  mentionIndexRef.current = mentionIndex;
  const rankedFiles = useMemo(() => {
    if (!mentionOpen) return [];
    if (canvasSearch) {
      const query = (mention?.query ?? "").slice(7).toLowerCase();
      const matches = screens.filter(s => s.relative.toLowerCase().includes(query));
      const sources = looksLikeProject(executionCwd)
        ? rankMentionFiles(files.filter(f => /\.(tsx?|jsx?|vue|svelte|html?|astro|swift|dart|kt)$/i.test(f.name)), query, recentOpenedFiles(executionCwd))
          .filter(f => !f.isDir)
          .map(f => ({ ...f, path: "canvas:" + encodeURI(f.relative).replace(/#/g, "%23") }))
        : [];
      return [...matches, ...sources];
    }
    const fileHits = looksLikeProject(executionCwd)
      ? rankMentionFiles(
          files,
          mention?.query ?? "",
          recentOpenedFiles(executionCwd),
        )
      : [];
    const noteHits = notesEnabled
      ? rankNoteFiles(notes, mention?.query ?? "")
      : [];
    const seen = new Set(noteHits.map((file) => file.path));
    return [...noteHits, ...fileHits.filter((file) => !seen.has(file.path))];
  }, [canvasSearch, screens, executionCwd, files, mention?.query, mentionOpen, notes, notesEnabled]);

  const syncHasValue = useCallback(
    (text: string, files: Attachment[]) => {
      setHasValue(
        text.trim().length > 0 ||
          files.length > 0 ||
          !!inboxCard ||
          !!noteCard ||
          !!handoffCard,
      );
    },
    [inboxCard, noteCard, handoffCard],
  );

  const operatorActive =
    operatorSelected || leadingMode?.name === OPERATOR_COMMAND.name;
  const orchestrationActive =
    orchestrationSelected || leadingMode?.name === ORCHESTRATOR_COMMAND.name;
  const draftActive = draftSelected || leadingMode?.name === DRAFT_COMMAND.name;
  const planActive = planSelected || leadingMode?.name === PLAN_COMMAND.name;

  const clearLeadingMode = (name: string) => {
    const el = ref.current;
    if (!el || leadingModeCommand(el.value, skillNames)?.name !== name) return;
    const next = el.value.replace(/^\/[a-z]+\s?/, "");
    el.value = next;
    resizeComposer(el);
    el.setSelectionRange(0, 0);
    invalidateEnhancement();
    setDraft(next);
    onDraftChange?.(next);
    syncHasValue(next, attachmentsRef.current);
  };

  const mode: ComposerMode = planActive
    ? "plan"
    : operatorActive
      ? "operator"
      : orchestrationActive
        ? "orchestrator"
        : "standard";
  const availableModes: ComposerMode[] = ["standard"];
  if (!remote || remoteFeatures?.plan) availableModes.push("plan");
  if (!remote) availableModes.push("operator");
  if (!remote && !hideTopBar) availableModes.push("orchestrator");

  const selectMode = (next: ComposerMode | "draft") => {
    if (
      leadingMode &&
      leadingMode.name !== next &&
      [
        PLAN_COMMAND.name,
        OPERATOR_COMMAND.name,
        ORCHESTRATOR_COMMAND.name,
        DRAFT_COMMAND.name,
      ].includes(leadingMode.name)
    ) {
      clearLeadingMode(leadingMode.name);
      setSlash(null);
    }
    setPlanSelected(next === "plan");
    setOperatorSelected(next === "operator");
    setOrchestrationSelected(next === "orchestrator");
    setDraftSelected(next === "draft");
    ref.current?.focus();
  };

  const openMcpPicker = useCallback(() => {
    setMcpConnections([]);
    setMcpStatus(new Map());
    setMcpError("");
    setMcpLoading(true);
    setMcpPickerOpen(true);
  }, []);

  useEffect(() => {
    if (!mcpPickerOpen) return;
    const apply = (snapshot: McpSettingsSnapshot) => {
      setMcpConnections(snapshot.servers);
      setMcpStatus(
        new Map(
          snapshot.servers
            .filter((server) => server.provider === "claude")
            .map((server) => [server.name, server.status]),
        ),
      );
      setMcpError(snapshot.error);
      setMcpLoading(false);
    };
    const stop = subscribeMcpSettings(executionCwd, apply);
    const cached = getCachedMcpSettings(executionCwd);
    if (cached) apply(cached);
    void loadMcpSettings(executionCwd, false, {
      claudeHealth: harness === "claude",
    });
    return stop;
  }, [executionCwd, harness, mcpPickerOpen]);

  useEffect(() => {
    setMcpPickerOpen(false);
    setHistorySearchOpen(false);
    setContextInspectorOpen(false);
  }, [executionCwd, harness, sessionId]);

  useEffect(() => {
    if (sessionId) setComposerMcpTags(sessionId, selectedMcp);
  }, [sessionId, selectedMcp]);

  useEffect(() => {
    syncHasValue(ref.current?.value ?? "", attachmentsRef.current);
  }, [inboxCard, noteCard, handoffCard, syncHasValue]);

  const addAttachments = useCallback(
    (incoming: Attachment[]) => {
      if (!attachmentsSupported || incoming.length === 0) return;
      const next = mergeAttachments(attachmentsRef.current, incoming);
      attachmentsRef.current = next;
      setAttachments(next);
      setPasteError(null);
      draftRevisionRef.current += 1;
      syncHasValue(ref.current?.value ?? "", next);
      ref.current?.focus();
    },
    [attachmentsSupported, syncHasValue],
  );
  const fileDropStateRef = useRef({
    attachmentsSupported,
    remote,
    addAttachments,
  });
  fileDropStateRef.current = { attachmentsSupported, remote, addAttachments };

  const rememberAttachmentRead = useCallback((work: Promise<void>) => {
    const flight = work.then(
      () => undefined,
      () => undefined,
    );
    const previous = pasteFlightRef.current;
    const joined = previous ? previous.then(() => flight) : flight;
    pasteFlightRef.current = joined;
    void joined.finally(() => {
      if (pasteFlightRef.current === joined) pasteFlightRef.current = null;
    });
  }, []);

  const readDroppedAttachments = useCallback(
    (read: () => Promise<Attachment[]>) => {
      const generation = pasteGenerationRef.current;
      setPasteError(null);
      rememberAttachmentRead(
        read()
          .then((incoming) => {
            if (
              pasteGenerationRef.current !== generation ||
              !fileDropStateRef.current.attachmentsSupported
            ) {
              incoming.forEach(revokeAttachment);
              return;
            }
            if (incoming.length === 0) {
              setPasteError(
                "Nothing to attach from that drop — the file may have been moved, renamed, or deleted.",
              );
              return;
            }
            fileDropStateRef.current.addAttachments(incoming);
          })
          .catch((reason: unknown) => {
            if (pasteGenerationRef.current !== generation) return;
            setPasteError(
              reason instanceof Error ? reason.message : String(reason),
            );
          }),
      );
    },
    [rememberAttachmentRead],
  );

  const removeAttachment = useCallback(
    (id: string) => {
      const previous = attachmentsRef.current;
      const removed = previous.find((file) => file.id === id);
      if (removed && !borrowedAttachmentIdsRef.current.delete(removed.id)) {
        revokeAttachment(removed);
      }
      const next = previous.filter((file) => file.id !== id);
      attachmentsRef.current = next;
      draftRevisionRef.current += 1;
      setAttachments(next);
      setPasteError(null);
      syncHasValue(ref.current?.value ?? "", next);
      ref.current?.focus();
    },
    [syncHasValue],
  );
  useEffect(() => {
    const lifecycle = ++attachmentLifecycleRef.current;
    return () => {
      queueMicrotask(() => {
        if (attachmentLifecycleRef.current !== lifecycle) return;
        pasteGenerationRef.current += 1;
        for (const file of attachmentsRef.current) {
          if (!borrowedAttachmentIdsRef.current.delete(file.id)) {
            revokeAttachment(file);
          }
        }
        attachmentsRef.current = [];
        borrowedAttachmentIdsRef.current.clear();
      });
    };
  }, []);

  useEffect(() => {
    if (attachmentsSupported) return;
    const previous = attachmentsRef.current;
    if (previous.length === 0) return;
    for (const file of previous) {
      if (!borrowedAttachmentIdsRef.current.delete(file.id)) {
        revokeAttachment(file);
      }
    }
    attachmentsRef.current = [];
    setAttachments([]);
    syncHasValue(ref.current?.value ?? "", []);
  }, [attachmentsSupported, syncHasValue]);

  useEffect(() => {
    setSkillActive(0);
  }, [slash?.query, cwd]);

  useEffect(() => {
    setSessionFolderOpen(false);
    setSessionFolderSelected(false);
  }, [cwd]);

  useEffect(() => {
    setSkillActive((index) =>
      rankedSkills.length === 0 ? 0 : Math.min(index, rankedSkills.length - 1),
    );
  }, [rankedSkills.length]);

  useEffect(() => {
    let cancelled = false;
    const apply = (next: ProjectFile[]) => {
      if (!cancelled) setFiles(next);
    };
    const cached = peekProjectFiles(fileCwd);
    apply(cached ?? []);
    if (!fileCwd) return;
    void loadProjectFiles(fileCwd, mentionOpen)
      .then(apply)
      .catch(() => undefined);
    const unsub = subscribeProjectFiles(() => {
      const next = peekProjectFiles(fileCwd);
      if (next) apply(next);
    });
    return () => {
      cancelled = true;
      unsub();
    };
  }, [fileCwd, mentionOpen]);

  useEffect(() => {
    if (!mentionOpen || !notesEnabled) return;
    let cancelled = false;
    void loadNotes().then((next) => {
      if (!cancelled) setNotes(next);
    });
    return () => {
      cancelled = true;
    };
  }, [mentionOpen, notesEnabled]);

  useEffect(() => {
    setMentionActive(0);
  }, [mention?.query, cwd]);

  useEffect(() => {
    setMentionActive((index) =>
      rankedFiles.length === 0 ? 0 : Math.min(index, rankedFiles.length - 1),
    );
  }, [rankedFiles.length]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !initialDraft) return;
    if (el.value !== initialDraft) el.value = initialDraft;
    if (!positionedInitialDraft.current) {
      const end = el.value.length;
      el.setSelectionRange(end, end);
      positionedInitialDraft.current = true;
    }
    resizeComposer(el);
  }, [initialDraft]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    let frame = 0;
    const observer = new ResizeObserver((entries) => {
      if (!entries.some((entry) => entry.contentRect.width > 0)) return;
      // EXTERNAL(ResizeObserver): Mutating an observed element's height synchronously inside a
      // ResizeObserver callback triggers browser ResizeObserver loop errors, requiring deferral
      // to `requestAnimationFrame`.
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        restoreComposerSize(el);
      });
    });
    observer.observe(el);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [enabled]);

  useEffect(() => {
    onDraftChange?.(draft);
  }, [draft, onDraftChange]);
  useEffect(() => {
    if (
      draftResetToken == null ||
      draftResetTokenRef.current === draftResetToken
    ) {
      return;
    }
    draftResetTokenRef.current = draftResetToken;
    pasteGenerationRef.current += 1;
    invalidateEnhancement();
    if (ref.current) {
      ref.current.value = "";
      ref.current.style.height = "auto";
    }
    setDraft("");
    onDraftChange?.("");
    setDraftSelected(false);
    setPlanSelected(false);
    setOrchestrationSelected(false);
    setSessionFolderSelected(false);
    setSessionFolderOpen(false);
    setMcpPickerOpen(false);
    setSelectedMcp([]);
    setSlash(null);
    setMention(null);
    setCreatingSkill(false);
    setCreateError(null);
    borrowedAttachmentIdsRef.current.clear();
    attachmentsRef.current = [];
    setAttachments([]);
    syncHasValue("", []);
  }, [draftResetToken, invalidateEnhancement, onDraftChange, syncHasValue]);

  useLayoutEffect(() => {
    if (ref.current) restoreComposerSize(ref.current);
  }, [design]);

  const syncHighlightScroll = useCallback((el: HTMLTextAreaElement) => {
    const highlight = highlightRef.current;
    if (!highlight) return;
    highlight.scrollTop = el.scrollTop;
    highlight.scrollLeft = el.scrollLeft;
    const field = el.parentElement;
    if (!field) return;
    field.toggleAttribute("data-more-above", el.scrollTop > 1);
    field.toggleAttribute(
      "data-more-below",
      el.scrollHeight - el.clientHeight - el.scrollTop > 1,
    );
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    syncHighlightScroll(el);
    const frame = requestAnimationFrame(() => {
      if (ref.current === el) syncHighlightScroll(el);
    });
    return () => cancelAnimationFrame(frame);
  }, [draft, syncHighlightScroll, design]);

  const syncTokensFromTextarea = (el: HTMLTextAreaElement) => {
    if (creatingSkill) return;
    const cursor = el.selectionStart ?? 0;
    const token = slashTokenAt(el.value, cursor, hasNativeCommands(harness));
    setSlash(token);
    setMention(token ? null : mentionTokenAt(el.value, cursor));
  };

  const openSessionFolderPicker = useCallback(() => {
    setSessionFolders(loadSessionFolders(cwd));
    setSessionFolderOpen(true);
  }, [cwd]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !quoteRequest) return;

    const result = consumeQuoteRequest(
      el.value,
      consumedQuoteId.current,
      quoteRequest,
    );
    consumedQuoteId.current = result.consumedId;
    if (result.changed) {
      el.value = result.draft;
      resizeComposer(el);
      invalidateEnhancement();
      setDraft(result.draft);
      syncHasValue(result.draft, attachmentsRef.current);
      setSlash(null);
      setMention(null);
      setCreatingSkill(false);
      setCreateError(null);
      el.setSelectionRange(result.draft.length, result.draft.length);
      el.focus();
    }
    onQuoteRequestConsumed?.(quoteRequest.id);
  }, [invalidateEnhancement, onQuoteRequestConsumed, quoteRequest, syncHasValue]);

  const enterBtwFromPrefix = useCallback(
    (el: HTMLTextAreaElement) => {
      if (!onBtwCommand || inboxCard || noteCard || handoffCard) return false;
      if (attachmentsRef.current.length > 0) return false;
      const rest = consumeBtwPrefix(el.value);
      if (rest == null || onBtwCommand(rest, { draft: true }) === false) {
        return false;
      }
      el.value = "";
      resizeComposer(el);
      invalidateEnhancement();
      setDraft("");
      onDraftChange?.("");
      syncHasValue("", attachmentsRef.current);
      setSlash(null);
      setMention(null);
      return true;
    },
    [
      handoffCard,
      inboxCard,
      invalidateEnhancement,
      noteCard,
      onBtwCommand,
      onDraftChange,
      syncHasValue,
    ],
  );

  const pickSkill = useCallback(
    (skill: Skill) => {
      const el = ref.current;
      const token = slashRef.current;
      if (!el || !token) {
        setSlash(null);
        setCreatingSkill(false);
        return;
      }
      invalidateEnhancement();
      if (skill.kind === "builtin" && skill.name === MCP_COMMAND.name) {
        const next = `${el.value.slice(0, token.start)}${el.value.slice(token.end).replace(/^\s/, "")}`;
        el.value = next;
        resizeComposer(el);
        mcpInsertAt.current = token.start;
        el.setSelectionRange(token.start, token.start);
        setDraft(next);
        onDraftChange?.(next);
        syncHasValue(next, attachmentsRef.current);
        setSlash(null);
        openMcpPicker();
        return;
      }
      const sessionFolderCommand =
        skill.kind === "builtin" &&
        skill.name === SESSION_FOLDER_COMMAND.name &&
        !!onPlaceInFolder;
      if (sessionFolderCommand) {
        const next = replaceSlashToken(
          el.value,
          token,
          SESSION_FOLDER_COMMAND.invocation,
        );
        el.value = next;
        resizeComposer(el);
        let cursor = token.start + SESSION_FOLDER_COMMAND.invocation.length + 1;
        if (next[cursor] === " ") cursor += 1;
        el.setSelectionRange(cursor, cursor);
        setDraft(next);
        syncHasValue(next, attachmentsRef.current);
        setSlash(null);
        setCreatingSkill(false);
        openSessionFolderPicker();
        return;
      }
      const next = replaceSlashToken(el.value, token, skill.invocation);
      el.value = next;
      resizeComposer(el);
      let cursor = token.start + skill.invocation.length + 1;
      if (next[cursor] === " ") cursor += 1;
      el.setSelectionRange(cursor, cursor);
      setDraft(next);
      syncHasValue(next, attachmentsRef.current);
      setSlash(null);
      setCreatingSkill(false);
      if (skill.kind === "builtin" && skill.name === CONTEXT_COMMAND.name) {
        const next = `${el.value.slice(0, token.start)}${el.value.slice(token.end).replace(/^\s/, "")}`;
        el.value = next;
        resizeComposer(el);
        el.setSelectionRange(token.start, token.start);
        setDraft(next);
        onDraftChange?.(next);
        syncHasValue(next, attachmentsRef.current);
        setSlash(null);
        setCreatingSkill(false);
        setHistorySearchOpen(false);
        setContextInspectorOpen(true);
        return;
      }
      if (skill.kind === "builtin" && skill.name === EXPORT_COMMAND.name && onExportSession) {
        const next = `${el.value.slice(0, token.start)}${el.value.slice(token.end).replace(/^\s/, "")}`;
        el.value = next;
        resizeComposer(el);
        el.setSelectionRange(token.start, token.start);
        setDraft(next);
        onDraftChange?.(next);
        syncHasValue(next, attachmentsRef.current);
        setSlash(null);
        setCreatingSkill(false);
        onExportSession();
        el.focus();
        return;
      }
      if (skill.kind === "builtin" && skill.name === STATUSLINE_COMMAND.name) {
        const next = replaceSlashToken(
          el.value,
          token,
          STATUSLINE_COMMAND.invocation,
        );
        el.value = next;
        resizeComposer(el);
        let cursor = token.start + STATUSLINE_COMMAND.invocation.length + 1;
        if (next[cursor] === " ") cursor += 1;
        el.setSelectionRange(cursor, cursor);
        setDraft(next);
        syncHasValue(next, attachmentsRef.current);
        setSlash(null);
        setCreatingSkill(false);
        el.focus();
        return;
      }
      if (skill.kind === "builtin" && skill.name === BTW_COMMAND.name) {
        enterBtwFromPrefix(el);
      }
      el.focus();
    },
    [
      enterBtwFromPrefix,
      invalidateEnhancement,
      onDraftChange,
      onExportSession,
      onPlaceInFolder,
      openMcpPicker,
      openSessionFolderPicker,
      syncHasValue,
    ],
  );

  const pickMention = useCallback(
    (file: ProjectFile) => {
      const el = ref.current;
      const token = mentionRef.current;
      if (!el || !token) {
        setMention(null);
        return;
      }
      let label = isNoteMentionPath(file.path)
        ? file.relative
        : mentionLabel(file, mentionIndexRef.current);
      if (file.path.startsWith("canvas:")) {
        label = file.path;
        if (label.includes("#") && !/["#\n]/.test(file.name) &&
          screens.filter(s => s.name.toLowerCase() === file.name.toLowerCase()).length === 1) {
          label = 'canvas:"' + file.name + '"';
        }
      }
      const next = replaceMentionToken(el.value, token, label);
      el.value = next;
      resizeComposer(el);
      let cursor = token.start + label.length + 1;
      if (next[cursor] === " ") cursor += 1;
      el.setSelectionRange(cursor, cursor);
      invalidateEnhancement();
      setDraft(next);
      syncHasValue(next, attachmentsRef.current);
      setMention(null);
      el.focus();
    },
    [invalidateEnhancement, screens, syncHasValue],
  );

  useEffect(() => {
    if (!focused || disabled) return;

    const composer = ref.current?.closest("[data-composer]");
    const activeComposer = document.activeElement?.closest("[data-composer]");
    const activeComposerHidden = activeComposer?.closest(
      '[aria-hidden="true"], [inert]',
    );
    if (activeComposer && activeComposer !== composer && !activeComposerHidden)
      return;

    if (
      composer?.querySelector(
        "[data-skill-picker], [data-session-folder-picker], [data-mention-picker], [data-mcp-picker], [data-prompt-history-picker], [data-context-inspector], [data-question-form]",
      )
    )
      return;
    if (
      document.querySelector(
        "[data-model-picker], [data-access-picker], [data-model-settings], [data-file-picker], [data-branch-picker]",
      )
    )
      return;
    if (ref.current && document.activeElement !== ref.current)
      ref.current.focus({ preventScroll: true });
  }, [disabled, focused, question, busy, focusToken]);

  const fileDrag = useFileDrop({
    anchor: boxRef,
    enabled: enabled && !disabled,
    state: fileDropStateRef,
    read: readDroppedAttachments,
    onError: setPasteError,
  });
  const restoreDraft = useCallback(
    (
      text: string,
      nextAttachments: Attachment[],
      borrowedIds: ReadonlySet<string> = borrowedAttachmentIdsRef.current,
      focus = true,
    ) => {
      invalidateEnhancement();
      setDraft(text);
      onDraftChange?.(text);
      if (ref.current) {
        ref.current.value = text;
        resizeComposer(ref.current);
      }

      const nextIds = new Set(nextAttachments.map((file) => file.id));
      for (const file of attachmentsRef.current) {
        if (
          nextIds.has(file.id) ||
          borrowedAttachmentIdsRef.current.delete(file.id)
        ) {
          continue;
        }
        revokeAttachment(file);
      }
      borrowedAttachmentIdsRef.current = new Set(
        nextAttachments
          .filter((file) => borrowedIds.has(file.id))
          .map((file) => file.id),
      );
      attachmentsRef.current = nextAttachments;
      setAttachments(nextAttachments);
      syncHasValue(text, nextAttachments);
      if (focus) ref.current?.focus();
    },
    [invalidateEnhancement, onDraftChange, syncHasValue],
  );

  const applyEnhancedDraft = useCallback(
    (next: string) => {
      const el = ref.current;
      if (!el) return;
      el.value = next;
      resizeComposer(el);
      draftRevisionRef.current += 1;
      setDraft(next);
      onDraftChange?.(next);
      syncHasValue(next, attachmentsRef.current);
      setSlash(null);
      setMention(null);
      el.setSelectionRange(next.length, next.length);
      el.focus();
    },
    [onDraftChange, syncHasValue],
  );

  const splitEnhanceDraft = useCallback(
    (value: string) => {
      const mode = leadingModeCommand(value, skillNames);
      if (!mode) return { command: "", body: value };
      return {
        command: value.slice(0, mode.end),
        body: value.slice(mode.end).replace(/^\s+/, ""),
      };
    },
    [skillNames],
  );

  const enhancePrompt = () => {
    const el = ref.current;
    if (!el || promptEnhance.status === "enhancing") return;
    const original = el.value;
    const { command, body } = splitEnhanceDraft(original);
    if (body.trim().length === 0) return;
    const revision = draftRevisionRef.current;
    void promptEnhance.enhance(body).then((outcome) => {
      if (outcome.kind !== "enhanced") return;
      if (draftRevisionRef.current !== revision) return;
      if (!ref.current) return;
      const next = command ? `${command} ${outcome.text}` : outcome.text;
      setEnhancedOriginal((current) => ({
        original: current?.enhanced === original ? current.original : original,
        enhanced: next,
        local: outcome.local,
      }));
      applyEnhancedDraft(next);
    });
  };

  const restoreEnhancedOriginal = () => {
    if (!enhancedOriginal) return;
    const original = enhancedOriginal.original;
    promptEnhance.cancel();
    promptEnhance.clearError();
    setEnhancedOriginal(null);
    applyEnhancedDraft(original);
  };

  const exitEditMode = useCallback(() => {
    invalidateEnhancement();
    pasteGenerationRef.current += 1;
    if (ref.current) {
      ref.current.value = "";
      ref.current.style.height = "auto";
    }
    setDraft("");
    onDraftChange?.("");
    const previous = attachmentsRef.current;
    for (const file of previous) {
      if (!borrowedAttachmentIdsRef.current.delete(file.id)) {
        revokeAttachment(file);
      }
    }
    attachmentsRef.current = [];
    setAttachments([]);
    setResendEdited(false);
    onEditingLastTurnChange?.(false);
    setSlash(null);
    setMention(null);
    setMcpPickerOpen(false);
    setSelectedMcp([]);
    syncHasValue("", []);
    ref.current?.focus();
  }, [invalidateEnhancement, onDraftChange, onEditingLastTurnChange, syncHasValue]);

  const recallLastTurn = useCallback(() => {
    if (!editLastTurnSupported || !lastTurnRecall) return;
    if (resendEdited) {
      exitEditMode();
      return;
    }
    restoreDraft(
      lastTurnRecall.text,
      lastTurnRecall.attachments,
      new Set(lastTurnRecall.attachments.map((file) => file.id)),
    );
    setResendEdited(true);
    onEditingLastTurnChange?.(true);
  }, [
    editLastTurnSupported,
    exitEditMode,
    lastTurnRecall,
    onEditingLastTurnChange,
    resendEdited,
    restoreDraft,
  ]);

  useEffect(() => {
    invalidateEnhancement();
    setResendEdited(false);
    onEditingLastTurnChange?.(false);
  }, [sessionId, invalidateEnhancement, onEditingLastTurnChange]);

  useEffect(() => {
    if (editLastTurnSupported) return;
    setResendEdited(false);
    onEditingLastTurnChange?.(false);
  }, [editLastTurnSupported, onEditingLastTurnChange]);

  useEffect(() => {
    if (!editLastTurnSupported || !onRecallLastTurnReady) return;
    onRecallLastTurnReady(recallLastTurn);
  }, [editLastTurnSupported, onRecallLastTurnReady, recallLastTurn]);

  function submit(value: string, localTheme = false) {
    if (disabled || worktreeRemoved || submitLockRef.current) return;
    invalidateEnhancement();
    submitLockRef.current = true;
    void completeSubmit(value, localTheme).finally(() => {
      submitLockRef.current = false;
    });
  }
  const completeSubmit = async (submittedValue: string, localTheme: boolean) => {
    let pending = pasteFlightRef.current;
    const generation = pasteGenerationRef.current;
    while (pending) {
      await pending;
      if (pasteGenerationRef.current !== generation) return;
      pending = pasteFlightRef.current;
    }
    const value = ref.current?.value ?? submittedValue;
    if (disabled || worktreeRemoved) return;
    const theme = !remote ? themePrompt(value) : null;
    if (theme !== null) {
      const files = attachmentsRef.current;
      setSlash(null);
      setCreatingSkill(false);
      setPasteError(null);
      if (!theme && !files.length) {
        restoreDraft("/theme ", []);
        return;
      }
      const revision = draftRevisionRef.current;
      void inlineTheme
        .start(
          theme,
          files,
          {
            harness,
            model,
            cwd: executionCwd,
            providerAccountId: pickerAccountId,
          },
          localTheme,
        )
        .then((saved) => {
          if (
            !saved ||
            revision !== draftRevisionRef.current ||
            ref.current?.value !== value ||
            attachmentsRef.current !== files ||
            pasteFlightRef.current
          )
            return;
          const focused = document.activeElement === ref.current;
          restoreDraft("", [], borrowedAttachmentIdsRef.current, focused);
        });
      return;
    }
    if (localTheme) return;
    if (isMcpCommand(value)) {
      mcpInsertAt.current = 0;
      if (ref.current) {
        ref.current.value = "";
        ref.current.style.height = "auto";
      }
      setDraft("");
      onDraftChange?.("");
      setSlash(null);
      syncHasValue("", attachments);
      openMcpPicker();
      return;
    }
    const draftCommand = canSaveDraft
      ? consumeDraftCommand(value)
      : { text: value, matched: false };
    if ((draftSelected || draftCommand.matched) && onSaveDraft) {
      const files = attachmentsRef.current;
      const text = draftCommand.text;
      if (!text.trim() && files.length === 0) return;
      const accepted = onSaveDraft(
        mcpContextText(taggedMcpServers(text, selectedMcp), text),
        files,
      );
      if (accepted === false || !ref.current) return;
      pasteGenerationRef.current += 1;
      ref.current.value = "";
      ref.current.style.height = "auto";
      setDraft("");
      onDraftChange?.("");
      setAttachments([]);
      setDraftSelected(false);
      setSelectedMcp([]);
        setSlash(null);
      setMention(null);
      setCreatingSkill(false);
      setCreateError(null);
      syncHasValue("", []);
      return;
    }
    const folderCommand = consumeSessionFolderCommand(value);
    const btwCommand = consumeBtwCommand(value);
    if (
      btwCommand.matched &&
      onBtwCommand &&
      attachmentsRef.current.length === 0 &&
      !inboxCard &&
      !noteCard &&
      !handoffCard
    ) {
      const accepted = onBtwCommand(btwCommand.text);
      if (accepted === false) return;
      pasteGenerationRef.current += 1;
      if (ref.current) {
        ref.current.value = "";
        ref.current.style.height = "auto";
      }
      setDraft("");
      onDraftChange?.("");
        setSlash(null);
      setMention(null);
      setCreatingSkill(false);
      setCreateError(null);
      syncHasValue("", []);
      return;
    }
    if (folderCommand.matched && onPlaceInFolder && !sessionFolderSelected) {
      openSessionFolderPicker();
      return;
    }

    const clearComposerCommand = () => {
      pasteGenerationRef.current += 1;
      draftRevisionRef.current += 1;
      if (ref.current) {
        ref.current.value = "";
        ref.current.style.height = "auto";
      }
      setDraft("");
      onDraftChange?.("");
      setSlash(null);
      setMention(null);
      setCreatingSkill(false);
      setCreateError(null);
      syncHasValue("", attachmentsRef.current);
    };

    if (isContextCommand(value)) {
      clearComposerCommand();
      setHistorySearchOpen(false);
      setContextInspectorOpen(true);
      return;
    }

    if (isExportCommand(value) && onExportSession) {
      clearComposerCommand();
      onExportSession();
      return;
    }

    const statuslineCmd = parseStatuslineCommand(value);
    if (statuslineCmd.matched && !hideTopBar) {
      clearComposerCommand();
      if (statuslineCmd.action === "clear") saveCustomStatusline("");
      else if (statuslineCmd.action === "reset")
        saveCustomStatusline(CUSTOM_STATUSLINE_DEFAULT_PRESET);
      else if (statuslineCmd.action === "set")
        saveCustomStatusline(statuslineCmd.template);
      else onOpenStatuslineSettings?.();
      return;
    }

    if (isCompactCommand(value)) {
      if (!onCompactContext?.() || !ref.current) return;
      clearComposerCommand();
      return;
    }

    const command = consumePlanCommand(
      folderCommand.matched && sessionFolderSelected
        ? folderCommand.text
        : value,
    );
    const orchestratorCommand =
      !remote && !hideTopBar && !command.planning
        ? consumeOrchestratorCommand(command.text)
        : { text: command.text, matched: false };
    const text = isNativeCommandPrompt(orchestratorCommand.text, harness)
      ? orchestratorCommand.text
      : composeInboxMessage(inboxCard, orchestratorCommand.text);
    const submittedText =
      operatorSelected && !consumeOperatorCommand(text).matched
        ? `/operator ${text}`
        : text;
    let files = attachmentsRef.current;
    if (!attachmentsSupported && files.length > 0) {
      for (const file of files) {
        if (!borrowedAttachmentIdsRef.current.delete(file.id)) {
          revokeAttachment(file);
        }
      }
      files = [];
      attachmentsRef.current = [];
      setAttachments([]);
      setPasteError(`${HARNESS_TITLE[harness]} does not support attachments`);
      syncHasValue(ref.current?.value ?? "", []);
    }
    if (!text && files.length === 0 && !noteCard && !handoffCard) return;
    const resendDraftRevision = draftRevisionRef.current;
    const resendBorrowedAttachmentIds = new Set(
      borrowedAttachmentIdsRef.current,
    );
    const resendSelectedMcp = selectedMcp;
    onDraftChange?.("");
    setDraft("");
    if (ref.current) {
      ref.current.value = "";
      ref.current.style.height = "auto";
    }
    syncHasValue("", files);
    let accepted: boolean | void;
    try {
      const result = onSubmit(
        mcpContextText(
          taggedMcpServers(submittedText, selectedMcp),
          submittedText,
        ),
        files,
        {
          ...(busy ? { followUpBehavior: "queue" as const } : {}),
          intent:
            planSelected || command.planning
              ? "plan"
              : orchestrationSelected || orchestratorCommand.matched
                ? "orchestrate"
                : "default",
          ...(resendEdited
            ? {
                resendEdited: true,
                onResendRejected: ({ providerRewound }) => {
                  if (draftRevisionRef.current !== resendDraftRevision) return;
                  restoreDraft(text, files, resendBorrowedAttachmentIds);
                  setSelectedMcp(resendSelectedMcp);
                  setResendEdited(!providerRewound);
                  onEditingLastTurnChange?.(!providerRewound);
                },
              }
            : {}),
        },
      );
      accepted = await Promise.resolve(result);
    } catch (error) {
      if (draftRevisionRef.current === resendDraftRevision) {
        restoreDraft(text, files, resendBorrowedAttachmentIds);
        setSelectedMcp(resendSelectedMcp);
      }
      setPasteError(error instanceof Error ? error.message : String(error));
      return;
    }
    if (accepted === false) {
      if (draftRevisionRef.current === resendDraftRevision) {
        restoreDraft(text, files, resendBorrowedAttachmentIds);
        setSelectedMcp(resendSelectedMcp);
      }
      return;
    }
    signatureFeedback("messageSent");
    if (text.trim()) {
      recordPromptHistory(text, { cwd, harness, sessionId });
      setHistoryRevision((rev) => rev + 1);
    }
    if (draftRevisionRef.current !== resendDraftRevision) {
      const submittedIds = new Set(files.map((file) => file.id));
      for (const id of submittedIds)
        borrowedAttachmentIdsRef.current.delete(id);
      const remainingAttachments = attachmentsRef.current.filter(
        (file) => !submittedIds.has(file.id),
      );
      attachmentsRef.current = remainingAttachments;
      setAttachments(remainingAttachments);
      setSelectedMcp((current) =>
        current === resendSelectedMcp ? [] : current,
      );
      syncHasValue(ref.current?.value ?? "", remainingAttachments);
      return;
    }
    pasteGenerationRef.current += 1;
    if (ref.current) {
      ref.current.value = "";
      ref.current.style.height = "auto";
    }
    setDraft("");
    onDraftChange?.("");
    borrowedAttachmentIdsRef.current.clear();
    attachmentsRef.current = [];
    setAttachments([]);
    setSelectedMcp([]);
    setResendEdited(false);
    onEditingLastTurnChange?.(false);
    setPlanSelected(false);
    setOperatorSelected(false);
    setOrchestrationSelected(false);
    setSessionFolderSelected(false);
    setSessionFolderOpen(false);
    setSlash(null);
    setMention(null);
    setCreatingSkill(false);
    setCreateError(null);
    setPasteError(null);
    syncHasValue("", []);
  };
  const restoreQueuedItem = useCallback(
    (messageId?: string) => {
      const target = messageId
        ? queuedMessages.find((msg) => msg.id === messageId)
        : lastRestorableQueuedMessage(queuedMessages);
      if (!target) return false;
      const currentText = ref.current?.value ?? draft;
      const mergedText = mergeRestoredQueuedText(target.text, currentText);
      const nextAttachments =
        target.attachments.length > 0 && attachmentsSupported
          ? mergeAttachments(attachmentsRef.current, target.attachments)
          : attachmentsRef.current;
      pasteGenerationRef.current += 1;
      draftRevisionRef.current += 1;
      restoreDraft(mergedText, nextAttachments);
      if (target.intent === "plan") setPlanSelected(true);
      else if (target.intent === "orchestrate") setOrchestrationSelected(true);
      if (ref.current) {
        const end = mergedText.length;
        ref.current.setSelectionRange(end, end);
      }
      setSlash(null);
      setMention(null);
      onDeleteQueuedMessage?.(target.id);
      return true;
    },
    [
      attachmentsSupported,
      draft,
      onDeleteQueuedMessage,
      queuedMessages,
      restoreDraft,
    ],
  );

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (disabled) return;
    if (isImeComposition(e.nativeEvent)) return;
    if (creatingSkill) return;
    const defaultRestoreQueued =
      e.key === "ArrowUp" &&
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.shiftKey;
    if (
      keybindingPressed(
        "Composer: Restore Queued Draft",
        e.nativeEvent,
        defaultRestoreQueued,
      ) &&
      restoreQueuedItem()
    ) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const defaultSearchHistory =
      !remote &&
      !e.altKey &&
      !e.metaKey &&
      !e.shiftKey &&
      e.ctrlKey &&
      e.key.toLowerCase() === "r";
    if (
      !remote &&
      keybindingPressed(
        "Composer: Search Prompt History",
        e.nativeEvent,
        defaultSearchHistory,
      )
    ) {
      e.preventDefault();
      e.stopPropagation();
      setSlash(null);
      setMention(null);
      setMcpPickerOpen(false);
      setSessionFolderOpen(false);
      setContextInspectorOpen(false);
      setHistoryQuery("");
      setHistoryActive(0);
      setHistorySearchOpen((open) => !open);
      return;
    }
    if (e.key === "Tab" || e.key === "ArrowRight" || e.key === "Escape") {
      const { visible, entry } = readLivePrediction();
      if (visible && e.key === "Escape") {
        if (
          shouldDismissComposerPrediction({
            event: e.nativeEvent,
            editorFocused: e.target === ref.current,
            value: ref.current?.value ?? draft,
            attachmentCount: attachments.length,
            prediction: visible,
            entry,
          })
        ) {
          e.preventDefault();
          e.stopPropagation();
          dismissPrediction(visible.suggestion);
          return;
        }
      } else if (
        visible &&
        shouldAcceptComposerPrediction({
          event: e.nativeEvent,
          editorFocused: e.target === ref.current,
          value: ref.current?.value ?? draft,
          attachmentCount: attachments.length,
          prediction: visible,
          entry,
        }) &&
        settlePrediction(visible.suggestion)
      ) {
        e.preventDefault();
        restoreDraft(visible.suggestion, []);
        const field = ref.current;
        if (field) {
          field.setSelectionRange(visible.suggestion.length, visible.suggestion.length);
        }
        onPredictionAccepted?.();
        return;
      }
    }
    const defaultCycleAccess =
      e.key === "Tab" &&
      e.shiftKey &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey;
    if (
      !compact &&
      !unenforcedAccessNotice(harness) &&
      !mentionOpen &&
      !slash &&
      keybindingPressed(
        "Composer: Cycle Access Mode",
        e.nativeEvent,
        defaultCycleAccess,
      )
    ) {
      e.preventDefault();
      onRuntimeModeChange(nextRuntimeMode(runtimeMode));
      return;
    }
    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      consumeBtwCommand(e.currentTarget.value).matched
    ) {
      e.preventDefault();
      submit(e.currentTarget.value);
      return;
    }

    if (
      e.key === " " &&
      runsSessionFolderCommandOnSpace({
        text: e.currentTarget.value,
        selectionStart: e.currentTarget.selectionStart,
        selectionEnd: e.currentTarget.selectionEnd,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
      })
    ) {
      e.preventDefault();
      openSessionFolderPicker();
      return;
    }

    if (mentionOpen) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (rankedFiles.length === 0) return;
        setMentionActive((index) => (index + 1) % rankedFiles.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (rankedFiles.length === 0) return;
        setMentionActive(
          (index) => (index - 1 + rankedFiles.length) % rankedFiles.length,
        );
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMention(null);
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        const file = rankedFiles[mentionActive];
        if (file) pickMention(file);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        const file = rankedFiles[mentionActive];
        if (file) {
          e.preventDefault();
          pickMention(file);
          return;
        }
        setMention(null);
      }
    }

    if (
      e.key === "Enter" &&
      !e.shiftKey &&
      (isCompactCommand(e.currentTarget.value) ||
        isContextCommand(e.currentTarget.value) ||
        (isExportCommand(e.currentTarget.value) && !!onExportSession) ||
        (parseStatuslineCommand(e.currentTarget.value).matched && !hideTopBar) ||
        isMcpCommand(e.currentTarget.value) ||
        isSessionFolderCommand(e.currentTarget.value))
    ) {
      e.preventDefault();
      submit(e.currentTarget.value);
      return;
    }

    if (slash) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (rankedSkills.length === 0) return;
        setSkillActive((index) => (index + 1) % rankedSkills.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (rankedSkills.length === 0) return;
        setSkillActive(
          (index) => (index - 1 + rankedSkills.length) % rankedSkills.length,
        );
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlash(null);
        return;
      }
      if (e.key === "Tab") {
        e.preventDefault();
        const skill = rankedSkills[skillActive];
        if (skill) pickSkill(skill);
        return;
      }
      if (e.key === "Enter" && !e.shiftKey) {
        if (!remote && attachmentsRef.current.length && themePrompt(e.currentTarget.value) !== null) {
          e.preventDefault();
          submit(e.currentTarget.value);
          return;
        }
        const skill = rankedSkills[skillActive];
        if (skill) {
          e.preventDefault();
          pickSkill(skill);
          return;
        }
        if (!slash.query) {
          e.preventDefault();
          return;
        }
        setSlash(null);
      }
    }

    if (
      e.key === "ArrowUp" &&
      editLastTurnSupported &&
      navigationEmpty &&
      e.currentTarget.selectionStart === 0 &&
      e.currentTarget.selectionEnd === 0
    ) {
      e.preventDefault();
      recallLastTurn();
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (
        onResume &&
        resumeOffered &&
        !e.currentTarget.value.trim() &&
        attachmentsRef.current.length === 0
      ) {
        onResume();
        return;
      }
      submit(e.currentTarget.value);
    }
  };

  const onComposerKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (
      !draftWorkspace ||
      !onWorkspaceModeChange ||
      !enabled ||
      busy ||
      isImeComposition(e.nativeEvent) ||
      !isWorkspaceModeShortcut(e)
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const next =
      (workspaceMode ?? "current") === "current" ? "worktree" : "current";
    if (next === "worktree" && !resolvedWorktreeBase) return;
    onWorkspaceModeChange(
      next,
      next === "worktree" ? resolvedWorktreeBase : undefined,
    );
    ref.current?.focus();
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    setPasteError(null);
    const messageFiles = messageFilesFromClipboard(e.clipboardData);
    if (messageFiles) {
      e.preventDefault();
      const generation = pasteGenerationRef.current;
      const captured = captureDraft(e.currentTarget);
      const text = e.clipboardData.getData("text/plain");
      if (captured) insertRestoredText(captured, text);
      if (!attachmentsSupported) return;
      rememberAttachmentRead(
        attachmentsFromFiles(messageFiles).then((pasted) => {
          if (pasteGenerationRef.current !== generation) {
            pasted.forEach(revokeAttachment);
            return;
          }
          addAttachments(pasted);
        }),
      );
      return;
    }
    const files = filesFromClipboard(e.clipboardData);
    if (files.length === 0) {
      // EXTERNAL(WebView): Desktop webviews omit copied files and screenshots from DOM `paste`
      // `clipboardData`, requiring a fallback read of the native OS clipboard.
      if (!attachmentsSupported) return;
      const text = e.clipboardData.getData("text/plain");
      if (text && !isFileReferenceText(text)) return;
      e.preventDefault();
      const generation = pasteGenerationRef.current;
      const captured = isFileReferenceText(text)
        ? captureDraft(e.currentTarget)
        : null;
      rememberAttachmentRead(
        nativeClipboardAttachments(text)
          .then(({ files: pasted, warning }) => {
            if (pasteGenerationRef.current !== generation) {
              pasted.forEach(revokeAttachment);
              return;
            }
            if (pasted.length) {
              // EXTERNAL(WebKit): WebKit can still insert a pasted file URI into the textarea
              // after `preventDefault()` is called on `paste`, so the inserted text must be
              // stripped afterward.
              if (captured) dropPastedText(captured, text);
              addAttachments(pasted);
            } else if (captured) insertRestoredText(captured, text);
            if (warning) setPasteError(warning);
          })
          .catch((reason: unknown) => {
            if (pasteGenerationRef.current !== generation) return;
            setPasteError(
              reason instanceof Error ? reason.message : String(reason),
            );
          }),
      );
      return;
    }
    e.preventDefault();
    if (!attachmentsSupported) return;
    const generation = pasteGenerationRef.current;
    rememberAttachmentRead(
      attachmentsFromFiles(files).then((pasted) => {
        if (pasteGenerationRef.current !== generation) {
          pasted.forEach(revokeAttachment);
          return;
        }
        addAttachments(pasted);
      }),
    );
  };

  const attachFromPicker = () => {
    if (!attachmentsSupported) return;
    const generation = pasteGenerationRef.current;
    setPasteError(null);
    void pickAttachments().then((files) => {
      if (pasteGenerationRef.current !== generation) {
        files.forEach(revokeAttachment);
        return;
      }
      addAttachments(files);
      ref.current?.focus();
    }).catch((error: unknown) => {
      setPasteError(error instanceof Error ? error.message : String(error));
    });
  };

  const fieldPadding = "pt-3.5 pb-2.5";
  const enhanceSplit = splitEnhanceDraft(draft);
  const enhanceCards = !!inboxCard || !!noteCard || !!handoffCard;
  const enhanceBusy = promptEnhance.status === "enhancing";
  const enhanceShown =
    promptEnhanceEnabled &&
    !remoteSession &&
    !disabled &&
    promptEnhance.canEnhance;
  const enhanceTooLong =
    enhanceSplit.body.trim().length > PROMPT_ENHANCE_MAX_INPUT_CHARS;
  const enhanceDisabled =
    enhanceBusy ||
    enhanceTooLong ||
    enhanceCards ||
    worktreeRemoved ||
    enhanceSplit.body.trim().length === 0;
  const enhanceTitle = enhanceBusy
    ? "Enhancing prompt…"
    : enhanceCards
      ? "Enhance prompt is unavailable while a card is attached"
      : enhanceTooLong
        ? "Prompt is too long to enhance"
        : enhanceSplit.body.trim().length === 0
          ? "Type a prompt to enhance"
          : "Rewrite the draft into a clear, to-the-point prompt";
  const restoreOriginalVisible =
    enhancedOriginal !== null && draft === enhancedOriginal.enhanced;
  const quickTools = (side: "Left" | "Right") => (
    <>
      {!compact && design.attach === side ? (
        <ToolButton
          label="Attach files"
          title={
            attachmentsSupported
              ? "Attach files"
              : remote && !remoteFeatures?.attachments
                ? "Update this machine’s host to attach files"
                : `${HARNESS_TITLE[harness]} does not support attachments`
          }
          disabled={!attachmentsSupported}
          onClick={attachFromPicker}
        >
          <Plus className="size-4" strokeWidth={1.75} />
        </ToolButton>
      ) : null}

      {enhanceShown && design.enhance === side ? (
        <ToolButton
          label="Enhance prompt"
          title={enhanceTitle}
          busy={enhanceBusy}
          disabled={enhanceDisabled}
          onClick={enhancePrompt}
        >
          {enhanceBusy ? (
            <span
              aria-hidden
              className="size-3.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent"
            />
          ) : (
            <Sparkles className="size-3.5" strokeWidth={1.6} />
          )}
        </ToolButton>
      ) : null}
      {!compact &&
      (design.mic === side ||
        (design.mic === "Hidden" &&
          side === "Right" &&
          dictation.status !== "idle")) ? (
        <ToolButton
          label={dictationLabel}
          title={dictationTitle}
          active={dictation.status !== "idle"}
          disabled={
            disabled ||
            !dictation.capability.supported ||
            dictation.status === "finishing"
          }
          onClick={
            dictation.capability.supported ? dictation.toggle : undefined
          }
        >
          <Mic
            className={`size-3.5 ${
              dictation.status === "listening" ? "text-state-danger" : ""
            }`}
            strokeWidth={1.6}
          />
        </ToolButton>
      ) : null}
    </>
  );
  const chips =
    attachments.length > 0 ? (
      <div className="cd-chips flex flex-wrap gap-2 px-4 pt-3.5">
        {attachments.map((file) => (
          <AttachmentChip
            key={file.id}
            attachment={file}
            onRemove={() => removeAttachment(file.id)}
          />
        ))}
      </div>
    ) : null;
  const workspaceBar = hideTopBar ? null : (
    <div
      data-composer-workspace
      className="flex min-w-0 items-center gap-3 overflow-hidden px-4 pt-2 text-ui-xs text-content-muted"
    >
      {!remote && !hideProjectPicker ? (
        <CwdPicker
          cwd={sessionId && isOwnChatWorkspace(cwd, sessionId) ? "~" : cwd}
          recents={recents}
          projectLogoPath={projectLogoPath}
          enabled={enabled}
          onCwdChange={onCwdChange}
          onNewTerminal={worktreeRemoved ? undefined : onNewTerminal}
          onClose={() => ref.current?.focus()}
        />
      ) : null}
      {hideBranchPicker ? null : draftWorkspace &&
        onWorkspaceModeChange &&
        onWorktreeBaseChange ? (
        <>
          <WorkspacePicker
            cwd={executionCwd}
            mode={workspaceMode ?? "current"}
            base={resolvedWorktreeBase}
            enabled={enabled && !busy}
            onModeChange={onWorkspaceModeChange}
            onBaseChange={onWorktreeBaseChange}
            onSelectWorktree={onWorktreeChange}
            onOpenSettings={onManageWorktrees}
            onClose={() => ref.current?.focus()}
          />
          {(workspaceMode ?? "current") === "current" ? (
            <BranchPicker
              cwd={executionCwd}
              branch={branch}
              enabled={enabled && !busy}
              onChange={onBranchChange}
              onClose={() => ref.current?.focus()}
            />
          ) : null}
        </>
      ) : worktreeRemoved && onWorktreeChange ? (
        <WorktreePicker
          cwd={cwd}
          executionCwd={executionCwd}
          enabled={enabled && !busy}
          onSelect={onWorktreeChange}
          worktreeRemoved={worktreeRemoved}
          onBranchChange={onBranchChange}
          onManage={onManageWorktrees}
          onClose={() => ref.current?.focus()}
        />
      ) : (
        <>
          {onWorktreeChange ? (
            <WorkspaceIdentity
              worktree={pathKey(cwd) !== pathKey(executionCwd)}
            />
          ) : null}
          <BranchPicker
            cwd={executionCwd}
            branch={branch}
            enabled={enabled && !busy}
            onChange={onBranchChange}
            onClose={() => ref.current?.focus()}
          />
        </>
      )}
    </div>
  );
  const questionPill =
    Boolean(question && onQuestionReply) &&
    !questionExpanded &&
    !hasValue &&
    attachments.length === 0;
  const signatureDesign = useSignatureDesign();
  const showVisual = !compact && !questionPill && !signatureDesign;
  const showWinterFrost = showVisual && design.winter;
  const accentLoopActive = showVisual && !design.winter && enabled;
  useEffect(
    () => (accentLoopActive ? subscribeAmbientMotion(() => {}) : undefined),
    [accentLoopActive],
  );
  return (
    <div
      data-composer
      data-tour="composer"
      style={designStyle(design)}
      data-cd-surface={design.surface}
      data-cd-outline={design.outline}
      data-cd-shadow={design.shadow}
      data-cd-action={design.action}
      data-cd-accent={design.accent || undefined}
      data-compact-access={!design.accessLabel || undefined}
      className={`relative shrink-0 ${shell || compact ? "" : "p-1.5 pt-0"}`}
      onMouseDown={disabled ? undefined : onFocus}
      onKeyDownCapture={disabled ? undefined : onComposerKeyDown}
    >
      {question && onQuestionReply ? (
        <QuestionForm
          prompt={question}
          onReply={onQuestionReply}
          onInteraction={onQuestionInteraction}
          keyboardShortcuts={questionShortcuts}
        />
      ) : null}
      {children}
      {usageLimit ? (
        <UsageLimitNotice
          limit={usageLimit}
          onResume={onUsageLimitResume}
          onResumeAtReset={onUsageLimitResumeAtReset}
          onDismiss={onUsageLimitDismiss}
          balanceUrl={creditBalanceUrl(harness)}
          modelPicker={
            onUsageLimitAccountChange ? (
              <UsageLimitAccountPicker
                harness={harness}
                accountId={providerAccountId}
                onSelect={onUsageLimitAccountChange}
                variant="composer"
              />
            ) : undefined
          }
        />
      ) : rateLimitWarning &&
        showRateLimitWarnings &&
        warningKey !== dismissedWarningKey ? (
        <RateLimitWarningNotice
          warning={rateLimitWarning}
          onDismiss={() => setDismissedWarningKey(warningKey)}
        />
      ) : null}
      {contextWarningKey && contextWarningKey !== dismissedContextWarningKey ? (
        <ContextWarningNotice
          usage={context}
          compactSupported={compactSupported && !worktreeRemoved}
          compactDisabled={busy}
          onDismiss={() => setDismissedContextWarningKey(contextWarningKey)}
          onCompact={() => onCompactContext?.()}
        />
      ) : null}
      {failedTurn && onResume ? (
        <div
          data-failed-turn-banner
          className="mb-1 flex items-center justify-between gap-2 rounded-md border border-state-danger/30 bg-state-danger/10 px-2.5 py-1.5 text-ui-xs text-content/80"
        >
          <span>The last turn failed.</span>
          <button
            type="button"
            aria-label="Continue task"
            onClick={onResume}
            className="shrink-0 rounded-sm px-1.5 py-0.5 font-medium text-content hover:bg-content/10"
          >
            Continue task
          </button>
        </div>
      ) : null}
      {inlineTheme.state && (
        <InlineTheme
          key={"id" in inlineTheme.state ? inlineTheme.state.id : "generation"}
          state={inlineTheme.state}
          dismiss={inlineTheme.dismiss}
          activeCommand={themeInput !== null}
          refinable={themeInput !== null || !draft.trim()}
          retry={(local) => submit(ref.current?.value ?? "", local)}
          refine={() => {
            if (themeInput === null)
              restoreDraft("/theme ", attachmentsRef.current);
            requestAnimationFrame(() => ref.current?.focus());
          }}
        />
      )}
      <MessageQueue
        messages={queuedMessages}
        status={queueStatus}
        busy={busy}
        usageLimited={!!usageLimit}
        waitingForApproval={queueWaitingForApproval}
        sendingId={queueSendingId}
        onMove={onMoveQueuedMessage}
        onDelete={onDeleteQueuedMessage}
        onEdit={onEditQueuedMessage}
        onRestore={onDeleteQueuedMessage ? (id) => { restoreQueuedItem(id); } : undefined}
        onEditingChange={onQueuedMessageEditingChange}
        onSteer={onSteerQueuedMessage}
        onResume={onResumeQueue}
      />
      <div className="relative overflow-visible">
        {historySearchOpen ? (
          <div className={`composer-menu absolute bottom-full z-30 mb-1.5 ${compact ? "inset-x-0" : "inset-x-[5px]"}`}>
            <PromptHistoryPicker
              matches={historyMatches}
              query={historyQuery}
              active={historyActive}
              onQueryChange={(next) => {
                setHistoryQuery(next);
                setHistoryActive(0);
              }}
              onActiveChange={setHistoryActive}
              onPick={(entry) => {
                setHistorySearchOpen(false);
                pasteGenerationRef.current += 1;
                draftRevisionRef.current += 1;
                restoreDraft(entry.text, attachmentsRef.current);
                if (ref.current) {
                  const end = entry.text.length;
                  ref.current.setSelectionRange(end, end);
                }
              }}
              onDismiss={() => {
                setHistorySearchOpen(false);
                ref.current?.focus();
              }}
            />
          </div>
        ) : contextInspectorOpen ? (
          <div className={`composer-menu absolute bottom-full z-30 mb-1.5 ${compact ? "inset-x-0" : "inset-x-[5px]"}`}>
            <ContextInspector
              harness={harness}
              model={model}
              context={context}
              blocks={sessionBlocks}
              compactSupported={compactSupported && !worktreeRemoved}
              compactDisabled={busy}
              onCompact={onCompactContext}
              onExport={onExportSession}
              onDismiss={() => {
                setContextInspectorOpen(false);
                ref.current?.focus();
              }}
            />
          </div>
        ) : mcpPickerOpen ? (
          <div className={`composer-menu absolute bottom-full z-30 mb-1.5 ${compact ? "inset-x-0" : "inset-x-[5px]"}`}>
            <McpServerPicker
              connections={mcpConnections}
              harness={harness}
              claudeStatus={mcpStatus}
              loading={mcpLoading}
              error={mcpError}
              onPick={(server) => {
                const el = ref.current;
                if (!el) return;
                const previous = selectedMcp.find(
                  (item) =>
                    item.server.provider === server.provider &&
                    item.server.name === server.name &&
                    item.server.scope === server.scope &&
                    item.server.configPath === server.configPath,
                );
                const tag = previous ?? newMcpTag(server, selectedMcp);
                if (!previous) setSelectedMcp((current) => [...current, tag]);
                if (!previous || !taggedMcpServers(el.value, [tag]).length) {
                  const at = Math.min(
                    mcpInsertAt.current ?? el.selectionStart,
                    el.value.length,
                  );
                  const before = el.value.slice(0, at);
                  const after = el.value.slice(at);
                  const leading = before && !/\s$/.test(before) ? " " : "";
                  const trailing = after && /^\s/.test(after) ? "" : " ";
                  const insertion = `${leading}${tag.token}${trailing}`;
                  const next = before + insertion + after;
                  el.value = next;
                  resizeComposer(el);
                  el.setSelectionRange(
                    at + insertion.length,
                    at + insertion.length,
                  );
                  invalidateEnhancement();
                  setDraft(next);
                  syncHasValue(next, attachmentsRef.current);
                  setMention(null);
                }
                mcpInsertAt.current = null;
                setMcpPickerOpen(false);
                el.focus();
              }}
              onManage={() => {
                mcpInsertAt.current = null;
                setMcpPickerOpen(false);
                window.dispatchEvent(new Event("vibegrid:open-mcp-settings"));
              }}
              onDismiss={(reason) => {
                mcpInsertAt.current = null;
                setMcpPickerOpen(false);
                if (reason === "escape") ref.current?.focus();
              }}
            />
          </div>
        ) : sessionFolderOpen ? (
          <div className={`composer-menu absolute bottom-full z-30 mb-1.5 ${compact ? "inset-x-0" : "inset-x-[5px]"}`}>
            <SessionFolderPicker
              folders={sessionFolders}
              onPick={(target) => {
                setSessionFolderOpen(false);
                setSessionFolderSelected(true);
                onPlaceInFolder?.(target);
                const el = ref.current;
                if (!el) return;
                const cursor = el.selectionStart ?? el.value.length;
                if (/^\s*\/add-to-folder$/i.test(el.value)) {
                  el.value = `${el.value} `;
                  resizeComposer(el);
                  invalidateEnhancement();
                  setDraft(el.value);
                  syncHasValue(el.value, attachmentsRef.current);
                  el.setSelectionRange(el.value.length, el.value.length);
                } else {
                  el.setSelectionRange(cursor, cursor);
                }
                requestAnimationFrame(() => el.focus());
              }}
              onDismiss={() => {
                setSessionFolderOpen(false);
                ref.current?.focus();
              }}
            />
          </div>
        ) : skillPickerOpen ? (
          <div className={`composer-menu absolute bottom-full z-30 mb-1.5 ${compact ? "inset-x-0" : "inset-x-[5px]"}`}>
            <SkillPicker
              skills={rankedSkills}
              query={slash?.query ?? ""}
              active={skillActive}
              creating={creatingSkill}
              cwd={executionCwd}
              error={createError}
              busy={createBusy}
              onActive={setSkillActive}
              onPick={pickSkill}
              onStartCreate={() => {
                setCreatingSkill(true);
                setCreateError(null);
              }}
              onCancelCreate={() => {
                setCreatingSkill(false);
                setCreateError(null);
                const el = ref.current;
                if (el) syncTokensFromTextarea(el);
                el?.focus();
              }}
              onCreate={(name, scope) => {
                setCreateBusy(true);
                setCreateError(null);
                void createBlankSkill({ cwd: executionCwd, name, scope })
                  .then((path) => {
                    const el = ref.current;
                    const token = slashRef.current;
                    if (el && token) {
                      const rest = el.value.slice(token.end).replace(/^\s/, "");
                      const next = `${el.value.slice(0, token.start)}${rest}`;
                      el.value = next;
                      resizeComposer(el);
                      el.setSelectionRange(token.start, token.start);
                      invalidateEnhancement();
                      setDraft(next);
                      syncHasValue(next, attachments);
                    }
                    setCreatingSkill(false);
                    setSlash(null);
                    setCreateError(null);
                    void skillCatalog
                      .refresh({ refresh: true })
                      .catch(() => undefined);
                    onOpenFile?.(path);
                    el?.focus();
                  })
                  .catch((err: unknown) => {
                    setCreateError(
                      err instanceof Error ? err.message : String(err),
                    );
                  })
                  .finally(() => setCreateBusy(false));
              }}
            />
          </div>
        ) : null}
        {mentionOpen && !pickerOpen ? (
          <div className={`composer-menu absolute bottom-full z-30 mb-1.5 ${compact ? "inset-x-0" : "inset-x-[5px]"}`}>
            <FileMentionPicker
              files={rankedFiles}
              query={mention?.query ?? ""}
              active={mentionActive}
              loading={
                looksLikeProject(executionCwd) &&
                peekProjectFiles(executionCwd) == null
              }
              includeNotes={notesEnabled}
              onActive={setMentionActive}
              onPick={pickMention}
            />
          </div>
        ) : null}
        {!questionPill && design.workspace === "Above" ? workspaceBar : null}
        <div
          data-composer-shell={compact || questionPill ? undefined : ""}
          className="relative"
        >
          {showWinterFrost && !shell && !queuedMessages?.length ? <ComposerPeekPet paused={!enabled} /> : null}
          <div
            ref={boxRef}
            data-composer-box
            data-composer-origin
            onPointerMove={(event) => {
              const root = document.documentElement;
              if (!root.classList.contains("theme-glass") || root.dataset.motion === "reduced" ||
                  event.pointerType === "touch" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
              const box = event.currentTarget;
              const rect = box.getBoundingClientRect();
              box.style.setProperty("--reflection-x", (event.clientX - rect.left) + "px");
              box.style.setProperty("--reflection-y", (event.clientY - rect.top) + "px");
            }}
            onPointerLeave={({ currentTarget }) => {
              currentTarget.style.removeProperty("--reflection-x");
              currentTarget.style.removeProperty("--reflection-y");
            }}
            data-composer-editing={resendEdited ? "" : undefined}
            data-winter-frost={showWinterFrost ? "" : undefined}
            data-accent-loop={showVisual && !design.winter ? "" : undefined}
            className={`relative z-10 border ${
              resendEdited
                ? "edit-last-turn-composer rounded-[var(--composer-radius)]"
                : "rounded-[var(--composer-radius)] border-content/[0.12] has-focus:border-content/[0.22]"
            } ${fileDrag ? "chat-input-drop-target border-accent/60" : ""}`}
          >
            {showWinterFrost ? (
              <>
                <ComposerWinterCrown paused={!enabled} />
                <ComposerFrostBackdrop />
              </>
            ) : showVisual ? (
              <svg
                className="composer-accent-loop"
                aria-hidden="true"
                focusable="false"
                data-paused={!enabled || undefined}
              >
                <defs>
                  <linearGradient id={orbitId}>
                    <stop stopColor="var(--sky-left)" />
                    <stop offset="50%" stopColor="var(--sky-center)" />
                    <stop offset="100%" stopColor="var(--sky-right)" />
                  </linearGradient>
                </defs>
                <g style={{ "--orbit-paint": `url(#${orbitId})` } as CSSProperties}>
                  {ORBIT_TAIL.map((length) => (
                    <rect
                      key={length}
                      pathLength="100"
                      strokeDasharray={`${length} ${100 - length}`}
                      opacity=".13"
                    />
                  ))}
                </g>
              </svg>
            ) : null}
            {questionPill ? (
              <button
                type="button"
                data-composer-pill
                aria-label="Write a message instead of answering"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setQuestionExpanded(true);
                  requestAnimationFrame(() => ref.current?.focus());
                }}
                className="flex h-9 w-full items-center gap-2 rounded-[var(--composer-radius)] px-3 text-left text-ui text-content-muted hover:bg-content/5 hover:text-content/70"
              >
                <MessageSquare className="size-3.5 shrink-0" strokeWidth={1.6} />
                <span className="min-w-0 flex-1 truncate">
                  Message the agent instead…
                </span>
              </button>
            ) : null}
            <div
              data-composer-body
              data-has-draft={hasValue || undefined}
              data-cd-toolbar={design.toolbar}
              className={questionPill ? "hidden" : "relative z-1"}
            >
              {fileDrag ? (
                <div className="composer-drop pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 text-ui-sm font-medium text-content">
                  <Plus className="size-4" strokeWidth={1.75} />
                  Drop files to attach
                </div>
              ) : null}
            {design.attachments === "Above" ? chips : null}
            {pasteError ? (
              <p role="alert" className="composer-note px-4 pt-3 text-ui-xs text-state-danger">
                {pasteError}
              </p>
            ) : null}

            {inboxCard ? (
              <InboxMiniCard card={inboxCard} onDismiss={onInboxCardDismiss} />
            ) : null}

            {noteCard ? (
              <NoteMiniCard card={noteCard} onDismiss={onNoteCardDismiss} />
            ) : null}

            {handoffCard ? (
              <HandoffMiniCard
                card={handoffCard}
                onDismiss={onHandoffCardDismiss}
              />
            ) : null}

            {restoreOriginalVisible ? (
              <div className="composer-note flex items-center gap-2 px-4 pt-3">
                <button
                  type="button"
                  data-composer-restore-original
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={restoreEnhancedOriginal}
                  className="inline-flex items-center gap-1 rounded-full border border-stroke bg-content/5 px-2 py-0.5 text-ui-xs text-content/70 transition-colors hover:bg-content/10 hover:text-content focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <Undo2 className="size-3" strokeWidth={1.7} />
                  Restore original
                </button>
                {enhancedOriginal.local ? (
                  <span role="status" className="text-ui-xs text-content/70">
                    Enhanced on device · Provider limit reached
                  </span>
                ) : null}
              </div>
            ) : null}

            {themeInput === "" && !skillPickerOpen && !attachments.length && (
              <div className="px-4 pt-2 text-ui-xs text-content-muted">
                Name a palette, describe a mood or attach an image. To adjust your theme, say “warmer” or “darker”.
              </div>
            )}
            {design.formatting && <FormatBar field={ref} disabled={!!disabled} />}
            <div className="relative cd-field" data-align={leadingMode ? "Left" : design.align}>
              <div
                ref={highlightRef}
                aria-hidden
                style={{ textIndent: modeIndent }}
                className={`composer-highlight pointer-events-none absolute inset-0 max-h-40 overflow-hidden whitespace-pre-wrap wrap-break-word px-4 text-ui-lg leading-5.5 text-content font-sans ${
                  fieldPadding
                }`}
              >
                <ComposerHighlight
                  markdown={design.markdown}
                  text={draft}
                  mode={leadingMode}
                  names={skillNames}
                  mentions={mentionIndex.labels}
                  mcpTags={selectedMcp}
                />
              </div>
              {predictionVisible ? (
                <div
                  data-testid="composer-prediction"
                  aria-hidden
                  style={{ textIndent: modeIndent }}
                  className={`pointer-events-none absolute inset-0 max-h-40 overflow-hidden whitespace-pre-wrap wrap-break-word px-4 text-ui-lg leading-5.5 text-content/40 line-clamp-3 font-sans ${fieldPadding}`}
                >
                  {prediction}
                  <kbd className="ml-1.5 inline-block rounded border border-stroke px-1 py-px align-baseline text-ui-2xs leading-4 text-content/40">
                    Tab
                  </kbd>
                </div>
              ) : null}
              <textarea
                ref={ref}
                data-max-height={design.height}
                data-composer-empty={navigationEmpty ? "true" : undefined}
                style={{ textIndent: modeIndent }}
                rows={1}
                spellCheck={autocorrect}
                autoCorrect={autocorrect ? "on" : "off"}
                defaultValue={mountDraft}
                placeholder={
                  predictionVisible
                    ? ""
                    : worktreeRemoved
                      ? "Select a branch or worktree to continue…"
                      : inboxCard
                        ? "Add a note, or send to start…"
                        : noteCard
                          ? "Add a message, or send…"
                          : handoffCard
                            ? "Add context, or send to continue…"
                            : (placeholder ?? (design.placeholder || undefined) ??
                              "Ask anything, @ to mention, / for actions")
                }
                aria-label={inputAriaLabel ?? "Message the agent"}
                disabled={disabled}
                className={`composer-field scrollbar-none relative max-h-40 w-full resize-none overflow-x-hidden whitespace-pre-wrap wrap-break-word bg-transparent px-4 text-ui-lg leading-5.5 outline-none placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap font-sans ${
                  fieldPadding
                }`}
                onFocus={onFocus}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
                onScroll={(e) => syncHighlightScroll(e.currentTarget)}
                onClick={(e) => syncTokensFromTextarea(e.currentTarget)}
                onKeyUp={(e) => syncTokensFromTextarea(e.currentTarget)}
                onSelect={(e) => syncTokensFromTextarea(e.currentTarget)}
                onInput={(e) => {
                  const el = e.currentTarget;
                  if (predictionVisible && prediction !== null && el.value.length > 0) {
                    dismissPrediction(prediction);
                  }
                  promptEnhance.cancel();
                  promptEnhance.clearError();
                  if (enterBtwFromPrefix(el)) {
                    setEnhancedOriginal(null);
                    return;
                  }
                  setEnhancedOriginal((current) =>
                    current && el.value !== current.enhanced ? null : current,
                  );
                  resizeComposer(el);
                  draftRevisionRef.current += 1;
                  setDraft(el.value);
                  setSelectedMcp((current) => {
                    const retained = current.filter(
                      (tag) => taggedMcpServers(el.value, [tag]).length > 0,
                    );
                    return retained.length === current.length
                      ? current
                      : retained;
                  });
                  setPasteError(null);
                  if (
                    sessionFolderSelected &&
                    !consumeSessionFolderCommand(el.value).matched
                  ) {
                    setSessionFolderSelected(false);
                  }
                  syncHasValue(el.value, attachments);
                  syncTokensFromTextarea(el);
                }}
              />
            </div>

            {design.attachments === "Below" ? chips : null}
            {design.count && <div className="px-4 text-right font-mono text-ui-xs text-content-muted">{Array.from(draft).length} characters</div>}
            {artifactsHint ? (
              <p className="px-3 pt-1.5 text-ui-xs leading-4 text-content-muted">
                {artifactsHint}
              </p>
            ) : null}

            {promptEnhance.error ? (
              <p
                role="alert"
                className="composer-note flex items-center gap-1.5 px-4 pb-1.5 text-ui-xs text-state-danger"
              >
                <span className="min-w-0 flex-1">{promptEnhance.error}</span>
                <button
                  type="button"
                  onClick={promptEnhance.clearError}
                  aria-label="Dismiss prompt enhancement error"
                  className="grid size-5 shrink-0 place-items-center rounded-full text-state-danger/70 transition-colors hover:bg-state-danger/10 hover:text-state-danger"
                >
                  <X className="size-3" />
                </button>
              </p>
            ) : null}

            {dictation.error ? (
              <p
                role="alert"
                className="composer-note flex items-center gap-1.5 px-4 pb-1.5 text-ui-xs text-state-danger"
              >
                <span className="min-w-0 flex-1">{dictation.error}</span>
                <button
                  type="button"
                  onClick={dictation.clearError}
                  aria-label="Dismiss dictation error"
                  className="grid size-5 shrink-0 place-items-center rounded-full text-state-danger/70 transition-colors hover:bg-state-danger/10 hover:text-state-danger"
                >
                  <X className="size-3" />
                </button>
              </p>
            ) : dictation.status !== "idle" ? (
              <p
                role="status"
                className="composer-note flex items-center gap-2 px-4 pb-1.5 text-ui-xs text-content-muted"
              >
                <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-state-danger" />
                <span className="min-w-0 truncate">
                  {dictation.status === "starting"
                    ? "Waiting for microphone permission…"
                    : dictation.partial ||
                      (dictation.status === "finishing"
                        ? "Finishing…"
                        : "Listening…")}
                </span>
              </p>
            ) : null}

            <div className="cd-toolbar flex items-center gap-1 px-2 pt-1 pb-2">
              {quickTools("Left")}
              <div
                className="composer-toolbar flex min-w-0 flex-1 items-center"
                onWheel={(e) => {
                  if (
                    e.target instanceof Element &&
                    e.target.closest(
                      "[data-model-picker], [data-model-control], [data-access-picker], [data-model-settings]",
                    )
                  ) {
                    return;
                  }
                  const el = e.currentTarget;
                  if (el.scrollWidth <= el.clientWidth) return;
                  if (e.deltaX === 0 && e.deltaY !== 0)
                    el.scrollLeft += e.deltaY;
                }}
              >
                <div className="flex w-full min-w-0 items-center gap-1.5">
                  <div className="flex min-w-0 items-center gap-1">
                    <ModelPicker
                      variant={compact ? "pill" : "ghost"}
                      modes={
                        availableModes.length > 1
                          ? {
                              choices: availableModes,
                              value: draftActive ? "standard" : mode,
                              onChange: selectMode,
                            }
                          : undefined
                      }
                      harness={harness}
                      model={model}
                      values={modelSettings}
                      allowedHarnesses={allowedModelHarnesses}
                      project={cwd}
                      accountId={pickerAccountId}
                      hideSettings={controlsBeside}
                      hotkeys={hotkeys && enabled}
                      onChange={onModelChange}
                      onSettingsChange={(settings) =>
                        onModelSettingsChange?.(settings)
                      }
                      onClose={() => ref.current?.focus()}
                    />
                    {controlsBeside ? (
                      <ModelControlPills
                        variant={compact ? "pill" : "ghost"}
                        harness={harness}
                        model={model}
                        values={modelSettings}
                        project={cwd}
                        accountId={pickerAccountId}
                        onSettingsChange={(settings) =>
                          onModelSettingsChange?.(settings)
                        }
                        onClose={() => ref.current?.focus()}
                      />
                    ) : null}
                  </div>
                  {!compact ? (
                    <div className="ml-auto flex shrink-0 items-center gap-1.5">
                      <div className={design.context && harness !== "fx" ? "composer-meter flex" : "hidden"}>
                      <ContextMeter
                        usage={context}
                        blocks={sessionBlocks}
                        onCompact={
                          compactSupported && !worktreeRemoved
                            ? onCompactContext
                            : undefined
                        }
                        compactDisabled={busy || disabled}
                      />
                      </div>
                      <AccessPicker
                        harness={harness}
                        variant="ghost"
                        value={runtimeMode}
                        busy={busy}
                        onChange={onRuntimeModeChange}
                        onClose={() => ref.current?.focus()}
                      />
                    </div>
                  ) : null}
                </div>
              </div>

              {resendEdited ? (
                <button
                  type="button"
                  title="Stop editing last message"
                  aria-label="Stop editing last message"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={exitEditMode}
                  className="edit-last-turn-button flex h-6 shrink-0 items-center gap-1 rounded-full border border-current/20 px-2.5 text-ui-xs font-medium transition-[background-color,color,border-color] hover:border-current/35 hover:bg-content/15 hover:text-content focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <X className="size-3" strokeWidth={1.8} />
                  <span>Cancel edit</span>
                </button>
              ) : null}
              <div className="cd-actions ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                {quickTools("Right")}
                <ComposerAction
                  busy={busy}
                  disabled={disabled}
                  hasValue={hasValue && !worktreeRemoved}
                  allowBusySubmit={allowBusySubmit}
                  label={themeInput !== null ? "Generate theme" : draftActive ? "Save draft" : "Send"}
                  onSend={() => submit(ref.current?.value ?? "")}
                  onStop={() => onStop?.()}
                  onResume={
                    onResume && resumeOffered && !draftActive
                      ? onResume
                      : undefined
                  }
                />
              </div>
            </div>
          </div>
        </div>
        </div>
        {!questionPill && design.workspace === "Below" ? workspaceBar : null}
      </div>
    </div>
  );
}

function ComposerHighlight({
  markdown,
  text,
  mode,
  names,
  mentions,
  mcpTags,
}: {
  text: string;
  markdown: boolean;
  mode: ModeCommandToken | null;
  names: ReadonlySet<string>;
  mentions: ReadonlyMap<string, ProjectFile>;
  mcpTags: McpTag[];
}) {
  const rest = mode ? text.slice(mode.end) : text;
  const markdownParts = useMemo<ComposerMarkdownPart[]>(
    () =>
      markdown ? composerMarkdownParts(rest) : [{ text: rest, kind: "plain" }],
    [rest, markdown],
  );
  return (
    <>
      {mode ? <ModeCommandText text={text} mode={mode} /> : null}
      {markdownParts.map((part, index) => (
        <ComposerMarkdownRun
          key={index}
          part={part}
          names={names}
          mentions={mentions}
          mcpTags={mcpTags}
        />
      ))}
      {text.endsWith("\n") ? "\n" : null}
    </>
  );
}

function ComposerMarkdownRun({
  part,
  names,
  mentions,
  mcpTags,
}: {
  part: ComposerMarkdownPart;
  names: ReadonlySet<string>;
  mentions: ReadonlyMap<string, ProjectFile>;
  mcpTags: McpTag[];
}) {
  const content = composerMarkdownAllowsTokens(part.kind) ? (
    <TokenRuns
      text={part.text}
      names={names}
      mentions={mentions}
      mcpTags={mcpTags}
    />
  ) : (
    part.text
  );
  if (part.kind === "plain") return <>{content}</>;
  return <span className={COMPOSER_MARKDOWN_CLASSES[part.kind]}>{content}</span>;
}

function TokenRuns({
  text,
  names,
  mentions,
  mcpTags,
}: {
  text: string;
  names: ReadonlySet<string>;
  mentions: ReadonlyMap<string, ProjectFile>;
  mcpTags: McpTag[];
}) {
  const parts = skillTextParts(text, names);
  return (
    <>
      {parts.map((part, index) =>
        part.skill ? (
          <span
            key={index}
            className="text-skill underline decoration-content/30 underline-offset-2"
          >
            {part.text}
          </span>
        ) : (
          <MentionRuns
            key={index}
            text={part.text}
            mentions={mentions}
            mcpTags={mcpTags}
          />
        ),
      )}
    </>
  );
}

function MentionRuns({
  text,
  mentions,
  mcpTags,
}: {
  text: string;
  mentions: ReadonlyMap<string, ProjectFile>;
  mcpTags: McpTag[];
}) {
  return (
    <>
      {mcpTagParts(text, mcpTags).map((part, index) =>
        part.tag ? (
          <span
            key={index}
            className="text-mention underline decoration-content/30 underline-offset-2"
            data-mcp-tag={part.tag.token}
          >
            {part.text}
          </span>
        ) : (
          <FileMentionRuns key={index} text={part.text} mentions={mentions} />
        ),
      )}
    </>
  );
}

function FileMentionRuns({
  text,
  mentions,
}: {
  text: string;
  mentions: ReadonlyMap<string, ProjectFile>;
}) {
  const parts = fileMentionParts(text, mentions);
  return (
    <>
      {parts.map((part, index) =>
        part.file ? (
          <span
            key={index}
            className="text-mention underline decoration-content/30 underline-offset-2"
          >
            <span className="relative text-transparent">
              {"@"}
              <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 indent-0">
                {part.file && isNoteMentionPath(part.file.path) ? (
                  <StickyNote className="size-3.5" strokeWidth={1.75} />
                ) : (
                  <FileTypeIcon
                    name={part.file.name}
                    isDir={Boolean(part.file.isDir)}
                    size={13}
                  />
                )}
              </span>
            </span>
            {part.text.slice(1)}
          </span>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

export const STOP_LANDED_RESUME_GUARD_MS = 500;

export function ComposerAction({
  busy,
  disabled = false,
  hasValue,
  allowBusySubmit = true,
  label = "Send",
  onSend,
  onStop,
  onResume,
}: {
  busy: boolean;
  disabled?: boolean;
  hasValue: boolean;
  allowBusySubmit?: boolean;
  label?: string;
  onSend: () => void;
  onStop: () => void;
  onResume?: () => void;
}) {
  const showStop = busy && !(hasValue && allowBusySubmit);
  const stopLeftAtRef = useRef<number | null>(null);
  const previousShowStopRef = useRef(showStop);
  useEffect(() => {
    if (previousShowStopRef.current && !showStop) {
      stopLeftAtRef.current = performance.now();
    }
    previousShowStopRef.current = showStop;
  }, [showStop]);
  const onResumeClick = () => {
    const stopLeftAt = stopLeftAtRef.current;
    if (
      stopLeftAt !== null &&
      performance.now() - stopLeftAt < STOP_LANDED_RESUME_GUARD_MS
    ) {
      return;
    }
    onResume?.();
  };
  const showResume = !disabled && !busy && !hasValue && !!onResume;
  const kind =
    showStop && !disabled ? "stop" : showResume ? "resume" : "send";
  const title =
    kind === "stop" ? "Stop" : kind === "resume" ? "Resume task" : label;
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled || (kind === "send" && !hasValue)}
      onClick={
        kind === "stop" ? onStop : kind === "resume" ? onResumeClick : onSend
      }
      className={`${kind === "stop" ? "composer-stop" : "composer-send primary-action"} grid size-7.5 shrink-0 place-items-center rounded-full ${kind === "send" ? "disabled:cursor-default" : ""}`}
    >
      {kind === "stop" ? (
        <Square
          key="stop"
          className="composer-glyph size-2.5 fill-current rounded-[2px]"
          strokeWidth={0}
        />
      ) : kind === "resume" ? (
        <Play
          key="resume"
          className="composer-glyph size-3.5 fill-current"
          strokeWidth={0}
        />
      ) : (
        <SendArrow
          key="send"
          className="composer-glyph size-3.5"
          strokeWidth={2.1}
        />
      )}
    </button>
  );
}
