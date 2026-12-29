import { WorkspaceLauncher } from "./WorkspaceLauncher";
import { isOwnChatWorkspace, needsChatWorkspace } from "../../features/sessions/model/chatWorkspace";
import { SettingsQuickMenu } from "./SettingsQuickMenu";
import { NO_BRANCH_LABEL } from "../../features/source-control/model/worktrees";
import {
  type WorktreeFocus,
  useWorktreeFocus,
} from "../../features/source-control/model/worktreeFocus";
import { SidebarWorktreeSwitcher } from "../../features/source-control/ui/SidebarWorktreeSwitcher";
import { OrchestrationSidebarAgents } from "../../features/orchestration/ui/OrchestrationSidebarAgents";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Archive,
  ChartBreakoutSquare,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  CircleDot,
  Clock,
  DashboardSquare,
  FileDiff,
  FileScript,
  Folder,
  FolderTree,
  GitBranch,
  GitPullRequest,
  Globe,
  Inbox,
  ListEnd,
  Maximize2,
  MoreHorizontal,
  MessageSquare,
  Minimize2,
  Palette,
  PanelLeft,
  PanelRightToggle,
  Pin,
  Plug,
  Plus,
  Search,
  Share,
  StickyNote,
  Bot,
  Terminal,
  X,
  Zap,
} from "../../shared/ui/icons";
import { createPortal } from "react-dom";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  loadSidebarTabOrder,
  saveSidebarTabOrder,
  loadWorkspaceSidebarWidth,
  saveWorkspaceSidebarWidth,
  WORKSPACE_SIDEBAR_WIDTH_DEFAULT,
  WORKSPACE_SIDEBAR_WIDTH_MIN,
  type SidebarTabId,
} from "../../features/settings/model/appearance";
import { formatInteger } from "../../shared/lib/numbers";
import { formatRelativeAgo } from "../../shared/lib/relativeTime";
import {
  type GitFileDiffKind,
  type GitHistoryCommit,
} from "../../platform/tauri/fs";
import { MOD, SHIFT } from "../../platform/tauri/platform";
import { useTrafficLightsVisible } from "../../platform/tauri/useTrafficLightsVisible";
import { copyText } from "../../platform/tauri/clipboard";
import { resolveModel } from "../../features/sessions/model/models";
import type { OpenFileFn } from "../../features/search/model/search";
import { sessionDisplayTitle } from "../../features/sessions/model/session";
import { ParticleText } from "../../shared/ui/ParticleText";
import { nextUnseenFinishedSessions } from "../../features/sessions/model/sessionDone";
import { orchestrationTaskLabel } from "../../features/orchestration/model/orchestrationSummary";
import {
  orderedSessionActionIds,
  pruneSessionSelection,
  toggleSessionSelection,
} from "../../features/sessions/model/sessionSelection";
import {
  paneDropFromPoint,
  setExternalPaneDrop,
} from "../../features/workspace/model/paneDrop";
import type { PaneEdge } from "../../features/workspace/model/layout";
import { suppressTextSelection } from "../../shared/lib/drag";
import {
  beginLayoutTransition,
  layoutTransitionActive,
  onLayoutTransitionEnd,
} from "../../shared/lib/layoutTransition";
import {
  canAnimateElement,
  canAnimateLayout,
  panelTiming,
} from "../../shared/lib/motion";
import { RevealHeight } from "../../shared/ui/RevealHeight";
import { MODE_COMMAND_STYLES } from "../../features/sessions/ui/modeCommands";
import { OPERATOR_COMMAND } from "../../features/sessions/model/operatorCommand";
import { ORCHESTRATOR_COMMAND } from "../../features/sessions/model/orchestratorCommand";
import {
  addSessionToFolder,
  applySessionListDrop,
  createFolderWithSessions,
  dissolveFolder,
  folderAccent,
  folderContaining,
  folderShellFill,
  loadPinnedSessionsCollapsed,
  loadReminderSessionsCollapsed,
  loadSessionFolders,
  pruneSessionFolders,
  removeSessionFromFolder,
  renameFolder,
  reorderSessionFolders,
  saveReminderSessionsCollapsed,
  saveSessionFolders,
  sessionListNavigationIds,
  setFolderCollapsed,
  setFolderColor,
  setFolderCustomColor,
  subscribeSessionFolders,
  type SessionFolder,
  type SessionListDropTarget,
} from "../../features/sessions/model/sessionFolders";
import type { TerminalAgentSession } from "../../features/fleet/model/terminalAgentSessions";
import { projectChatEntries } from "../../features/sessions/model/projectChats";
import {
  collectSessionDescendants,
  resolveChildThreadsTone,
  type ChildThreadsTone,
} from "../../features/sessions/model/sessionNesting";
import {
  loadCollapsedChildParentIds,
  pruneChildThreadFolds,
  saveCollapsedChildParentIds,
  toggleChildThreadFold,
} from "../../features/sessions/model/childThreadFolds";
import { DEFAULT_SESSION_SIDEBAR_FILTERS } from "../../features/sessions/model/sessionFilters";
import type {
  HarnessId,
  LinkedWorkItem,
  Session,
} from "../../features/sessions/model/session";
import { sessionBtwThreads } from "../../features/sessions/model/btw";
import { requestTranscriptJump } from "../../features/sessions/model/transcriptJump";
import type { LiveAgent } from "../../features/sessions/model/liveAgents";
import type { SessionSummary } from "../../features/sessions/data/sessionStore";
import type { SettingsSectionId } from "../../features/settings/model/settings";
import type { InstalledUpdate } from "../model/updateNotice";
import { TAB_GROUP_COLORS } from "../../features/workspace/model/tabGroups";
import { useDragResize } from "../../shared/hooks/useDragResize";
import { useGitFileStatuses } from "../../features/source-control/hooks/useGitFileStatuses";
import { useProjectDiffStats } from "../../features/source-control/hooks/useProjectDiffStats";
import {
  projectFoldersSnapshot,
  subscribeProjectFolders,
} from "../../features/projects/model/projectFolders";
import { useSortable } from "../../shared/hooks/useSortable";
import { useAnimatedReorder } from "../../shared/hooks/useAnimatedReorder";
import { normalizeHex } from "../../shared/lib/colorUtils";
import {
  collectRailProjects,
  looksLikeProject,
  isRemoteProjectPath,
  sameProjectPath,
  type RecentProject,
} from "../../features/projects/model/recents";
import { remoteProjectThreadCount } from "../../features/projects/model/remoteProjectRemoval";
import {
  ColorPickerPopover,
  ColorSwatchRow,
} from "../../shared/ui/ColorPickerPopover";
import {
  ExplorerMenu,
  type ExplorerMenuItem,
} from "../../features/files/ui/ExplorerMenu";
import { FileTree } from "../../features/files/ui/FileTree";
import { HarnessIcon } from "../../features/sessions/ui/HarnessIcon";
import { useThreadPullRequests } from "../../features/sessions/model/pullRequestLedger";
import { ThreadPullRequestsMenu } from "../../features/sessions/ui/ThreadPullRequestsMenu";
import { SessionCardPreview } from "../../features/sessions/ui/SessionCardPreview";
import { LiveAgentsPreview } from "../../features/sessions/ui/LiveAgentsPreview";
import { ProjectRail, type CrewRailProps } from "./ProjectRail";
import { InboxNotificationMenu } from "../../features/inbox/ui/InboxNotificationMenu";
import { TerminalSpinner } from "../../features/sessions/ui/TerminalSpinner";
import { DevModeSlot, IconButton, TabVisitNav } from "./TitleBar";
import { ProjectSearch } from "../../features/projects/ui/ProjectSearch";
import { Popover } from "../../shared/ui/Popover";
import { SearchableProjectPicker } from "../../features/projects/ui/SearchableProjectPicker";
import { useRailTooltip } from "./RailTooltip";
import { useProjectMenu } from "./useProjectMenu";
import type { ProjectChatsModel } from "./ProjectChats";
import { LinkSessionWorkItemDialog } from "../../features/sessions/ui/LinkSessionWorkItemDialog";
import { sessionReminderPresets } from "../../features/sessions/ui/sessionReminderPresets";
import { ReminderUntilDialog } from "../../features/sessions/ui/ReminderUntilDialog";
import {
  dueReminderIds,
  formatReminderTime,
  reminderTime,
  upcomingReminderSessionIds,
  type SessionReminder,
} from "../../features/sessions/model/sessionReminders";
import { SidebarUpdateFooter, UpdateRailProgress } from "./SidebarUpdate";
import { SourceControl } from "../../features/source-control/ui/SourceControl";
import { WorkingTreeDiffSurface } from "../../features/source-control/ui/workingTreeDiffSurface";
import { DockTerminalPane } from "../../features/terminal/ui/DockTerminalPane";
import { DockBrowserPane } from "../../features/workspace/ui/DockBrowserPane";
import {
  REMOTE_BROWSER_EXPLANATION,
  REMOTE_SPLIT_EXPLANATION,
  workspaceSessionHost,
} from "../../features/workspace/model/hostCompatibility";
import { DockBackgroundTasksPane } from "./DockBackgroundTasksPane";
import { OPEN_DOCK_TAB_EVENT } from "../../features/environment/model/environmentPanel";
import {
  listVibes,
  VIBE_STATUS_LABEL,
  vibeLook,
  vibesSnapshot,
  subscribeVibes,
  type VibeStatus,
} from "../../features/vibes/model/vibe";
import { VibeStatusDot } from "../../features/vibes/ui/VibeStatusDot";
import {
  useNestAgentCreatedThreads,
  useRailMonosPinned,
} from "../../features/settings/model/displayPrefs";
import type { PickerMonos } from "../../features/projects/ui/SearchableProjectPicker";
import {
  unreadBadge,
  unreadLabel,
  type MonoRailProps,
} from "./VibeRailSection";
import type { NeedsYouItem } from "../../features/sessions/model/needsYou";
import {
  refreshRemoteProjectSessions,
  remoteRequest,
  remotePendingWorktree,
  remoteSessionFor,
  useRemoteProjectSessions,
} from "../../features/connections/model/connections";
import {
  parseRemotePath,
  remotePath,
  remoteProjectFor,
} from "../../features/connections/model/remoteProjects";

function dockLimit(width: number) {
  return width < 800 ? width : width - 320;
}
const REMINDERS_COLOR = "#f59e0b";
const EMPTY_SESSION_IDS: ReadonlySet<string> = new Set();
const NO_SESSION_DROP = () => false;

type SidebarTab = SidebarTabId;

const TAB_LABELS: Record<SidebarTab, string> = {
  review: "Review",
  terminal: "Terminal",
  browser: "Browser",
  files: "Explorer",
  changes: "Changes",
  sidechats: "Side chats",
  background: "Background tasks",
};

const LAUNCHER_LABELS: Record<SidebarTab, string> = {
  review: "Review",
  terminal: "Terminal",
  browser: "Page",
  files: "Files",
  changes: "Changes",
  sidechats: "Side chat",
  background: "Background tasks",
};

const ALL_TABS: SidebarTab[] = [
  "review",
  "terminal",
  "browser",
  "files",
  "sidechats",
  "changes",
  "background",
];

const COMPACT_TAB_ICONS: Record<SidebarTab, typeof PanelLeft> = {
  review: FileDiff,
  terminal: Terminal,
  browser: Globe,
  files: FileScript,
  changes: GitBranch,
  sidechats: MessageSquare,
  background: Terminal,
};

type Props = {
  cwd: string;
  gitCwd?: string;
  explorerRootLabel?: string;
  worktreeTabStats?: ReadonlyMap<string, { tabs: number; busy: boolean }>;
  onSelectWorkspace?: (focus?: WorktreeFocus) => void;
  workspaceSwitchPending?: boolean;
  workspaceSwitchError?: string;
  open: boolean;
  sessions: SessionSummary[];
  history?: readonly SessionSummary[];
  loadedProjects?: ReadonlySet<string>;
  historyErrors?: ReadonlySet<string>;
  onEnsureProjectHistory?: (path: string) => void;
  busySessionIds: Set<string>;
  approvalSessionIds: Set<string>;
  needsYou?: readonly NeedsYouItem[];
  onOpenNeedsYou?: (item: NeedsYouItem) => void;
  activeSessionId?: string;
  terminalAgentSessions?: readonly TerminalAgentSession[];
  activeTerminalAgentSessionId?: string;
  onSelectTerminalAgentSession?: (session: TerminalAgentSession) => void;
  onEndTerminalAgentSession?: (session: TerminalAgentSession) => void;
  activeSession?: Session | null;
  openSessions?: readonly SessionSummary[];
  status: "idle" | "error";
  pending: boolean;
  onSelectSession: (sessionId: string) => void;
  onOpenAnySession?: (sessionId: string) => void;
  onSelectRemoteSession?: (project: string, sessionId: string) => void;
  onRemoteSessionDeleted?: (sessionId: string) => void;
  onSessionNavigationOrder?: (ids: readonly string[]) => void;
  onPrefetchSession?: (sessionId: string) => void;
  onPlaceSessionOnPane?: (
    sessionId: string,
    targetId: string,
    edge: PaneEdge,
  ) => void;
  onRenameSession?: (sessionId: string, title: string) => void;
  onArchiveSession?: (sessionId: string, archived: boolean) => void;
  onArchiveSessions?: (
    sessionIds: readonly string[],
    archived: boolean,
  ) => void;
  onPinSession?: (sessionId: string, pinned: boolean) => void;
  onPinSessions?: (sessionIds: readonly string[], pinned: boolean) => void;
  onSetSessionLinkedWorkItem?: (
    sessionId: string,
    item: LinkedWorkItem | undefined,
  ) => void;
  reminders?: readonly SessionReminder[];
  onSetReminders?: (sessionIds: readonly string[], dueAt: number) => void;
  onCancelReminders?: (sessionIds: readonly string[]) => void;
  onDeleteSession?: (sessionId: string) => void;
  onDeleteSessions?: (sessionIds: readonly string[]) => void;
  onExportSession?: (sessionId: string) => void;
  onOpenFile: OpenFileFn;
  onOpenTerminal?: (cwd: string) => void;
  onFileMoved?: (from: string, to: string) => void;
  onFileDeleted?: (path: string) => void;
  tab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  filesSearchOpen: boolean;
  onFilesSearchOpenChange: (open: boolean) => void;
  onOpenFilesSearch?: () => void;
  searchFocusToken?: number;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  onOpenDiff?: (path: string, kind?: GitFileDiffKind, pin?: boolean) => void;
  onOpenAllChanges?: (kind: GitFileDiffKind) => void;
  onOpenCommit?: (commit: GitHistoryCommit, pin?: boolean) => void;
  selectedDiffPath?: string;
  selectedDiffKind?: GitFileDiffKind;
  selectedCommitSha?: string;
  textHarness?: HarnessId;
  recents?: RecentProject[];
  busyProjectPaths?: Iterable<string>;
  liveAgents?: LiveAgent[];
  onSelectAgent?: (sessionId: string) => void;
  onSelectProject?: (path: string) => void;
  onOpenProject?: () => void;
  onRemoveProject?: (
    path: string,
    options: { purgeData: boolean; hostAlreadyRemoved?: boolean },
  ) => void;
  onProjectRelocated?: (from: string, to: string) => void;
  onNew?: () => string | void;
  onNewGeneralSession?: () => void;
  generalSessions?: readonly SessionSummary[];
  recentSessions?: readonly SessionSummary[];
  generalHistoryError?: boolean;
  onRetryGeneralHistory?: () => void;
  onNewTerminal?: () => void;
  onSearch?: () => void;
  hubsActive?: boolean;
  onOpenHubs?: () => void;
  onOpenInbox?: () => void;
  onOpenInboxItem?: (item: LinkedWorkItem, sessionId: string) => void;
  onOpenNotes?: () => void;
  onOpenCanvas?: () => void;
  onOpenTasks?: () => void;
  onOpenBoard?: () => void;
  onOpenAutomations?: () => void;
  onOpenAgents?: () => void;
  onOpenPlugins?: () => void;
  onOpenUsage?: () => void;
  onGoToFile?: () => void;
  searchActive?: boolean;
  inboxActive?: boolean;
  notesActive?: boolean;
  canvasActive?: boolean;
  tasksActive?: boolean;
  boardActive?: boolean;
  automationsActive?: boolean;
  agentsActive?: boolean;
  pluginsActive?: boolean;
  usageActive?: boolean;
  notesEnabled?: boolean;
  onToggleProjectRail?: () => void;
  onToggleSessionSidebar?: () => void;
  projectRailOpen?: boolean;
  compactProjectRail?: boolean;
  titleBarAbove?: boolean;
  panelHost?: HTMLElement | null;
  maximized?: boolean;
  onToggleMaximized?: () => void;
  unseenFinishedIds?: Set<string>;
  inboxUnseen?: boolean;
  linkedSessionUpdateIds?: ReadonlySet<string>;
  settingsOpen?: boolean;
  settingsSection?: SettingsSectionId;
  onOpenSettings?: () => void;
  onOpenNotificationSettings?: (projectPath?: string) => void;
  onSelectSettingsSection?: (section: SettingsSectionId) => void;
  onCloseSettings?: () => void;
  updateNotice?: InstalledUpdate | null;
  onOpenWhatsNew?: (version: string) => void;
  onDismissUpdate?: () => void;
  monos?: MonoRailProps;
  monoViewActive?: boolean;
  crew?: CrewRailProps | undefined;
};

function SidebarComponent({
  cwd,
  gitCwd,
  explorerRootLabel,
  worktreeTabStats,
  onSelectWorkspace,
  workspaceSwitchPending,
  workspaceSwitchError,
  open,
  sessions,
  history = [],
  loadedProjects,
  historyErrors,
  onEnsureProjectHistory,
  busySessionIds,
  approvalSessionIds,
  needsYou,
  onOpenNeedsYou,
  activeSessionId,
  terminalAgentSessions,
  activeTerminalAgentSessionId,
  onSelectTerminalAgentSession,
  onEndTerminalAgentSession,
  activeSession,
  openSessions = [],
  status,
  pending,
  onSelectSession: onSelectLocalSession,
  onOpenAnySession,
  onSelectRemoteSession,
  onRemoteSessionDeleted,
  onSessionNavigationOrder,
  onPrefetchSession: onPrefetchLocalSession,
  onPlaceSessionOnPane: onPlaceLocalSessionOnPane,
  onRenameSession: onRenameLocalSession,
  onArchiveSession: onArchiveLocalSession,
  onArchiveSessions: onArchiveLocalSessions,
  onPinSession: onPinLocalSession,
  onPinSessions: onPinLocalSessions,
  onSetSessionLinkedWorkItem: onSetLocalSessionLinkedWorkItem,
  reminders = [],
  onSetReminders,
  onCancelReminders,
  onDeleteSession: onDeleteLocalSession,
  onDeleteSessions: onDeleteLocalSessions,
  onExportSession,
  onOpenFile,
  onOpenTerminal,
  onFileMoved,
  onFileDeleted,
  tab: requestedTab,
  onTabChange,
  filesSearchOpen,
  onFilesSearchOpenChange,
  onOpenFilesSearch,
  searchFocusToken = 0,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  onOpenDiff,
  onOpenAllChanges,
  onOpenCommit,
  selectedDiffPath,
  selectedDiffKind,
  selectedCommitSha,
  textHarness,
  recents = [],
  busyProjectPaths,
  liveAgents = [],
  onSelectAgent,
  onSelectProject,
  onOpenProject,
  onRemoveProject,
  onProjectRelocated,
  onNew,
  onNewGeneralSession,
  recentSessions,
  generalSessions,
  generalHistoryError,
  onRetryGeneralHistory,
  onSearch,
  onOpenInbox,
  onOpenInboxItem,
  onOpenNotes,
  onOpenCanvas,
  onOpenTasks,
  onOpenBoard,
  onOpenAutomations,
  onOpenAgents,
  onOpenPlugins,
  onOpenUsage,
  onOpenHubs,
  onGoToFile,
  searchActive = false,
  hubsActive = false,
  inboxActive = false,
  notesActive = false,
  canvasActive = false,
  tasksActive = false,
  boardActive = false,
  automationsActive = false,
  agentsActive = false,
  pluginsActive = false,
  usageActive = false,
  notesEnabled = true,
  onToggleProjectRail,
  onToggleSessionSidebar,
  projectRailOpen = true,
  compactProjectRail = true,
  titleBarAbove = false,
  panelHost,
  maximized = false,
  onToggleMaximized,
  unseenFinishedIds: unseenFinishedIdsProp,
  inboxUnseen = false,
  linkedSessionUpdateIds = new Set(),
  settingsOpen = false,
  settingsSection = "general",
  onOpenSettings,
  onOpenNotificationSettings,
  onSelectSettingsSection,
  onCloseSettings,
  updateNotice = null,
  onOpenWhatsNew,
  onDismissUpdate,
  monos,
  monoViewActive = false,
  crew,
}: Props) {
  const trafficLightsVisible = useTrafficLightsVisible();
  const remoteProject = isRemoteProjectPath(cwd);
  const tab: SidebarTabId = requestedTab;
  const remote = useRemoteProjectSessions(cwd, remoteProject);
  const hostProject = remoteProject ? remoteProjectFor(cwd) : undefined;
  const remoteChange = async (
    sessionId: string,
    patch: {
      title?: string;
      archived?: boolean;
      pinned?: boolean;
      linkedWorkItem?: LinkedWorkItem | null;
    },
  ) => {
    if (!remote.machine || !hostProject) {
      window.alert("Connect this project's machine to change its sessions.");
      return;
    }
    try {
      await remoteRequest(remote.machine.id, "sessions.update", {
        projectId: hostProject.projectId,
        sessionId,
        ...patch,
      });
      refreshRemoteProjectSessions();
    } catch (error) {
      window.alert(`Could not update this session.\n\n${String(error)}`);
    }
  };
  const remoteDelete = async (sessionIds: readonly string[]) => {
    if (sessionIds.length === 0) return;
    if (!remote.machine || !hostProject) {
      window.alert("Connect this project's machine to delete its sessions.");
      return;
    }
    if (
      !window.confirm(
        `Delete ${sessionIds.length === 1 ? "this conversation" : `${sessionIds.length} conversations`}? This can’t be undone.`,
      )
    )
      return;
    try {
      for (const sessionId of sessionIds) {
        await remoteRequest(remote.machine.id, "sessions.delete", {
          projectId: hostProject.projectId,
          sessionId,
        });
        onRemoteSessionDeleted?.(sessionId);
      }
      refreshRemoteProjectSessions();
    } catch (error) {
      window.alert(`Could not delete this session.\n\n${String(error)}`);
      refreshRemoteProjectSessions();
    }
  };
  const onSelectSession = remoteProject
    ? (sessionId: string) => onSelectRemoteSession?.(cwd, sessionId)
    : onSelectLocalSession;
  const onPrefetchSession = remoteProject ? undefined : onPrefetchLocalSession;
  const onPlaceSessionOnPane = remoteProject
    ? undefined
    : onPlaceLocalSessionOnPane;
  const remoteBrowserOwner =
    remoteProject ||
    (!!activeSessionId &&
      workspaceSessionHost(activeSessionId, activeSession?.cwd) !== "local");
  const onRenameSession = remoteProject
    ? (sessionId: string, title: string) => {
        void remoteChange(sessionId, { title });
      }
    : onRenameLocalSession;
  const onArchiveSession = remoteProject
    ? (sessionId: string, archived: boolean) => {
        void remoteChange(sessionId, { archived });
      }
    : onArchiveLocalSession;
  const onArchiveSessions = remoteProject
    ? (sessionIds: readonly string[], archived: boolean) => {
        void Promise.all(
          sessionIds.map((id) => remoteChange(id, { archived })),
        );
      }
    : onArchiveLocalSessions;
  const onPinSession = remoteProject
    ? (sessionId: string, pinned: boolean) => {
        void remoteChange(sessionId, { pinned });
      }
    : onPinLocalSession;
  const onPinSessions = remoteProject
    ? (sessionIds: readonly string[], pinned: boolean) => {
        void Promise.all(sessionIds.map((id) => remoteChange(id, { pinned })));
      }
    : onPinLocalSessions;
  const onDeleteSession = remoteProject
    ? (sessionId: string) => {
        void remoteDelete([sessionId]);
      }
    : onDeleteLocalSession;
  const onDeleteSessions = remoteProject
    ? (sessionIds: readonly string[]) => {
        void remoteDelete(sessionIds);
      }
    : onDeleteLocalSessions;
  const onSetSessionLinkedWorkItem = remoteProject
    ? (sessionId: string, item: LinkedWorkItem | undefined) => {
        void remoteChange(sessionId, { linkedWorkItem: item ?? null });
      }
    : onSetLocalSessionLinkedWorkItem;
  const activeRemoteId = activeSessionId
    ? remoteSessionFor(activeSessionId)
    : undefined;
  const activeListedSessionId = remoteProject
    ? activeRemoteId
    : activeSessionId;
  const listedBusySessionIds = remoteProject
    ? new Set(
        remote.sessions
          .filter(
            (session) => session.status === "running" && !session.needsInput,
          )
          .map((session) => session.id),
      )
    : busySessionIds;
  const listedApprovalSessionIds = remoteProject
    ? new Set(
        remote.sessions
          .filter((session) => session.needsInput)
          .map((session) => session.id),
      )
    : approvalSessionIds;
  const projectSessions: SessionSummary[] = useMemo(
    () =>
      remoteProject
        ? remote.sessions.map((session) => ({
            id: session.id,
            cwd,
            harness: session.harness,
            model: session.model ?? "",
            runtimeMode: session.runtimeMode ?? "supervised",
            providerSessionId: session.providerSessionId ?? undefined,
            title: session.title,
            createdAt: session.createdAt ?? session.updatedAt,
            updatedAt: session.updatedAt,
            archived: session.archived,
            pinned: session.pinned,
            linkedWorkItem: session.linkedWorkItem,
            draft: session.draft,
            repo: session.repo,
            branch: session.branch,
            worktreeCwd: session.worktreeCwd,
          }))
        : sessions,
    [remoteProject, remote.sessions, sessions, cwd],
  );
  const projectThreadCount = useCallback(
    (path: string) =>
      isRemoteProjectPath(path)
        ? remoteProjectThreadCount(path)
        : projectSessions.reduce(
            (count, session) =>
              sameProjectPath(session.cwd, path) ? count + 1 : count,
            0,
          ),
    [projectSessions],
  );
  const railProjectSessions = useMemo(() => {
    if (history.length === 0) return projectSessions;
    const byId = new Map<string, SessionSummary>();
    for (const session of projectSessions) byId.set(session.id, session);
    for (const session of history) {
      if (!byId.has(session.id)) byId.set(session.id, session);
    }
    return [...byId.values()];
  }, [history, projectSessions]);
  const remoteExecutionCwd =
    remote.sessions.find((session) => session.id === activeRemoteId)?.cwd ??
    (activeSessionId ? remotePendingWorktree(activeSessionId) : undefined) ??
    (remoteProject && gitCwd && gitCwd !== cwd
      ? (parseRemotePath(gitCwd)?.hostPath ?? gitCwd)
      : undefined) ??
    undefined;
  const gitRoot =
    remoteProject && hostProject
      ? remotePath(
          hostProject.environmentId,
          remoteExecutionCwd ?? hostProject.cwd,
        )
      : gitCwd || cwd;
  const [preferredWidth, setPreferredWidth] = useState(loadWorkspaceSidebarWidth);
  const [layoutWidth, setLayoutWidth] = useState(() => window.innerWidth);
  useLayoutEffect(() => {
    const layout = panelHost?.closest(".chat-layout");
    if (!layout || maximized) return;
    let pendingWidth = 0;
    let constrained = true;
    const flush = () => {
      if (pendingWidth) setLayoutWidth(pendingWidth);
      pendingWidth = 0;
    };
    const measure = () => {
      const width = layout.clientWidth;
      if (!width) return;
      pendingWidth = width;
      const needsClamp = dockLimit(width) < preferredWidth;
      if (constrained || needsClamp || !layoutTransitionActive()) flush();
      constrained = needsClamp;
    };
    measure();
    const unsubscribe = onLayoutTransitionEnd(flush);
    const observer = new ResizeObserver(measure);
    observer.observe(layout);
    return () => {
      unsubscribe();
      observer.disconnect();
    };
  }, [panelHost, maximized, preferredWidth]);

  const maxWidth = dockLimit(layoutWidth);
  const minWidth = Math.min(WORKSPACE_SIDEBAR_WIDTH_MIN, maxWidth);
  const resize = useDragResize({
    direction: "left",
    min: minWidth,
    max: () => maxWidth,
    defaultWidth: WORKSPACE_SIDEBAR_WIDTH_DEFAULT,
    initial: preferredWidth,
    onCommit: (width) => {
      setPreferredWidth(width);
      saveWorkspaceSidebarWidth(width);
    },
  });
  const { setPaneWidth: setSidebarWidth, width: sidebarWidth } = resize;
  const attachPane = useCallback(
    (el: HTMLElement | null) => {
      if (maximized) {
        if (el) el.style.width = "100%";
        return;
      }
      resize.setPaneRef(el);
    },
    [maximized, resize.setPaneRef],
  );
  useLayoutEffect(() => {
    if (!maximized) setSidebarWidth(preferredWidth);
  }, [maximized, maxWidth, preferredWidth, setSidebarWidth]);
  const [tabOrder, setTabOrder] = useState<SidebarTab[]>(loadSidebarTabOrder);
  const [addPanelAnchor, setAddPanelAnchor] = useState<HTMLElement | null>(
    null,
  );
  const [newTab, setNewTab] = useState(false);
  const [pageRequest, setPageRequest] = useState<{url: string}>();
  const strip = useRef<HTMLDivElement>(null);
  const addPanelRef = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const [sessionMenu, setSessionMenu] = useState<{
    x: number;
    y: number;
    sessionId: string;
  } | null>(null);
  const [linkingSession, setLinkingSession] = useState<SessionSummary | null>(
    null,
  );
  const [reminderUntil, setReminderUntil] = useState<string[] | null>(null);
  const [selectedSessionIds, setSelectedSessionIds] = useState<Set<string>>(
    () => new Set(),
  );
  const contextSelectionRef = useRef(false);
  const selectionAnchorRef = useRef<string | null>(null);
  const [folderMenu, setFolderMenu] = useState<{
    x: number;
    y: number;
    folderId: string;
  } | null>(null);
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(
    null,
  );
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [sessionFolders, setSessionFolders] = useState<SessionFolder[]>(() =>
    loadSessionFolders(cwd),
  );
  const [pinnedSessionsCollapsed, setPinnedSessionsCollapsed] = useState(() =>
    loadPinnedSessionsCollapsed(cwd),
  );
  const [reminderSessionsCollapsed, setReminderSessionsCollapsed] = useState(
    () => loadReminderSessionsCollapsed(cwd),
  );
  const [sessionDrop, setSessionDrop] = useState<SessionListDropTarget | null>(
    null,
  );
  const nestChildThreads = useNestAgentCreatedThreads();
  const [collapsedChildParentIds, setCollapsedChildParentIds] = useState<
    ReadonlySet<string>
  >(loadCollapsedChildParentIds);
  const collapsedChildParentIdsRef = useRef(collapsedChildParentIds);
  collapsedChildParentIdsRef.current = collapsedChildParentIds;
  const toggleChildThreadsFold = useCallback((sessionId: string) => {
    const next = toggleChildThreadFold(
      collapsedChildParentIdsRef.current,
      sessionId,
    );
    collapsedChildParentIdsRef.current = next;
    setCollapsedChildParentIds(next);
    saveCollapsedChildParentIds(next);
  }, []);
  useEffect(() => {
    if (sessions.length === 0 && history.length === 0) return;
    const known = [
      ...sessions.map((session) => session.id),
      ...history.map((session) => session.id),
    ];
    const pruned = pruneChildThreadFolds(
      collapsedChildParentIdsRef.current,
      known,
    );
    if (pruned === collapsedChildParentIdsRef.current) return;
    collapsedChildParentIdsRef.current = pruned;
    setCollapsedChildParentIds(pruned);
    saveCollapsedChildParentIds(pruned);
  }, [sessions, history]);
  const pendingFolderSessionIds = useRef(new Set<string>());
  const busyIdsRef = useRef(busySessionIds);
  const focusedSessionIdRef = useRef(activeSessionId);
  const unseenFinishedLocalRef = useRef<Set<string>>(new Set());
  if (
    busyIdsRef.current !== busySessionIds ||
    focusedSessionIdRef.current !== activeSessionId
  ) {
    unseenFinishedLocalRef.current = nextUnseenFinishedSessions({
      previousBusyIds: busyIdsRef.current,
      busyIds: busySessionIds,
      previousUnseenIds: unseenFinishedLocalRef.current,
      focusedSessionId: activeSessionId,
    });
    busyIdsRef.current = busySessionIds;
    focusedSessionIdRef.current = activeSessionId;
  }
  const unseenFinishedIds =
    unseenFinishedIdsProp ?? unseenFinishedLocalRef.current;
  const worktreeFocus = useWorktreeFocus(cwd);
  const focusedWorktree = remoteProject ? undefined : worktreeFocus;
  useSyncExternalStore(subscribeVibes, vibesSnapshot);
  const reminderSessionIds = upcomingReminderSessionIds(reminders, now);
  const reminderIds = new Set(reminderSessionIds);
  const overdueReminderIds = dueReminderIds(reminders, now);
  const activeChats = projectChatEntries({
    path: cwd,
    sessions: projectSessions,
    folders: sessionFolders,
    filters: DEFAULT_SESSION_SIDEBAR_FILTERS,
    busyIds: listedBusySessionIds,
    approvalIds: listedApprovalSessionIds,
    doneIds: unseenFinishedIds,
    now,
    pinnedCollapsed: pinnedSessionsCollapsed,
    limit: Number.MAX_SAFE_INTEGER,
    reminders: {
      sessionIds: reminderSessionIds,
      collapsed: reminderSessionsCollapsed,
    },
    worktreeFocus: focusedWorktree,
    openSessions: remoteProject ? [] : openSessions,
    activeSessionId: activeListedSessionId,
    nestChildThreads,
    collapsedChildParentIds,
  });
  const sessionNavigationIds = sessionListNavigationIds(
    activeChats.entries,
    false,
  );
  const sessionNavigationKey = sessionNavigationIds.join("\0");
  useEffect(() => {
    onSessionNavigationOrder?.(sessionNavigationIds);
  }, [onSessionNavigationOrder, sessionNavigationKey]);
  useEffect(() => {
    const available = new Set(sessionNavigationIds);
    if (
      selectionAnchorRef.current &&
      !available.has(selectionAnchorRef.current)
    ) {
      selectionAnchorRef.current = null;
    }
    setSelectedSessionIds((current) =>
      pruneSessionSelection(current, available),
    );
  }, [cwd, sessionNavigationKey]);
  const generalChatActive =
    !!activeSessionId &&
    (needsChatWorkspace(cwd) || isOwnChatWorkspace(cwd, activeSessionId));
  const inProject = !generalChatActive && looksLikeProject(cwd);
  const visibleTabs = tabOrder;
  const launching = newTab || visibleTabs.length === 0;
  const prevTabRef = useRef(tab);
  useEffect(() => {
    if (prevTabRef.current === tab) return;
    prevTabRef.current = tab;
    setNewTab(false);
  }, [tab]);
  const activeTab: SidebarTab | null = launching ? null : visibleTabs.includes(tab)
    ? tab
    : (visibleTabs[0] ?? null);
  const onReorderTabs = (ids: SidebarTab[]) => {
    const reordered = new Set(ids);
    let index = 0;
    const next = tabOrder.map((itemId) =>
      reordered.has(itemId) ? ids[index++] : itemId,
    );
    setTabOrder(next);
    saveSidebarTabOrder(next);
  };
  const sortable = useAnimatedReorder(visibleTabs, onReorderTabs);
  const visibleFolderIds = activeChats.entries.flatMap((entry) =>
    entry.kind === "folder" ? [entry.folder.id] : [],
  );
  const folderSortable = useSortable(
    visibleFolderIds,
    (ids) => {
      setSessionFolders((current) => {
        const next = reorderSessionFolders(current, ids);
        if (next === current) return current;
        saveSessionFolders(cwd, next);
        return next;
      });
    },
    { axis: "y" },
  );
  const showProjectRail = Boolean(onSelectProject && onOpenProject);
  const railVisible = showProjectRail && (projectRailOpen || settingsOpen);
  const initialRailVisibleRef = useRef(railVisible);
  const [railMounted, setRailMounted] = useState(railVisible);
  if (railVisible && !railMounted) setRailMounted(true);
  const [railClosing, setRailClosing] = useState(false);
  const prevRailVisible = useRef(railVisible);
  if (prevRailVisible.current !== railVisible) {
    prevRailVisible.current = railVisible;
    const nextClosing = !railVisible && showProjectRail;
    if (railClosing !== nextClosing) setRailClosing(nextClosing);
  }
  const onRailCloseComplete = useCallback(() => setRailClosing(false), []);
  const compactRailVisible =
    compactProjectRail && showProjectRail && !railVisible && !railClosing;
  const showSidebarFooter = !projectRailOpen;
  const otherViewActive =
    searchActive ||
    hubsActive ||
    inboxActive ||
    notesActive ||
    canvasActive ||
    tasksActive ||
    boardActive ||
    automationsActive ||
    agentsActive ||
    pluginsActive ||
    usageActive ||
    settingsOpen;
  const railMonos = monos
    ? { ...monos, activeId: otherViewActive ? undefined : monos.activeId }
    : undefined;
  const highlightedSessionId =
    otherViewActive || monoViewActive ? undefined : activeListedSessionId;
  const sidebarAvailable = !otherViewActive && !monoViewActive;
  const sidebarVisible = open && sidebarAvailable;
  const [sidebarMounted, setSidebarMounted] = useState(sidebarVisible);
  if (sidebarVisible && !sidebarMounted) setSidebarMounted(true);
  const sidebarClosing =
    sidebarMounted && !sidebarVisible && !maximized;
  const sidebarRendered = sidebarVisible || sidebarClosing;
  const sidebarShellRef = useRef<HTMLDivElement>(null);
  const sidebarAnimation = useRef<Animation | null>(null);
  const sidebarContentAnimation = useRef<Animation | null>(null);
  const sidebarStartFrame = useRef(0);
  const sidebarTransitionEnd = useRef<(() => void) | null>(null);
  const wasSidebarVisible = useRef(sidebarVisible);

  const drawerMode = compactRailVisible && !open;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerRef = useRef<HTMLDivElement>(null);
  const drawerVisible = drawerMode && drawerOpen && sidebarAvailable;
  const [drawerMounted, setDrawerMounted] = useState(false);
  const drawerClosing =
    drawerMounted && !drawerVisible && drawerMode && sidebarAvailable;
  const drawerRendered = drawerVisible || drawerClosing;
  const drawerAnimation = useRef<Animation | null>(null);
  const drawerStartFrame = useRef(0);
  const drawerTransitionEnd = useRef<(() => void) | null>(null);
  const wasDrawerVisible = useRef(drawerVisible);
  const sidebarWidthRef = useRef(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const panelOpen = open || drawerVisible;
  const panesOpen = sidebarRendered || drawerRendered;
  const explorer = useRef<{ cwd: string; rootLabel?: string } | null>(null);
  if (inProject && panesOpen && activeTab === "files") {
    explorer.current = { cwd: gitRoot, rootLabel: explorerRootLabel };
  }
  const gitStatuses = useGitFileStatuses(
    gitRoot,
    inProject && panesOpen && activeTab === "files",
  );
  const changeStats = useProjectDiffStats(gitRoot, inProject && panesOpen);
  const projectFolders = useSyncExternalStore(
    subscribeProjectFolders,
    () => projectFoldersSnapshot(gitRoot),
    () => projectFoldersSnapshot(gitRoot),
  );

  useEffect(() => {
    if (!drawerMode || !sidebarAvailable) setDrawerOpen(false);
  }, [drawerMode, sidebarAvailable]);

  useEffect(() => {
    if (sidebarVisible) setSidebarMounted(true);
    else if (!sidebarClosing) setSidebarMounted(false);
  }, [sidebarVisible, sidebarClosing]);

  useEffect(() => {
    if (drawerVisible) setDrawerMounted(true);
    else if (!drawerClosing) setDrawerMounted(false);
  }, [drawerVisible, drawerClosing]);

  useLayoutEffect(() => {
    const shell = sidebarShellRef.current;
    if (!sidebarRendered || !shell || maximized) {
      if (sidebarStartFrame.current) {
        cancelAnimationFrame(sidebarStartFrame.current);
        sidebarStartFrame.current = 0;
      }
      const activeSidebar = sidebarAnimation.current;
      sidebarAnimation.current = null;
      activeSidebar?.cancel();
      const activeContent = sidebarContentAnimation.current;
      sidebarContentAnimation.current = null;
      activeContent?.cancel();
      sidebarTransitionEnd.current?.();
      sidebarTransitionEnd.current = null;
      wasSidebarVisible.current = sidebarVisible;
      if (!sidebarVisible) setSidebarMounted(false);
      return;
    }

    if (wasSidebarVisible.current === sidebarVisible) return;
    wasSidebarVisible.current = sidebarVisible;

    const inner =
      shell.firstElementChild instanceof HTMLElement
        ? shell.firstElementChild
        : null;
    const inFlight = sidebarAnimation.current;
    const fromWidth = inFlight ? shell.getBoundingClientRect().width : null;
    const fromOpacity =
      inFlight && inner
        ? Math.min(
            1,
            Math.max(
              0,
              Number.parseFloat(getComputedStyle(inner).opacity) || 0,
            ),
          )
        : null;
    if (sidebarStartFrame.current) {
      cancelAnimationFrame(sidebarStartFrame.current);
      sidebarStartFrame.current = 0;
    }
    sidebarAnimation.current = null;
    inFlight?.cancel();
    const previousContent = sidebarContentAnimation.current;
    sidebarContentAnimation.current = null;
    previousContent?.cancel();
    sidebarTransitionEnd.current?.();
    sidebarTransitionEnd.current = null;

    if (!canAnimateLayout(shell)) {
      if (sidebarClosing) setSidebarMounted(false);
      return;
    }

    const full = inner?.offsetWidth || sidebarWidth;
    const from = fromWidth ?? (sidebarClosing ? full : 0);
    const to = sidebarClosing ? 0 : full;
    const endTransition = beginLayoutTransition();
    sidebarTransitionEnd.current = endTransition;

    const timing = panelTiming(from, to, full, !sidebarClosing);
    const animation = shell.animate(
      [{ width: `${from}px` }, { width: `${to}px` }],
      timing,
    );
    let contentAnimation: Animation | null = null;
    if (canAnimateElement(inner)) {
      const startOpacity = fromOpacity ?? (sidebarClosing ? 1 : 0);
      contentAnimation = inner.animate(
        [
          { opacity: startOpacity, translate: `${-10 * (1 - startOpacity)}px 0` },
          { opacity: sidebarClosing ? 0 : 1, translate: sidebarClosing ? "-10px 0" : "0 0" },
        ],
        timing,
      );
      sidebarContentAnimation.current = contentAnimation;
    }
    sidebarAnimation.current = animation;
    if (
      typeof animation.pause === "function" &&
      typeof animation.play === "function"
    ) {
      animation.pause();
      contentAnimation?.pause?.();
      sidebarStartFrame.current = requestAnimationFrame(() => {
        sidebarStartFrame.current = 0;
        if (sidebarAnimation.current !== animation) return;
        animation.play();
        contentAnimation?.play?.();
      });
    }
    const finishSidebar = () => {
      if (sidebarAnimation.current !== animation) return;
      if (sidebarClosing) {
        setSidebarMounted(false);
      } else {
        sidebarAnimation.current = null;
        const content = sidebarContentAnimation.current;
        sidebarContentAnimation.current = null;
        content?.cancel();
        animation.cancel();
        sidebarTransitionEnd.current?.();
        sidebarTransitionEnd.current = null;
      }
    };
    animation.onfinish = finishSidebar;
    animation.oncancel = finishSidebar;
  }, [sidebarVisible, sidebarRendered, sidebarClosing, maximized]);

  useLayoutEffect(() => {
    const drawer = drawerRef.current;
    if (!drawerRendered || !drawer) {
      if (drawerStartFrame.current) {
        cancelAnimationFrame(drawerStartFrame.current);
        drawerStartFrame.current = 0;
      }
      const activeDrawer = drawerAnimation.current;
      drawerAnimation.current = null;
      activeDrawer?.cancel();
      drawerTransitionEnd.current?.();
      drawerTransitionEnd.current = null;
      wasDrawerVisible.current = drawerVisible;
      return;
    }
    if (wasDrawerVisible.current === drawerVisible) return;
    wasDrawerVisible.current = drawerVisible;
    const inner =
      drawer.firstElementChild instanceof HTMLElement
        ? drawer.firstElementChild
        : null;
    const full = inner?.offsetWidth || sidebarWidthRef.current;
    const inFlight = drawerAnimation.current;
    const from = inFlight
      ? drawer.getBoundingClientRect().width
      : drawerClosing
        ? full
        : 0;
    if (drawerStartFrame.current) {
      cancelAnimationFrame(drawerStartFrame.current);
      drawerStartFrame.current = 0;
    }
    drawerAnimation.current = null;
    inFlight?.cancel();
    drawerTransitionEnd.current?.();
    drawerTransitionEnd.current = null;

    if (!canAnimateElement(drawer)) {
      if (drawerClosing) setDrawerMounted(false);
      return;
    }
    const endTransition = beginLayoutTransition();
    drawerTransitionEnd.current = endTransition;
    const to = drawerClosing ? 0 : full;
    const animation = drawer.animate(
      [{ width: `${from}px` }, { width: `${to}px` }],
      panelTiming(from, to, full, !drawerClosing),
    );
    drawerAnimation.current = animation;
    if (
      typeof animation.pause === "function" &&
      typeof animation.play === "function"
    ) {
      animation.pause();
      drawerStartFrame.current = requestAnimationFrame(() => {
        drawerStartFrame.current = 0;
        if (drawerAnimation.current !== animation) return;
        animation.play();
      });
    }
    const finishDrawer = () => {
      if (drawerAnimation.current !== animation) return;
      if (drawerClosing) {
        setDrawerMounted(false);
      } else {
        drawerAnimation.current = null;
        animation.cancel();
        drawerTransitionEnd.current?.();
        drawerTransitionEnd.current = null;
      }
    };
    animation.onfinish = finishDrawer;
    animation.oncancel = finishDrawer;
  }, [drawerVisible, drawerRendered, drawerClosing]);

  useEffect(
    () => () => {
      if (sidebarStartFrame.current) cancelAnimationFrame(sidebarStartFrame.current);
      if (drawerStartFrame.current) cancelAnimationFrame(drawerStartFrame.current);
      const sidebarAnim = sidebarAnimation.current;
      sidebarAnimation.current = null;
      sidebarAnim?.cancel();
      const sidebarContentAnim = sidebarContentAnimation.current;
      sidebarContentAnimation.current = null;
      sidebarContentAnim?.cancel();
      sidebarTransitionEnd.current?.();
      sidebarTransitionEnd.current = null;
      const drawerAnim = drawerAnimation.current;
      drawerAnimation.current = null;
      drawerAnim?.cancel();
      drawerTransitionEnd.current?.();
      drawerTransitionEnd.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!drawerVisible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setDrawerOpen(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      const el = target instanceof Element ? target : null;
      if (drawerRef.current?.contains(el)) return;
      if (el?.closest("[data-compact-project-rail],[data-popover-side]")) {
        return;
      }
      setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [drawerVisible]);

  useEffect(() => {
    setSessionFolders(loadSessionFolders(cwd));
    setPinnedSessionsCollapsed(loadPinnedSessionsCollapsed(cwd));
    setReminderSessionsCollapsed(loadReminderSessionsCollapsed(cwd));
    setRenamingFolderId(null);
    setFolderMenu(null);
    setSessionDrop(null);
    pendingFolderSessionIds.current.clear();
  }, [cwd]);

  useEffect(
    () =>
      subscribeSessionFolders(cwd, () => {
        setSessionFolders(loadSessionFolders(cwd));
      }),
    [cwd],
  );

  useEffect(() => {
    if (pending || status === "error") return;
    if (remoteProject && !remote.loaded) return;
    const known = new Set(projectSessions.map((session) => session.id));
    const completedFolderSessions = new Map<string, string>();
    for (const session of remoteProject ? [] : openSessions)
      known.add(session.id);
    if (activeListedSessionId) known.add(activeListedSessionId);
    if (remoteProject && activeSessionId) known.add(activeSessionId);
    if (remoteProject) {
      for (const folder of sessionFolders) {
        for (const shellId of folder.sessionIds) {
          const hostId = remoteSessionFor(shellId);
          if (hostId && known.has(hostId))
            completedFolderSessions.set(shellId, hostId);
        }
      }
    }
    for (const id of pendingFolderSessionIds.current) {
      known.add(id);
      const hostId = remoteProject ? remoteSessionFor(id) : undefined;
      if (hostId && known.has(hostId)) {
        completedFolderSessions.set(id, hostId);
        pendingFolderSessionIds.current.delete(id);
        continue;
      }
      if (
        projectSessions.some((session) => session.id === id) ||
        openSessions.some((session) => session.id === id)
      ) {
        pendingFolderSessionIds.current.delete(id);
      }
    }
    setSessionFolders((current) => {
      const migrated = completedFolderSessions.size
        ? current.map((folder) => ({
            ...folder,
            sessionIds: folder.sessionIds.map(
              (id) => completedFolderSessions.get(id) ?? id,
            ),
          }))
        : current;
      const next = pruneSessionFolders(migrated, known);
      if (next === current) return current;
      saveSessionFolders(cwd, next);
      return next;
    });
  }, [
    activeListedSessionId,
    activeSessionId,
    cwd,
    openSessions,
    pending,
    projectSessions,
    remoteProject,
    remote.loaded,
    sessionFolders,
    status,
  ]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!sessionMenu && !folderMenu) return;
    const onScroll = () => {
      closeSessionMenu();
      setFolderMenu(null);
    };
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, [sessionMenu, folderMenu]);

  useEffect(() => {
    if (selectedSessionIds.size === 0) return;
    const clear = () => {
      selectionAnchorRef.current = null;
      contextSelectionRef.current = false;
      setSelectedSessionIds(new Set());
      setSessionMenu(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      clear();
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      const el = target instanceof Element ? target : null;
      if (el?.closest("[data-session-card],[data-popover-side]")) return;
      clear();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown);
    };
  }, [selectedSessionIds.size]);

  const commitSessionFolders = (next: SessionFolder[]) => {
    setSessionFolders(next);
    saveSessionFolders(cwd, next);
  };

  const onNewInFolder = (folderId: string) => {
    const sessionId = onNew?.();
    if (!sessionId) return;
    pendingFolderSessionIds.current.add(sessionId);
    setSessionFolders((current) => {
      const next = setFolderCollapsed(
        addSessionToFolder(current, folderId, sessionId),
        folderId,
        false,
      );
      saveSessionFolders(cwd, next);
      return next;
    });
  };

  const menuSessionIds = sessionMenu
    ? orderedSessionActionIds(
        sessionMenu.sessionId,
        selectedSessionIds,
        sessionNavigationIds,
      )
    : [];
  const sessionById = new Map<string, SessionSummary>();
  for (const session of projectSessions) sessionById.set(session.id, session);
  for (const session of openSessions) {
    if (!sessionById.has(session.id)) sessionById.set(session.id, session);
  }
  for (const session of history) {
    if (!sessionById.has(session.id)) sessionById.set(session.id, session);
  }
  const menuSessions = menuSessionIds.flatMap((sessionId) => {
    const session = sessionById.get(sessionId);
    return session ? [session] : [];
  });
  const menuSessionsInProject =
    menuSessionIds.length > 0 &&
    menuSessionIds.every((sessionId) => sessionById.has(sessionId)) &&
    menuSessionIds.every((sessionId) =>
      projectSessions.some((session) => session.id === sessionId),
    );
  const multipleMenuSessions = menuSessionIds.length > 1;
  const menuReminderTimes = [
    ...new Set(
      reminders
        .filter((reminder) => menuSessionIds.includes(reminder.sessionId))
        .map((reminder) => reminder.dueAt),
    ),
  ];
  const allMenuSessionsPinned =
    menuSessions.length > 0 && menuSessions.every((session) => session.pinned);
  const allMenuSessionsArchived =
    menuSessions.length > 0 &&
    menuSessions.every((session) => session.archived);
  const menuSessionFolder =
    menuSessionIds.length === 1
      ? folderContaining(sessionFolders, menuSessionIds[0])
      : undefined;
  const anyMenuSessionFoldered = menuSessionIds.some((sessionId) =>
    sessionFolders.some((folder) => folder.sessionIds.includes(sessionId)),
  );
  const canRemoveMenuSessionsFromFolders = multipleMenuSessions
    ? anyMenuSessionFoldered
    : !!menuSessionFolder;
  const menuFolder = folderMenu
    ? sessionFolders.find((folder) => folder.id === folderMenu.folderId)
    : undefined;
  const folderMenuItems: ExplorerMenuItem[] = [
    { kind: "item", id: "rename", label: "Rename", shortcut: "F2" },
    { kind: "sep" },
    { kind: "item", id: "ungroup", label: "Ungroup" },
  ];
  const sessionMenuItems: ExplorerMenuItem[] = [
    ...(onCancelReminders && menuReminderTimes.length > 0
      ? [
          {
            kind: "item" as const,
            id: "reminder:cancel",
            label: "Cancel reminder",
            description:
              menuReminderTimes.length === 1
                ? formatReminderTime(menuReminderTimes[0])
                : "Multiple reminder times",
          },
          { kind: "sep" as const },
        ]
      : []),
    ...(onPinSession || onPinSessions
      ? [
          {
            kind: "item" as const,
            id: "pin",
            label: allMenuSessionsPinned ? "Unpin" : "Pin",
          },
        ]
      : []),
    ...(!multipleMenuSessions && onRenameSession
      ? [
          {
            kind: "item" as const,
            id: "rename",
            label: "Rename",
            shortcut: "F2",
          },
        ]
      : []),
    ...(!multipleMenuSessions
      ? [
          {
            kind: "item" as const,
            id: "copy-session-id",
            label: "Copy session ID",
            submenu: [
              {
                kind: "item" as const,
                id: "copy-harness-session-id",
                label: "Harness session ID",
                disabled: !menuSessions[0]?.providerSessionId,
              },
              {
                kind: "item" as const,
                id: "copy-vibegrid-session-id",
                label: "VibeGrid session ID",
              },
            ],
          },
        ]
      : []),
    ...(!multipleMenuSessions && onExportSession
      ? [
          {
            kind: "item" as const,
            id: "export-thread",
            label: "Export thread…",
            disabled: busySessionIds.has(sessionMenu?.sessionId ?? ""),
          },
        ]
      : []),
    ...(!multipleMenuSessions && onSetSessionLinkedWorkItem
      ? [
          {
            kind: "item" as const,
            id: "link-work-item",
            label: menuSessions[0]?.linkedWorkItem
              ? "Edit GitHub issue or PR link…"
              : "Link GitHub issue or PR…",
          },
        ]
      : []),
    {
      kind: "item",
      id: "reminder",
      label: "Remind me",
      disabled: !onSetReminders,
      submenu: sessionReminderPresets(),
    },
    { kind: "sep" as const },
    ...(menuSessionsInProject
      ? [
          {
            kind: "item" as const,
            id: "folder-new",
            label: "New folder",
          },
          ...(sessionFolders.length > 0 ? [{ kind: "sep" as const }] : []),
          ...sessionFolders.map((folder) => ({
            kind: "item" as const,
            id: `folder-add:${folder.id}`,
            label: `Add to ${folder.name}`,
            checked:
              menuSessionIds.length > 0 &&
              menuSessionIds.every((sessionId) =>
                folder.sessionIds.includes(sessionId),
              ),
          })),
        ]
      : []),
    ...(canRemoveMenuSessionsFromFolders
      ? [
          {
            kind: "item" as const,
            id: "folder-remove",
            label: multipleMenuSessions
              ? "Remove from folders"
              : "Remove from folder",
          },
        ]
      : []),
    ...(onArchiveSession ||
    onArchiveSessions ||
    onDeleteSession ||
    onDeleteSessions
      ? [
          { kind: "sep" as const },
          ...(onArchiveSession || onArchiveSessions
            ? [
                {
                  kind: "item" as const,
                  id: "archive",
                  label: allMenuSessionsArchived ? "Unarchive" : "Archive",
                },
              ]
            : []),
          ...(onDeleteSession || onDeleteSessions
            ? [
                {
                  kind: "item" as const,
                  id: "delete",
                  label: "Delete",
                  shortcut: "⌫",
                  danger: true,
                },
              ]
            : []),
        ]
      : []),
  ];

  const onSessionContextMenu = (
    sessionId: string,
    e: ReactMouseEvent<HTMLDivElement>,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    contextSelectionRef.current = !selectedSessionIds.has(sessionId);
    if (contextSelectionRef.current) {
      setSelectedSessionIds(new Set([sessionId]));
    }
    setFolderMenu(null);
    setSessionMenu({ x: e.clientX, y: e.clientY, sessionId });
  };

  const closeSessionMenu = () => {
    setSessionMenu(null);
    if (!contextSelectionRef.current) return;
    contextSelectionRef.current = false;
    selectionAnchorRef.current = null;
    setSelectedSessionIds(new Set());
  };

  const onFolderContextMenu = (
    folderId: string,
    e: ReactMouseEvent<HTMLButtonElement>,
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setSessionMenu(null);
    setFolderMenu({ x: e.clientX, y: e.clientY, folderId });
  };

  const setReminderFor = (sessionIds: readonly string[], dueAt: number) => {
    setReminderSessionsCollapsed(false);
    saveReminderSessionsCollapsed(cwd, false);
    onSetReminders?.(sessionIds, dueAt);
  };

  const onSessionMenuPick = (id: string) => {
    if (!sessionMenu) return;
    const sessionId = sessionMenu.sessionId;
    const sessionIds = menuSessionIds;
    const providerSessionId = menuSessions[0]?.providerSessionId;
    const archived = allMenuSessionsArchived;
    const pinned = allMenuSessionsPinned;
    closeSessionMenu();
    if (id === "reminder:cancel") {
      onCancelReminders?.(sessionIds);
      return;
    }
    if (id === "reminder:custom") {
      setReminderUntil([...sessionIds]);
      return;
    }
    if (id.startsWith("reminder:")) {
      const dueAt = reminderTime(id);
      if (dueAt != null) setReminderFor(sessionIds, dueAt);
      return;
    }
    if (id === "pin") {
      if (sessionIds.length > 1 && onPinSessions) {
        onPinSessions(sessionIds, !pinned);
      } else {
        for (const id of sessionIds) onPinSession?.(id, !pinned);
      }
      return;
    }
    if (id === "rename") {
      setRenamingSessionId(sessionId);
      return;
    }
    if (id === "export-thread") {
      onExportSession?.(sessionId);
      return;
    }
    if (id === "copy-harness-session-id" || id === "copy-vibegrid-session-id") {
      const value =
        id === "copy-harness-session-id" ? providerSessionId : sessionId;
      if (value) {
        void copyText(value).catch((error) => {
          console.error("Failed to copy session ID:", error);
        });
      }
      return;
    }
    if (id === "link-work-item") {
      setLinkingSession(menuSessions[0] ?? null);
      return;
    }
    if (id === "folder-new") {
      const { folders, id: createdId } = createFolderWithSessions(
        sessionFolders,
        sessionIds,
      );
      if (!createdId) return;
      commitSessionFolders(folders);
      setRenamingFolderId(createdId);
      return;
    }
    if (id.startsWith("folder-add:")) {
      const folderId = id.slice("folder-add:".length);
      const folders = sessionIds.reduce(
        (current, id) => addSessionToFolder(current, folderId, id),
        sessionFolders,
      );
      commitSessionFolders(setFolderCollapsed(folders, folderId, false));
      return;
    }
    if (id === "folder-remove") {
      commitSessionFolders(
        sessionIds.reduce(
          (current, id) => removeSessionFromFolder(current, id),
          sessionFolders,
        ),
      );
      return;
    }
    if (id === "archive") {
      if (sessionIds.length > 1 && onArchiveSessions) {
        onArchiveSessions(sessionIds, !archived);
      } else {
        for (const id of sessionIds) onArchiveSession?.(id, !archived);
      }
      return;
    }
    if (id === "delete") {
      if (sessionIds.length > 1 && onDeleteSessions) {
        onDeleteSessions(sessionIds);
      } else {
        for (const id of sessionIds) onDeleteSession?.(id);
      }
    }
  };

  const onFolderMenuPick = (id: string) => {
    if (!folderMenu) return;
    const folderId = folderMenu.folderId;
    setFolderMenu(null);
    if (id === "rename") {
      setRenamingFolderId(folderId);
      return;
    }
    if (id === "ungroup") {
      commitSessionFolders(dissolveFolder(sessionFolders, folderId));
    }
  };

  const onFolderColorChange = (colorIndex: number | null) => {
    if (!folderMenu) return;
    commitSessionFolders(
      setFolderColor(sessionFolders, folderMenu.folderId, colorIndex),
    );
  };

  const onFolderCustomColorChange = (color: string) => {
    if (!folderMenu) return;
    commitSessionFolders(
      setFolderCustomColor(sessionFolders, folderMenu.folderId, color),
    );
  };

  const onSessionListDrop = (
    draggedId: string,
    target: SessionListDropTarget,
  ) => {
    const { folders, createdId } = applySessionListDrop(
      sessionFolders,
      draggedId,
      target,
    );
    if (folders === sessionFolders) return;
    commitSessionFolders(folders);
    if (createdId) setRenamingFolderId(createdId);
  };

  const isSessionDrop = (kind: "folder" | "session", id: string) =>
    sessionDrop?.kind === kind && sessionDrop.id === id;

  const onSessionCardSelect = (
    sessionId: string,
    event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
    renderedIds?: readonly string[],
  ) => {
    contextSelectionRef.current = false;
    setSessionMenu(null);
    if (event.shiftKey) {
      const visibleIds =
        renderedIds ?? sessionListNavigationIds(activeChats.entries, false);
      if (
        selectionAnchorRef.current &&
        !visibleIds.includes(selectionAnchorRef.current)
      ) {
        selectionAnchorRef.current = null;
      }
      const anchor =
        selectionAnchorRef.current ?? activeListedSessionId ?? sessionId;
      const start = visibleIds.indexOf(anchor);
      const end = visibleIds.indexOf(sessionId);
      const range =
        start < 0 || end < 0
          ? [sessionId]
          : visibleIds.slice(Math.min(start, end), Math.max(start, end) + 1);
      selectionAnchorRef.current = start < 0 ? sessionId : anchor;
      setSelectedSessionIds(
        (current) =>
          new Set(
            event.ctrlKey || event.metaKey ? [...current, ...range] : range,
          ),
      );
      return;
    }
    selectionAnchorRef.current = sessionId;
    if (event.ctrlKey || event.metaKey) {
      const next = toggleSessionSelection(selectedSessionIds, sessionId);
      if (next.size === 0) selectionAnchorRef.current = null;
      setSelectedSessionIds(next);
      return;
    }
    setSelectedSessionIds(new Set());
    setDrawerOpen(false);
    onSelectSession(sessionId);
  };

  const cardHandlers = useRef({
    onSessionCardSelect,
    onOpenInboxItem,
    onPrefetchSession,
    onPlaceSessionOnPane,
    onSessionListDrop,
    onSessionContextMenu,
    onArchiveSession,
    setRenamingSessionId,
    onDeleteSession,
  });
  cardHandlers.current = {
    onSessionCardSelect,
    onOpenInboxItem,
    onPrefetchSession,
    onPlaceSessionOnPane,
    onSessionListDrop,
    onSessionContextMenu,
    onArchiveSession,
    setRenamingSessionId,
    onDeleteSession,
  };
  const cardActions = useMemo(
    () => ({
      select: (
        sessionId: string,
        event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
        renderedIds?: readonly string[],
      ) =>
        cardHandlers.current.onSessionCardSelect(sessionId, event, renderedIds),
      openWorkItem: (item: LinkedWorkItem, sessionId: string) =>
        cardHandlers.current.onOpenInboxItem?.(item, sessionId),
      prefetch: (sessionId: string) =>
        cardHandlers.current.onPrefetchSession?.(sessionId),
      placeOnPane: (sessionId: string, targetId: string, edge: PaneEdge) =>
        cardHandlers.current.onPlaceSessionOnPane?.(sessionId, targetId, edge),
      listDrop: (draggedId: string, target: SessionListDropTarget) =>
        cardHandlers.current.onSessionListDrop(draggedId, target),
      contextMenu: (sessionId: string, e: ReactMouseEvent<HTMLDivElement>) =>
        cardHandlers.current.onSessionContextMenu(sessionId, e),
      archive: (sessionId: string, archived: boolean) =>
        cardHandlers.current.onArchiveSession?.(sessionId, archived),
      rename: (sessionId: string) =>
        cardHandlers.current.setRenamingSessionId(sessionId),
      delete: (sessionId: string) =>
        cardHandlers.current.onDeleteSession?.(sessionId),
    }),
    [],
  );

  const sessionInsertMotion = useRef<SessionInsertMotion>({
    cwd: "",
    seen: new Set(),
  });
  useLayoutEffect(() => {
    const motion = sessionInsertMotion.current;
    motion.cwd = cwd;
    for (const session of projectSessions) motion.seen.add(session.id);
  });

  const renderSessionRow = (
    session: SessionSummary,
    compact = false,
    {
      nested = false,
      startedCount = 0,
      startedOpen = false,
      startedInView = false,
      nesting,
      childThreadsTone,
      onToggleChildThreads,
      path = cwd,
      navigationIds,
    }: {
      nested?: boolean;
      startedCount?: number;
      startedOpen?: boolean;
      startedInView?: boolean;
      nesting?: ChildThreadsNesting;
      childThreadsTone?: ChildThreadsTone;
      onToggleChildThreads?: (sessionId: string) => void;
      path?: string;
      navigationIds?: readonly string[];
    } = {},
  ) => {
    const activeProject = sameProjectPath(path, cwd);
    const rename = activeProject ? onRenameSession : onRenameLocalSession;
    const isActive = activeProject && session.id === highlightedSessionId;
    if (renamingSessionId === session.id && rename) {
      return (
        <SessionRenameRow
          session={session}
          isActive={isActive}
          needsApproval={(activeProject
            ? listedApprovalSessionIds
            : approvalSessionIds
          ).has(session.id)}
          onCommit={(title) => {
            rename(session.id, title);
            setRenamingSessionId(null);
          }}
          onCancel={() => setRenamingSessionId(null)}
        />
      );
    }
    return (
      <SessionCard
        session={session}
        isActive={isActive}
        isSelected={activeProject && selectedSessionIds.has(session.id)}
        busy={(activeProject ? listedBusySessionIds : busySessionIds).has(
          session.id,
        )}
        done={unseenFinishedIds.has(session.id)}
        linkedUpdate={linkedSessionUpdateIds.has(session.id)}
        reminderOverdue={overdueReminderIds.has(session.id)}
        needsApproval={(activeProject
          ? listedApprovalSessionIds
          : approvalSessionIds
        ).has(session.id)}
        dropTarget={activeProject && isSessionDrop("session", session.id)}
        splitDisabled={activeProject && remoteProject}
        compact={compact}
        dense
        nested={nested}
        startedCount={startedCount}
        startedOpen={startedOpen}
        startedInView={startedInView}
        nesting={nesting}
        childThreadsTone={childThreadsTone}
        onToggleChildThreads={onToggleChildThreads}
        now={now}
        onSelect={
          activeProject
            ? (sessionId, event) =>
                cardActions.select(sessionId, event, navigationIds)
            : () => onOpenAnySession?.(session.id)
        }
        onOpenWorkItem={
          activeProject && onOpenInboxItem && !remoteProject
            ? cardActions.openWorkItem
            : undefined
        }
        onPrefetch={
          activeProject
            ? onPrefetchSession
              ? cardActions.prefetch
              : undefined
            : onPrefetchLocalSession
              ? (sessionId) => onPrefetchLocalSession(sessionId)
              : undefined
        }
        onPlaceOnPane={
          activeProject && onPlaceSessionOnPane
            ? cardActions.placeOnPane
            : undefined
        }
        onListDrop={
          activeProject && !reminderIds.has(session.id)
            ? cardActions.listDrop
            : undefined
        }
        onListDropTargetChange={activeProject ? setSessionDrop : undefined}
        onContextMenu={cardActions.contextMenu}
        onArchive={
          activeProject
            ? onArchiveSession
              ? cardActions.archive
              : undefined
            : onArchiveLocalSession
              ? (sessionId, archived) =>
                  onArchiveLocalSession(sessionId, archived)
              : undefined
        }
        onRename={rename ? cardActions.rename : undefined}
        onDelete={
          activeProject
            ? onDeleteSession
              ? cardActions.delete
              : undefined
            : onDeleteLocalSession
              ? (sessionId) => onDeleteLocalSession(sessionId)
              : undefined
        }
      />
    );
  };

  const renderProjectChats = (path: string, model: ProjectChatsModel) => {
    const isActive = sameProjectPath(path, cwd);
    if (!model.loading && !model.error && !model.hasSessions) {
      if (!isActive) return null;
      if (onNew && !(remoteProject && !remote.machine)) {
        return (
          <button type="button" onClick={() => onNew()}
            className="mx-3 flex min-h-7 items-center gap-2 rounded-md px-2 text-ui-sm text-content-muted hover:bg-content/5 hover:text-content">
            <span aria-hidden>+</span> Start a session
          </button>
        );
      }
    }
    const navigationIds = sessionListNavigationIds(model.entries, false);
    return (
      <ProjectChatEntries
        path={path}
        model={model}
        active={isActive}
        activeSessionId={isActive ? highlightedSessionId : undefined}
        selectedSessionIds={isActive ? selectedSessionIds : EMPTY_SESSION_IDS}
        busyIds={isActive ? listedBusySessionIds : busySessionIds}
        approvalIds={isActive ? listedApprovalSessionIds : approvalSessionIds}
        doneIds={unseenFinishedIds}
        motion={sessionInsertMotion}
        renamingFolderId={isActive ? renamingFolderId : null}
        folderSortable={isActive ? folderSortable : null}
        dropTargetAt={isActive ? isSessionDrop : NO_SESSION_DROP}
        canCreateInFolder={isActive && !!onNew}
        remoteDisconnected={isActive && remoteProject && !remote.machine}
        onNewInFolder={isActive ? onNewInFolder : undefined}
        onFolderContextMenu={isActive ? onFolderContextMenu : undefined}
        onRenameFolder={setRenamingFolderId}
        onCancelFolderRename={() => setRenamingFolderId(null)}
        onCommitFolderRename={(folderId, name) => {
          model.onChangeFolders(renameFolder(model.folders, folderId, name));
          setRenamingFolderId(null);
        }}
        onToggleFolder={(folderId) => {
          const folder = model.folders.find((entry) => entry.id === folderId);
          if (!folder) return;
          model.onChangeFolders(
            setFolderCollapsed(model.folders, folderId, !folder.collapsed),
          );
        }}
        onToggleChildThreads={toggleChildThreadsFold}
        renderSession={(session, compact, options) =>
          renderSessionRow(session, compact, {
            ...options,
            path,
            navigationIds,
          })
        }
      />
    );
  };

  useEffect(() => {
    const row = strip.current;
    const selected = row?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (row && selected && row.scrollWidth > row.clientWidth) {
      selected.scrollIntoView({block: "nearest", inline: "nearest"});
    }
  }, [activeTab, launching, visibleTabs.length]);

  const onTabPick = (itemId: SidebarTab) => {
    setNewTab(false);
    onTabChange(itemId);
  };

  const onCompactTabPick = (itemId: SidebarTab) => {
    if (drawerMode) {
      setDrawerOpen(!(drawerVisible && tab === itemId));
    }
    onTabPick(itemId);
  };

  const changeAdditions = changeStats?.additions ?? 0;
  const changeDeletions = changeStats?.deletions ?? 0;
  const hasChanges = (changeStats?.files ?? 0) > 0;
  const canSideChats = Boolean(activeSessionId);
  const launcherItems = ALL_TABS.filter((itemId) => {
    if (itemId === "sidechats") return canSideChats;
    if (itemId === "background") return false;
    return true;
  });
  const hasChangeStats = changeAdditions > 0 || changeDeletions > 0;
  const changesLabel = hasChangeStats
    ? [
        "Changes",
        changeAdditions > 0 ? `+${changeAdditions}` : "",
        changeDeletions > 0 ? `-${changeDeletions}` : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "Changes";

  const openTab = (itemId: SidebarTab) => {
    if (!tabOrder.includes(itemId)) {
      const next = [...tabOrder, itemId];
      setTabOrder(next);
      saveSidebarTabOrder(next);
    }
    onTabPick(itemId);
  };

  const closeTab = (itemId: SidebarTab) => {
    if (itemId === "browser") setPageRequest(undefined);
    const index = tabOrder.indexOf(itemId);
    if (index < 0) return;
    const next = tabOrder.filter((id) => id !== itemId);
    setTabOrder(next);
    saveSidebarTabOrder(next);
    if (activeTab !== itemId) return;
    const fallback = next[Math.min(index, next.length - 1)];
    if (fallback) onTabChange(fallback);
    else setNewTab(true);
  };

  const openTabRef = useRef(openTab);
  openTabRef.current = openTab;
  useEffect(() => {
    const onOpenDockTab = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: string }>).detail;
      if (detail?.tab === "background" || detail?.tab === "changes") {
        openTabRef.current(detail.tab);
      }
    };
    window.addEventListener(OPEN_DOCK_TAB_EVENT, onOpenDockTab);
    return () => window.removeEventListener(OPEN_DOCK_TAB_EVENT, onOpenDockTab);
  }, []);

  useEffect(() => {
    if (filesSearchOpen) openTabRef.current("files");
  }, [filesSearchOpen, searchFocusToken]);
  useEffect(() => {
    if (tab === "changes" && (selectedDiffPath || selectedCommitSha))
      openTabRef.current("changes");
  }, [tab, selectedDiffPath, selectedCommitSha]);

  const workspaceTabItems = visibleTabs.map((itemId) => {
    const active = activeTab === itemId;
    const TabIcon = COMPACT_TAB_ICONS[itemId];
    const isChangesTab = itemId === "changes";
    return (
      <div
        key={itemId}
        data-active={active || undefined}
        ref={(el) => sortable.setItemRef(itemId, el)}
        data-tour={
          isChangesTab
            ? "changes"
            : itemId === "browser"
              ? "browser"
              : undefined
        }
        className="reorder-item workspace-tab relative flex min-w-0 flex-1 touch-none items-stretch"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          sortable.onItemPointerDown(itemId, event);
        }}
      >
        <button
          type="button"
          role="tab"
          id={`workspace-tab-${itemId}`}
          aria-selected={active}
          aria-label={isChangesTab ? changesLabel : undefined}
          data-tauri-drag-region="false"
          onClick={() => {
            if (sortable.consumeClick()) return;
            onTabPick(itemId);
          }}
          className={`flex h-7 min-w-0 flex-1 items-center self-center rounded-lg pl-2.5 pr-6 text-ui-sm leading-none ${
            active ? "bg-selection text-content" : "text-content-muted"
          }`}
        >
          {visibleTabs.length <= 2 ? (
            <TabIcon className="mr-1.5 size-3.5 shrink-0" />
          ) : null}
          {isChangesTab && hasChangeStats ? (
            <DiffStat additions={changeAdditions} deletions={changeDeletions} />
          ) : (
            <span className="block truncate leading-label">
              {TAB_LABELS[itemId]}
            </span>
          )}
        </button>
        <button
          type="button"
          aria-label={`Close ${TAB_LABELS[itemId]} tab`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            closeTab(itemId);
          }}
          className="absolute right-0.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded-sm text-content/55 hover:bg-content/10 hover:text-content"
        >
          <X className="size-3" strokeWidth={1.75} />
        </button>
      </div>
    );
  });

  const addPanelMenuItems: ExplorerMenuItem[] = launcherItems.map((itemId) => ({
    kind: "item",
    id: itemId,
    label: TAB_LABELS[itemId],
    disabled: !launching && tabOrder.includes(itemId),
  }));

  if (inProject && onGoToFile)
    addPanelMenuItems.push({
      kind: "item",
      id: "go-file",
      label: "Go to File",
    });
  if (onNew)
    addPanelMenuItems.push({
      kind: "item",
      id: "new-session",
      label: "New session",
    });

  const dismissLauncher = visibleTabs.length
    ? () => setNewTab(false)
    : onToggleSessionSidebar;
  const workspaceTabRow = (
    <div
      className="dock-bar flex h-9 shrink-0 items-center gap-1 px-1.5"
      data-tauri-drag-region="deep"
    >
      <div
        ref={strip}
        role="tablist"
        aria-label={compactRailVisible ? "Workspace tabs" : "Workspace"}
        className="dock-strip flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        data-tauri-drag-region="false"
      >
        {workspaceTabItems}
        {launching && (
          <div
            className="workspace-tab relative flex min-w-0 flex-1 items-center rounded-lg bg-content/8"
            data-active
          >
            <button
              type="button"
              role="tab"
              aria-selected="true"
              id="workspace-new-tab"
              onClick={() =>
                strip.current
                  ?.closest("aside")
                  ?.querySelector<HTMLInputElement>(
                    "[data-workspace-launcher] input",
                  )
                  ?.focus()
              }
              className="flex h-7 min-w-0 flex-1 items-center gap-1.5 pl-2.5 pr-6 text-ui"
            >
              <Plus className="size-4 shrink-0" />
              <span className="truncate">New tab</span>
            </button>
            {dismissLauncher && (
              <button
                type="button"
                aria-label="Close new tab"
                onClick={dismissLauncher}
                className="absolute right-1 grid size-5 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
      <div
        className="flex shrink-0 items-center gap-0.5"
        data-tauri-drag-region="false"
      >
        {!launching && (
          <IconButton label="New workspace tab" onClick={() => setNewTab(true)}>
            <Plus className="size-4" />
          </IconButton>
        )}
        {!launching && (
          <span ref={addPanelRef} className="flex">
            <IconButton
              label="Add panel"
              onClick={() => setAddPanelAnchor(addPanelRef.current)}
            >
              <MoreHorizontal className="size-4" />
            </IconButton>
          </span>
        )}
        <div className="dock-worktree empty:hidden">
          {inProject && !remoteProject && cwd && cwd !== "~" ? (
            <SidebarWorktreeSwitcher
              worktrees
              cwd={cwd}
              tabStats={worktreeTabStats}
              onSelect={onSelectWorkspace}
              pending={workspaceSwitchPending}
              switchError={workspaceSwitchError}
            />
          ) : null}
        </div>
        {panelHost && onToggleMaximized ? (
          <IconButton
            label={
              maximized ? "Restore Workspace Panel" : "Maximize Workspace Panel"
            }
            onClick={onToggleMaximized}
          >
            {maximized ? (
              <Minimize2 className="size-3.5" strokeWidth={1.75} />
            ) : (
              <Maximize2 className="size-3.5" strokeWidth={1.75} />
            )}
          </IconButton>
        ) : null}
        {!onToggleSessionSidebar ? null : (
          <span data-session-sidebar-toggle className="flex">
            <button
              type="button"
              className="return-to-chat rounded-md px-2 text-ui-sm hover:bg-content/10"
              onClick={onToggleSessionSidebar}
            >
              Back to chat
            </button>
            <IconButton
              label={`Toggle Session Sidebar (${MOD}${SHIFT}B)`}
              active
              expanded
              controls="workspace-panel"
              onClick={onToggleSessionSidebar}
            >
              <PanelRightToggle className="size-3.5" strokeWidth={1.75} />
            </IconButton>
          </span>
        )}
      </div>
    </div>
  );

  const quickTools: SidebarTab[] = [
    canSideChats ? "sidechats" : "files",
    "changes",
    "terminal",
    "browser",
  ];
  const emptyLauncher = (
    <WorkspaceLauncher
      key={gitRoot}
      cwd={inProject ? gitRoot : undefined}
      focus={newTab}
      onDismiss={dismissLauncher}
      onMore={setAddPanelAnchor}
      onOpenProject={onOpenProject}
      onPage={(url) => {
        if (!remoteBrowserOwner) setPageRequest({ url });
        openTab("browser");
      }}
      onOpenFile={(...args) => {
        if (maximized) onToggleMaximized?.();
        onOpenFile(...args);
      }}
    >
      {quickTools.map((itemId) => {
        const Glyph = COMPACT_TAB_ICONS[itemId];
        return (
          <button
            key={itemId}
            type="button"
            data-open-panel={itemId}
            data-tour={itemId === "browser" ? "browser" : undefined}
            onClick={() => openTab(itemId)}
            className="flex min-w-0 flex-col items-start justify-between rounded-2xl bg-content/6 text-left text-ui text-content motion-safe:transition-colors hover:bg-content/12 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Glyph className="size-4 shrink-0" strokeWidth={1.75} />
            {LAUNCHER_LABELS[itemId]}
          </button>
        );
      })}
    </WorkspaceLauncher>
  );

  const noProjectPane = (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center">
      <p className="text-ui-sm text-content-muted">No project folder</p>
      {onOpenProject ? (
        <button
          type="button"
          onClick={onOpenProject}
          className="rounded-lg bg-content/6 px-3 py-1.5 text-ui-sm font-medium text-content hover:bg-content/10"
        >
          Choose a project
        </button>
      ) : null}
    </div>
  );

  const filesPane = (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-hidden ${
        activeTab === "files" ? "" : "hidden"
      }`}
    >
      {filesSearchOpen ? (
        <ProjectSearch
          cwd={gitRoot}
          focusToken={searchFocusToken}
          onOpenFile={onOpenFile}
          onClose={() => onFilesSearchOpenChange(false)}
        />
      ) : inProject && cwd && cwd !== "~" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {explorer.current ? (
            <FileTree
              key={explorer.current.cwd}
              cwd={explorer.current.cwd}
              rootLabel={explorer.current.rootLabel}
              onOpenFile={onOpenFile}
              onOpenTerminal={remoteProject ? undefined : onOpenTerminal}
              onFileMoved={onFileMoved}
              onFileDeleted={onFileDeleted}
              onSearch={onOpenFilesSearch}
              gitStatuses={gitStatuses}
              additionalFolders={projectFolders}
            />
          ) : null}
        </div>
      ) : (
        noProjectPane
      )}
    </div>
  );
  const reviewPane =
    activeTab === "review" ? (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {inProject ? (
          <WorkingTreeDiffSurface cwd={gitRoot} visible={panesOpen} />
        ) : (
          noProjectPane
        )}
      </div>
    ) : null;
  const changesPane =
    activeTab === "changes" ? (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {inProject ? (
          <SourceControl
            cwd={gitRoot}
            enabled={panesOpen}
            textHarness={textHarness}
            selectedPath={selectedDiffPath}
            selectedKind={selectedDiffKind}
            selectedSha={selectedCommitSha}
            onOpenFile={
              onOpenDiff ??
              ((path) => onOpenFile(path, undefined, { exact: true }))
            }
            onOpenAllChanges={onOpenAllChanges ?? (() => {})}
            onOpenCommit={onOpenCommit ?? (() => {})}
          />
        ) : (
          noProjectPane
        )}
      </div>
    ) : null;
  const terminalPane = visibleTabs.includes("terminal") ? (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-hidden ${
        activeTab === "terminal" ? "" : "hidden"
      }`}
    >
      <DockTerminalPane
        projectPath={cwd || gitRoot || "~"}
        visible={panesOpen && activeTab === "terminal"}
        onClosePane={() => closeTab("terminal")}
      />
    </div>
  ) : null;
  const [browserVisited, setBrowserVisited] = useState(false);
  const browserOpen = visibleTabs.includes("browser");
  useEffect(() => {
    if (!browserOpen) setBrowserVisited(false);
    else if (activeTab === "browser") setBrowserVisited(true);
  }, [browserOpen, activeTab]);
  const browserPane = browserOpen && (browserVisited || activeTab === "browser") ? (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-hidden ${
        activeTab === "browser" ? "" : "hidden"
      }`}
    >
      {remoteBrowserOwner ? (
        <div
          role="status"
          className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-ui text-content-muted"
        >
          {REMOTE_BROWSER_EXPLANATION}
        </div>
      ) : (
        <DockBrowserPane
          // EXTERNAL(Tauri): Native child webviews render in an OS layer above DOM popovers, so
          // the browser pane must be hidden while an overlapping menu is open.
          visible={panesOpen && activeTab === "browser" && !addPanelAnchor}
          pageRequest={pageRequest}
          ownerSessionId={activeSessionId}
          onClosePane={() => closeTab("browser")}
        />
      )}
    </div>
  ) : null;
  const backgroundPane = visibleTabs.includes("background") ? (
    <div
      className={`flex min-h-0 flex-1 flex-col overflow-hidden ${
        activeTab === "background" ? "" : "hidden"
      }`}
    >
      <DockBackgroundTasksPane
        session={activeSession ?? undefined}
        visible={panesOpen && activeTab === "background"}
        onClosePane={() => closeTab("background")}
      />
    </div>
  ) : null;
  const sideChats = activeSession
    ? sessionBtwThreads(activeSession.blocks ?? [])
    : [];
  const sidechatsPane =
    activeTab === "sidechats" ? (
      <div
        data-sidechats-pane
        className="flex min-h-0 flex-1 flex-col overflow-hidden overflow-y-auto p-2"
      >
        {sideChats.length === 0 ? (
          <p className="px-2 py-1 text-ui-sm text-content-muted">
            No side chats yet
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {sideChats.map(({ thread }) => {
              const question = thread.messages.find(
                (message) => message.role === "user",
              )?.text;
              const title =
                question?.trim().split("\n")[0]?.trim() || "Side chat";
              return (
                <li key={thread.id} className="flex min-w-0">
                  <button
                    type="button"
                    aria-label={`Show sidechat: ${title}`}
                    title={question ?? title}
                    onClick={() =>
                      requestTranscriptJump(
                        activeSession!.id,
                        thread.sourceEndBlockId,
                      )
                    }
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left text-ui-sm text-content hover:bg-content/8"
                  >
                    <span className="min-w-0 flex-1 truncate">{title}</span>
                    {thread.status !== "ready" ? (
                      <span
                        className={`shrink-0 text-ui-xs ${
                          thread.status === "error"
                            ? "text-state-danger"
                            : "text-content/40"
                        }`}
                      >
                        {thread.status === "error" ? "Failed" : "Running"}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    ) : null;
  const sidebarContent = (
    <aside
      ref={attachPane}
      id="workspace-panel"
      aria-label="Workspace panel"
      style={maximized ? { width: "100%" } : undefined}
      className="relative flex h-full min-h-0 shrink-0 flex-col body-surface border-l border-stroke"
    >
      {!railVisible && (
        <>
          {titleBarAbove || panelHost ? null : (
            <div
              className="flex h-9 shrink-0 select-none items-center border-b border-stroke pr-1.5"
              data-tauri-drag-region="deep"
            >
              {trafficLightsVisible ? (
                <div className="w-[78px] shrink-0" />
              ) : null}
              <DevModeSlot />
              <TabVisitNav
                canGoBack={canGoBack}
                canGoForward={canGoForward}
                onGoBack={onGoBack}
                onGoForward={onGoForward}
                onTogglePanel={
                  compactProjectRail ? undefined : onToggleProjectRail
                }
              />
            </div>
          )}

          {onSelectProject && !compactRailVisible ? (
            <SidebarProjectPicker
              cwd={cwd}
              recents={recents}
              onSelectProject={onSelectProject}
              onOpenProject={onOpenProject}
              onRemoveProject={onRemoveProject}
              onProjectRelocated={onProjectRelocated}
              projectThreadCount={projectThreadCount}
              onNew={onNew}
              onSearch={onSearch}
              onOpenHubs={onOpenHubs}
              hubsActive={hubsActive}
              onOpenInbox={onOpenInbox}
              onOpenNotificationSettings={onOpenNotificationSettings}
              onOpenNotes={notesEnabled ? onOpenNotes : undefined}
              onOpenCanvas={onOpenCanvas}
              onOpenTasks={onOpenTasks}
              onOpenBoard={onOpenBoard}
              onOpenAutomations={onOpenAutomations}
              onOpenAgents={onOpenAgents}
              onOpenPlugins={onOpenPlugins}
              onOpenUsage={onOpenUsage}
              searchActive={searchActive}
              inboxActive={inboxActive}
              notesActive={notesActive}
              canvasActive={canvasActive}
              tasksActive={tasksActive}
              boardActive={boardActive}
              automationsActive={automationsActive}
              agentsActive={agentsActive}
              pluginsActive={pluginsActive}
              usageActive={usageActive}
              inboxUnseen={inboxUnseen}
            />
          ) : null}
        </>
      )}
      {workspaceTabRow}
      <div className="dock-content flex min-h-0 flex-1 flex-col">
        {launching ? emptyLauncher : null}
        {filesPane}
        {reviewPane}
        {changesPane}
        {terminalPane}
        {browserPane}
        {sidechatsPane}
        {backgroundPane}
      </div>
      <>
        {showSidebarFooter ? (
          <>
            <LiveAgentsPreview
              agents={liveAgents}
              activeSessionId={activeSessionId}
              onSelect={onSelectAgent}
              bottomSpacing={compactRailVisible}
            />
            <SidebarUpdateFooter
              update={updateNotice}
              onOpenWhatsNew={onOpenWhatsNew}
              onDismissUpdate={onDismissUpdate}
            />
            <div className="flex shrink-0 flex-col gap-px p-2 empty:hidden">
              {!compactProjectRail ? (
                <SettingsQuickMenu onOpenSettings={onOpenSettings} onSelectSection={onSelectSettingsSection} />
              ) : null}
            </div>
          </>
        ) : null}
      </>
      {sessionMenu ? (
        <ExplorerMenu
          x={sessionMenu.x}
          y={sessionMenu.y}
          items={sessionMenuItems}
          ariaLabel={
            multipleMenuSessions
              ? `${menuSessionIds.length} selected session actions`
              : "Session actions"
          }
          onPick={onSessionMenuPick}
          onClose={closeSessionMenu}
        />
      ) : null}
      {folderMenu ? (
        <ExplorerMenu
          x={folderMenu.x}
          y={folderMenu.y}
          items={folderMenuItems}
          ariaLabel="Folder actions"
          width={260}
          header={
            <FolderColorSwatches
              colorIndex={menuFolder?.colorIndex}
              customColor={menuFolder?.customColor}
              onChange={onFolderColorChange}
              onCustomChange={onFolderCustomColorChange}
            />
          }
          onPick={onFolderMenuPick}
          onClose={() => setFolderMenu(null)}
        />
      ) : null}
      {linkingSession ? (
        <LinkSessionWorkItemDialog
          initial={linkingSession.linkedWorkItem}
          sessionTitle={sessionDisplayTitle(
            linkingSession.title,
            linkingSession.harness,
          )}
          onSave={(item) => {
            onSetSessionLinkedWorkItem?.(linkingSession.id, item);
            setLinkingSession(null);
          }}
          onClose={() => setLinkingSession(null)}
        />
      ) : null}
      {reminderUntil ? (
        <ReminderUntilDialog
          onConfirm={(dueAt) => {
            setReminderFor(reminderUntil, dueAt);
            setReminderUntil(null);
          }}
          onClose={() => setReminderUntil(null)}
        />
      ) : null}
      {addPanelAnchor ? (
        <ExplorerMenu
          anchor={addPanelAnchor}
          items={addPanelMenuItems}
          ariaLabel="Add panel"
          onPick={(itemId) => {
            if (itemId === "go-file") onGoToFile?.();
            else if (itemId === "new-session") onNew?.();
            else openTab(itemId as SidebarTab);
            setAddPanelAnchor(null);
          }}
          onClose={() => setAddPanelAnchor(null)}
        />
      ) : null}
      {maximized ? null : (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          aria-valuenow={resize.width}
          aria-valuemin={minWidth}
          aria-valuemax={maxWidth}
          className={`absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize touch-none after:absolute after:inset-y-0 after:left-1/2 after:w-0.5${
            resize.dragging ? " after:bg-ring" : " hover:after:bg-ring/70"
          }`}
          onPointerDown={resize.onPointerDown}
          onDoubleClick={resize.onDoubleClick}
        />
      )}
    </aside>
  );

  const rails = (
    <>
      {compactRailVisible ? (
        <CompactProjectRail
          onNewGeneralSession={onNewGeneralSession}
          cwd={cwd}
          recents={recents}
          tabs={visibleTabs}
          activeTab={tab}
          tabShown={panelOpen}
          changesLabel={changesLabel}
          changeAdditions={changeAdditions}
          changeDeletions={changeDeletions}
          hasChanges={hasChanges}
          inboxUnseen={inboxUnseen}
          onSelectProject={onSelectProject}
          onOpenProject={onOpenProject}
          onRemoveProject={onRemoveProject}
          onProjectRelocated={onProjectRelocated}
          onTabChange={onCompactTabPick}
          onSearch={onSearch}
          searchActive={searchActive}
          onOpenHubs={onOpenHubs}
          hubsActive={hubsActive}
          onOpenInbox={onOpenInbox}
          inboxActive={inboxActive}
          onOpenNotificationSettings={onOpenNotificationSettings}
          onOpenNotes={notesEnabled ? onOpenNotes : undefined}
          notesActive={notesActive}
          onOpenCanvas={onOpenCanvas}
          canvasActive={canvasActive}
          onOpenTasks={onOpenTasks}
          onOpenBoard={onOpenBoard}
          tasksActive={tasksActive}
          boardActive={boardActive}
          onOpenAutomations={onOpenAutomations}
          automationsActive={automationsActive}
          onOpenPlugins={onOpenPlugins}
          onOpenUsage={onOpenUsage}
          pluginsActive={pluginsActive}
          usageActive={usageActive}
          onOpenSettings={onOpenSettings}
          onSelectSettingsSection={onSelectSettingsSection}
          onTogglePanel={onToggleProjectRail}
          onLeaveActive={onGoBack}
          titleBarAbove={titleBarAbove}
          monos={railMonos}
          monoViewActive={monoViewActive}
        />
      ) : null}
      {showProjectRail && railMounted && onSelectProject && onOpenProject ? (
        <ProjectRail
          onNewGeneralSession={onNewGeneralSession}
          generalSessions={generalSessions}
          recentSessions={recentSessions}
          generalHistoryError={generalHistoryError}
          onRetryGeneralHistory={onRetryGeneralHistory}
          onSelectGeneralSession={onOpenAnySession ?? onSelectSession}
          onPinRecentSession={onPinLocalSession}
          onArchiveGeneralSession={onArchiveLocalSession}
          onSearch={onSearch}
          visible={railVisible}
          closing={railClosing}
          animateOnMount={!initialRailVisibleRef.current}
          collapseToWidth={compactProjectRail ? 48 : 0}
          onCloseComplete={onRailCloseComplete}
          headerless={titleBarAbove}
          cwd={generalChatActive ? "" : cwd}
          recents={recents}
          inboxUnseen={inboxUnseen}
          busyPaths={busyProjectPaths}
          liveAgents={liveAgents}
          activeSessionId={activeSessionId}
          terminalAgentSessions={terminalAgentSessions}
          activeTerminalAgentSessionId={activeTerminalAgentSessionId}
          onSelectTerminalAgentSession={onSelectTerminalAgentSession}
          onEndTerminalAgentSession={onEndTerminalAgentSession}
          collapsedChildParentIds={collapsedChildParentIds}
          onSelectAgent={onSelectAgent}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          onGoBack={onGoBack}
          onGoForward={onGoForward}
          searchActive={searchActive}
          onOpenHubs={onOpenHubs}
          hubsActive={hubsActive}
          onOpenInbox={onOpenInbox}
          inboxActive={inboxActive}
          notesActive={notesActive}
          canvasActive={canvasActive}
          onOpenCanvas={onOpenCanvas}
          onOpenTasks={onOpenTasks}
          onOpenBoard={onOpenBoard}
          tasksActive={tasksActive}
          boardActive={boardActive}
          onOpenAutomations={onOpenAutomations}
          automationsActive={automationsActive}
          onOpenAgents={onOpenAgents}
          agentsActive={agentsActive}
          onOpenPlugins={onOpenPlugins}
          onOpenUsage={onOpenUsage}
          pluginsActive={pluginsActive}
          usageActive={usageActive}
          onTogglePanel={onToggleProjectRail}
          onSelectProject={onSelectProject}
          onOpenProject={onOpenProject}
          onRemoveProject={onRemoveProject}
          onProjectRelocated={onProjectRelocated}
          settingsOpen={settingsOpen}
          settingsSection={settingsSection}
          onOpenSettings={onOpenSettings}
          onOpenNotificationSettings={onOpenNotificationSettings}
          onSelectSettingsSection={onSelectSettingsSection}
          onCloseSettings={onCloseSettings}
          updateNotice={updateNotice}
          onOpenWhatsNew={onOpenWhatsNew}
          onDismissUpdate={onDismissUpdate}
          monos={railMonos}
          crew={crew}
          projectSessions={railProjectSessions}
          loadedProjects={loadedProjects}
          historyErrors={historyErrors}
          onEnsureProjectHistory={onEnsureProjectHistory}
          reminders={reminders}
          busySessionIds={busySessionIds}
          approvalSessionIds={approvalSessionIds}
          unseenFinishedIds={unseenFinishedIds}
          needsYou={needsYou}
          onOpenNeedsYou={onOpenNeedsYou}
          now={now}
          worktreeFocus={focusedWorktree}
          openSessions={remoteProject ? [] : openSessions}
          renderProjectChats={renderProjectChats}
        />
      ) : null}
    </>
  );

  const sidePanel = (
    <>
      {sidebarRendered ? (
        maximized ? (
          sidebarContent
        ) : (
          <div
            ref={sidebarShellRef}
            data-sidebar-panel={sidebarClosing ? "closing" : "open"}
            inert={sidebarClosing || undefined}
            className={`flex h-full shrink-0 justify-start overflow-hidden ${
              sidebarClosing ? "pointer-events-none" : ""
            }`}
          >
            {sidebarContent}
          </div>
        )
      ) : null}
      {drawerRendered ? (
        <div
          ref={drawerRef}
          data-sidebar-drawer={drawerClosing ? "closing" : "open"}
          inert={drawerClosing || undefined}
          className={`flex h-full shrink-0 justify-start overflow-hidden ${
            drawerClosing ? "pointer-events-none" : ""
          }`}
        >
          {sidebarContent}
        </div>
      ) : null}
    </>
  );

  return (
    <div
      className={`flex h-full shrink-0 ${
        railVisible ||
        railClosing ||
        compactRailVisible ||
        sidebarRendered ||
        drawerRendered
          ? ""
          : "hidden"
      }`}
    >
      {rails}
      {panelHost ? createPortal(sidePanel, panelHost) : sidePanel}
    </div>
  );
}

export const Sidebar = memo(SidebarComponent);

function SearchableProjectPickerWithMenu({
  onRemoveProject,
  onProjectRelocated,
  onOpenNotificationSettings,
  projectThreadCount,
  ...pickerProps
}: Omit<
  ComponentProps<typeof SearchableProjectPicker>,
  "onProjectContextMenu" | "projectMenuActive"
> & {
  onRemoveProject?: Props["onRemoveProject"];
  onProjectRelocated?: (from: string, to: string) => void;
  onOpenNotificationSettings?: (projectPath?: string) => void;
  projectThreadCount?: (path: string) => number | undefined;
}) {
  const projectMenu = useProjectMenu({
    onRemoveProject,
    onProjectRelocated,
    onOpenNotificationSettings,
    projectThreadCount,
  });
  return (
    <>
      <SearchableProjectPicker
        {...pickerProps}
        onProjectContextMenu={projectMenu.open}
        projectMenuActive={projectMenu.isActive}
      />
      {projectMenu.element}
    </>
  );
}

function SidebarProjectPicker({
  cwd,
  recents,
  onSelectProject,
  onOpenProject,
  onRemoveProject,
  onProjectRelocated,
  projectThreadCount,
  onNew,
  onSearch,
  onOpenHubs,
  hubsActive = false,
  onOpenInbox,
  onOpenNotificationSettings,
  onOpenNotes,
  onOpenCanvas,
  onOpenTasks,
  onOpenBoard,
  onOpenAutomations,
  onOpenAgents,
  onOpenPlugins,
  onOpenUsage,
  searchActive = false,
  inboxActive = false,
  notesActive = false,
  canvasActive = false,
  tasksActive = false,
  boardActive = false,
  automationsActive = false,
  agentsActive = false,
  pluginsActive = false,
  usageActive = false,
  inboxUnseen = false,
}: {
  cwd: string;
  recents: RecentProject[];
  onSelectProject: (path: string) => void;
  onOpenProject?: () => void;
  onRemoveProject?: Props["onRemoveProject"];
  onProjectRelocated?: (from: string, to: string) => void;
  projectThreadCount?: (path: string) => number | undefined;
  onNew?: () => string | void;
  onSearch?: () => void;
  hubsActive?: boolean;
  onOpenHubs?: () => void;
  onOpenInbox?: () => void;
  onOpenNotificationSettings?: (projectPath?: string) => void;
  onOpenNotes?: () => void;
  onOpenCanvas?: () => void;
  onOpenTasks?: () => void;
  onOpenBoard?: () => void;
  onOpenAutomations?: () => void;
  onOpenAgents?: () => void;
  onOpenPlugins?: () => void;
  onOpenUsage?: () => void;
  searchActive?: boolean;
  inboxActive?: boolean;
  notesActive?: boolean;
  canvasActive?: boolean;
  tasksActive?: boolean;
  boardActive?: boolean;
  automationsActive?: boolean;
  agentsActive?: boolean;
  pluginsActive?: boolean;
  usageActive?: boolean;
  inboxUnseen?: boolean;
}) {
  const [inboxMenu, setInboxMenu] = useState<{ x: number; y: number } | null>(
    null,
  );
  const inboxTrigger = useRef<HTMLElement | null>(null);
  return (
    <div
      className="flex h-9 items-center gap-0.5 border-b border-stroke px-2"
      data-tauri-drag-region="deep"
    >
      <SearchableProjectPickerWithMenu
        cwd={cwd}
        recents={recents}
        className="flex-1"
        onSelectProject={onSelectProject}
        onOpenProject={onOpenProject}
        onRemoveProject={onRemoveProject}
        onProjectRelocated={onProjectRelocated}
        onOpenNotificationSettings={onOpenNotificationSettings}
        projectThreadCount={projectThreadCount}
      />
      <div className="ml-auto flex items-center">
        {onNew ? (
          <IconButton label={`New tab (${MOD}T)`} onClick={onNew}>
            <Plus className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
        {onOpenHubs ? (
          <IconButton label="Cockpit" active={hubsActive} onClick={onOpenHubs}>
            <FolderTree className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
        {onSearch ? (
          <IconButton
            label={`Search (${MOD}K)`}
            active={searchActive}
            onClick={onSearch}
          >
            <Search className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
        {onOpenInbox ? (
          <IconButton
            label={inboxUnseen ? "PRs, new items" : "PRs"}
            active={inboxActive}
            onClick={onOpenInbox}
            onOpenContextMenu={(x, y) => {
              inboxTrigger.current =
                document.activeElement instanceof HTMLElement
                  ? document.activeElement
                  : null;
              setInboxMenu({ x, y });
            }}
          >
            <span className="relative">
              <Inbox className="size-3.5" strokeWidth={1.75} />
              {inboxUnseen ? (
                <span
                  aria-hidden
                  className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-accent"
                />
              ) : null}
            </span>
          </IconButton>
        ) : null}
        {onOpenNotes ? (
          <IconButton label="Notes" active={notesActive} onClick={onOpenNotes}>
            <StickyNote className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
        {onOpenCanvas ? (
          <IconButton
            label="Canvas"
            active={canvasActive}
            onClick={onOpenCanvas}
          >
            <Palette className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
        {onOpenTasks ? (
          <IconButton label="Tasks" active={tasksActive} onClick={onOpenTasks}>
            <ListEnd className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
        {onOpenBoard ? (
          <IconButton label="Board" active={boardActive} onClick={onOpenBoard}>
            <DashboardSquare className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
        {onOpenAutomations ? (
          <IconButton
            label="Automations"
            active={automationsActive}
            onClick={onOpenAutomations}
          >
            <Zap className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
        {onOpenAgents ? (
          <IconButton
            label="CLI Agent"
            active={agentsActive}
            onClick={onOpenAgents}
          >
            <Bot className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
        {onOpenPlugins ? (
          <IconButton
            label="Connectors"
            active={pluginsActive}
            onClick={onOpenPlugins}
          >
            <Plug className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
        {onOpenUsage ? (
          <IconButton
            label="Usage & Analytics"
            active={usageActive}
            onClick={onOpenUsage}
          >
            <ChartBreakoutSquare className="size-3.5" strokeWidth={1.75} />
          </IconButton>
        ) : null}
      </div>
      {inboxMenu ? (
        <InboxNotificationMenu
          {...inboxMenu}
          projectPaths={[...collectRailProjects(recents, cwd).keys()]}
          onOpenSettings={onOpenNotificationSettings}
          onClose={() => {
            setInboxMenu(null);
            inboxTrigger.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

function CompactProjectRail({
  onNewGeneralSession,
  cwd,
  recents,
  tabs,
  activeTab,
  tabShown,
  changesLabel,
  changeAdditions,
  changeDeletions,
  hasChanges,
  inboxUnseen,
  onSelectProject,
  onOpenProject,
  onRemoveProject,
  onProjectRelocated,
  onTabChange,
  onSearch,
  searchActive,
  onOpenHubs,
  hubsActive = false,
  onOpenInbox,
  inboxActive,
  onOpenNotificationSettings,
  onOpenNotes,
  notesActive,
  onOpenCanvas,
  canvasActive,
  onOpenTasks,
  onOpenBoard,
  tasksActive,
  boardActive,
  onOpenAutomations,
  automationsActive,
  onOpenAgents,
  agentsActive,
  onOpenPlugins,
  onOpenUsage,
  pluginsActive = false,
  usageActive = false,
  onOpenSettings,
  onSelectSettingsSection,
  onTogglePanel,
  onLeaveActive,
  titleBarAbove,
  monos,
  monoViewActive = false,
}: {
  onNewGeneralSession?: () => void;
  cwd: string;
  recents: RecentProject[];
  tabs: SidebarTab[];
  activeTab: SidebarTab;
  tabShown: boolean;
  changesLabel: string;
  changeAdditions: number;
  changeDeletions: number;
  hasChanges: boolean;
  inboxUnseen: boolean;
  onSelectProject?: (path: string) => void;
  onOpenProject?: () => void;
  onRemoveProject?: Props["onRemoveProject"];
  onProjectRelocated?: (from: string, to: string) => void;
  onTabChange: (tab: SidebarTab) => void;
  onSearch?: () => void;
  searchActive: boolean;
  onOpenHubs?: () => void;
  hubsActive?: boolean;
  onOpenInbox?: () => void;
  inboxActive: boolean;
  onOpenNotificationSettings?: (projectPath?: string) => void;
  onOpenNotes?: () => void;
  notesActive: boolean;
  onOpenCanvas?: () => void;
  canvasActive?: boolean;
  onOpenTasks?: () => void;
  onOpenBoard?: () => void;
  tasksActive?: boolean;
  boardActive?: boolean;
  onOpenAutomations?: () => void;
  onOpenAgents?: () => void;
  agentsActive?: boolean;
  onOpenPlugins?: () => void;
  onOpenUsage?: () => void;
  pluginsActive?: boolean;
  usageActive?: boolean;
  automationsActive: boolean;
  onOpenSettings?: () => void;
  onSelectSettingsSection?: (section: SettingsSectionId) => void;
  onTogglePanel?: () => void;
  onLeaveActive?: () => void;
  titleBarAbove: boolean;
  monos?: MonoRailProps;
  monoViewActive?: boolean;
}) {
  const monosSnap = useSyncExternalStore(subscribeVibes, vibesSnapshot);
  const monosPinned = useRailMonosPinned();
  const monoItems = useMemo(() => {
    if (!monos) return [];
    return listVibes().map((mono) => ({
      id: mono.id,
      ...vibeLook(mono),
      status: monos.states.get(mono.id)?.status ?? "idle",
    }));
  }, [monos, monosSnap]);
  const pickerMonos = useMemo((): PickerMonos | undefined => {
    if (!monos) return undefined;
    return {
      items: monosPinned ? [] : monoItems,
      activeId: monos.activeId,
      onOpen: monos.onOpen,
      onCreate: monos.onCreate,
    };
  }, [monos, monoItems, monosPinned]);
  const [inboxMenu, setInboxMenu] = useState<{ x: number; y: number } | null>(
    null,
  );
  const inboxTrigger = useRef<HTMLElement | null>(null);
  const action = (active: boolean, open?: () => void) =>
    active && onLeaveActive ? onLeaveActive : open;
  const workspaceActive =
    !searchActive &&
    !hubsActive &&
    !inboxActive &&
    !notesActive &&
    !canvasActive &&
    !automationsActive &&
    !pluginsActive &&
    !monoViewActive;
  const openWorkspaceTab = (nextTab: SidebarTab) => {
    if (!workspaceActive) onLeaveActive?.();
    onTabChange(nextTab);
  };
  const railTooltip = useRailTooltip();

  return (
    <nav
      aria-label="Project shortcuts"
      data-compact-project-rail
      {...railTooltip.handlers}
      className="sidebar-surface relative flex h-full w-12 shrink-0 flex-col items-center"
    >
      {titleBarAbove ? null : (
        <div
          className="h-9 w-full shrink-0 border-b border-stroke"
          data-tauri-drag-region="deep"
        />
      )}
      <span
        aria-hidden
        data-compact-rail-divider
        className={`pointer-events-none absolute bottom-0 right-0 w-px bg-stroke ${
          titleBarAbove ? "top-0" : "top-9"
        }`}
      />
      <div
        data-compact-rail-actions
        className="flex w-full shrink-0 flex-col items-center gap-1.5 py-1.5"
      >
        <UpdateRailProgress />
        <CompactRailAction
          label="New session"
          icon={Plus}
          onClick={onNewGeneralSession}
        />
        <CompactRailAction
          label="Expand projects"
          tooltip={false}
          icon={PanelLeft}
          onClick={onTogglePanel}
        />
        {monos && monosPinned && monoItems.length ? (
          <>
            <div
              role="group"
              aria-label="Vibes"
              data-compact-rail-monos
              className="flex flex-col items-center gap-1.5"
            >
              {monoItems.map((mono) => (
                <CompactRailMono
                  key={mono.id}
                  name={mono.name}
                  color={mono.color}
                  status={mono.status}
                  active={mono.id === monos.activeId}
                  unseen={
                    mono.id === monos.activeId
                      ? 0
                      : (monos.unseenCounts?.get(mono.id) ?? 0)
                  }
                  onClick={() => monos.onOpen(mono.id)}
                />
              ))}
            </div>
            <span
              aria-hidden
              data-compact-rail-monos-divider
              className="h-px w-6 shrink-0 bg-stroke"
            />
          </>
        ) : null}
        {onSelectProject ? (
          <SearchableProjectPickerWithMenu
            cwd={cwd}
            recents={recents}
            compact
            className="w-full justify-center"
            onSelectProject={onSelectProject}
            onOpenProject={onOpenProject}
            onRemoveProject={onRemoveProject}
            onProjectRelocated={onProjectRelocated}
            onOpenNotificationSettings={onOpenNotificationSettings}
            monos={pickerMonos}
          />
        ) : null}
        <div
          role="tablist"
          aria-label="Workspace"
          aria-orientation="vertical"
          className="flex flex-col items-center gap-1.5"
        >
          {tabs.map((itemId) => (
            <CompactRailAction
              key={itemId}
              tab
              label={itemId === "changes" ? changesLabel : TAB_LABELS[itemId]}
              tipLabel={TAB_LABELS[itemId]}
              diff={
                itemId === "changes"
                  ? { additions: changeAdditions, deletions: changeDeletions }
                  : undefined
              }
              icon={COMPACT_TAB_ICONS[itemId]}
              active={workspaceActive && tabShown && activeTab === itemId}
              dot={itemId === "changes" && hasChanges}
              onClick={() => openWorkspaceTab(itemId)}
            />
          ))}
        </div>
        {onOpenHubs ? (
          <CompactRailAction
            label="Cockpit"
            icon={FolderTree}
            active={hubsActive}
            onClick={action(hubsActive, onOpenHubs)}
          />
        ) : null}
        <CompactRailAction
          label="Search"
          shortcut={`${MOD}K`}
          icon={Search}
          active={searchActive}
          onClick={action(searchActive, onSearch)}
        />
        <CompactRailAction
          label={inboxUnseen ? "PRs, new items" : "PRs"}
          icon={Inbox}
          active={inboxActive}
          dot={inboxUnseen}
          onClick={action(inboxActive, onOpenInbox)}
          onOpenContextMenu={(x, y) => {
            inboxTrigger.current =
              document.activeElement instanceof HTMLElement
                ? document.activeElement
                : null;
            setInboxMenu({ x, y });
          }}
        />
        {onOpenNotes ? (
          <CompactRailAction
            label="Notes"
            icon={StickyNote}
            active={notesActive}
            onClick={action(notesActive, onOpenNotes)}
          />
        ) : null}
        {onOpenCanvas ? (
          <CompactRailAction
            label="Canvas"
            icon={Palette}
            active={!!canvasActive}
            onClick={action(!!canvasActive, onOpenCanvas)}
          />
        ) : null}
        {onOpenTasks ? (
          <CompactRailAction
            label="Tasks"
            icon={ListEnd}
            active={tasksActive}
            onClick={action(!!tasksActive, onOpenTasks)}
          />
        ) : null}
        {onOpenBoard ? (
          <CompactRailAction
            label="Board"
            icon={DashboardSquare}
            active={boardActive}
            onClick={action(!!boardActive, onOpenBoard)}
          />
        ) : null}
        <CompactRailAction
          label="Automations"
          icon={Zap}
          active={automationsActive}
          onClick={action(automationsActive, onOpenAutomations)}
        />
        {onOpenAgents ? (
          <CompactRailAction
            label="CLI Agent"
            icon={Bot}
            active={agentsActive}
            onClick={action(!!agentsActive, onOpenAgents)}
          />
        ) : null}
        {onOpenPlugins ? (
          <CompactRailAction
            label="Connectors"
            icon={Plug}
            active={pluginsActive}
            onClick={action(pluginsActive, onOpenPlugins)}
          />
        ) : null}
        {onOpenUsage ? (
          <CompactRailAction
            label="Usage & Analytics"
            icon={ChartBreakoutSquare}
            active={usageActive}
            onClick={action(usageActive, onOpenUsage)}
          />
        ) : null}
      </div>
      <div className="min-h-2 flex-1" />
      <div className="flex w-full flex-col items-center gap-1 py-1.5">
        <SettingsQuickMenu compact onOpenSettings={onOpenSettings} onSelectSection={onSelectSettingsSection} />
      </div>
      {inboxMenu ? (
        <InboxNotificationMenu
          {...inboxMenu}
          projectPaths={[...collectRailProjects(recents, cwd).keys()]}
          onOpenSettings={onOpenNotificationSettings}
          onClose={() => {
            setInboxMenu(null);
            inboxTrigger.current?.focus();
          }}
        />
      ) : null}
      {railTooltip.tooltip}
    </nav>
  );
}

function CompactRailMono({
  name,
  color,
  status,
  active,
  unseen,
  onClick,
}: {
  name: string;
  color: string;
  status: VibeStatus;
  active: boolean;
  unseen: number;
  onClick: () => void;
}) {
  const label = `${name}, ${VIBE_STATUS_LABEL[status]}`;
  return (
    <button
      type="button"
      data-rail-tip={name}
      data-rail-tip-detail={
        unseen
          ? `${VIBE_STATUS_LABEL[status]} · ${unreadLabel(unseen)}`
          : VIBE_STATUS_LABEL[status]
      }
      aria-label={unseen ? `${label}, ${unreadLabel(unseen)}` : label}
      aria-current={active ? "true" : undefined}
      data-compact-rail-mono
      onClick={onClick}
      className={`relative grid size-8 shrink-0 place-items-center rounded-md active:scale-[0.97] ${
        active
          ? "bg-selection"
          : "opacity-65 hover:bg-content/10 hover:opacity-100"
      }`}
    >
      <VibeStatusDot status={status} color={color} dotClassName="size-2.5" />
      {unseen ? (
        <span
          aria-hidden
          data-mono-unread={unseen}
          className="absolute -right-0.5 -top-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-background-base px-0.5 text-[9px] font-medium tabular-nums leading-none text-content/80 ring-1 ring-content/15"
        >
          {unreadBadge(unseen)}
        </span>
      ) : null}
    </button>
  );
}

function CompactRailAction({
  label,
  shortcut,
  tooltip = true,
  tipLabel = label,
  diff,
  icon: Icon,
  tab = false,
  active = false,
  dot = false,
  onClick,
  onOpenContextMenu,
}: {
  label: string;
  shortcut?: string;
  tooltip?: boolean;
  tipLabel?: string;
  diff?: { additions: number; deletions: number };
  icon: typeof PanelLeft;
  tab?: boolean;
  active?: boolean;
  dot?: boolean;
  onClick?: () => void;
  onOpenContextMenu?: (x: number, y: number) => void;
}) {
  return (
    <button
      type="button"
      role={tab ? "tab" : undefined}
      data-rail-tip={tooltip ? tipLabel : undefined}
      data-rail-tip-detail={tooltip ? shortcut : undefined}
      data-rail-tip-additions={
        tooltip && diff?.additions ? diff.additions : undefined
      }
      data-rail-tip-deletions={
        tooltip && diff?.deletions ? diff.deletions : undefined
      }
      aria-label={shortcut ? `${label} (${shortcut})` : label}
      aria-selected={tab ? active : undefined}
      aria-pressed={tab ? undefined : active}
      disabled={!onClick}
      onClick={onClick}
      onContextMenu={
        onOpenContextMenu
          ? (event) => {
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.focus();
              onOpenContextMenu(event.clientX, event.clientY);
            }
          : undefined
      }
      onKeyDown={
        onOpenContextMenu
          ? (event) => {
              if (
                event.key !== "ContextMenu" &&
                !(event.shiftKey && event.key === "F10")
              )
                return;
              event.preventDefault();
              event.stopPropagation();
              event.currentTarget.focus();
              const rect = event.currentTarget.getBoundingClientRect();
              onOpenContextMenu(rect.right, rect.top);
            }
          : undefined
      }
      className={`relative grid size-8 shrink-0 place-items-center rounded-md active:scale-[0.97] ${
        active
          ? "bg-selection text-content"
          : "text-content/50 hover:bg-content/10 hover:text-content"
      } disabled:cursor-default disabled:opacity-35`}
    >
      <Icon
        className={`size-4 ${dot ? "compact-rail-icon-with-dot" : ""}`}
        strokeWidth={1.75}
      />
      {dot ? (
        <span
          aria-hidden
          className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-accent"
        />
      ) : null}
    </button>
  );
}

function sessionListDropFromPoint(
  x: number,
  y: number,
  draggedId: string,
): SessionListDropTarget | null {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  if (el.closest("[data-reminder-sessions]")) return null;
  const card = el.closest("[data-session-card]") as HTMLElement | null;
  const cardId = card?.dataset.sessionCard;
  if (cardId === draggedId) return null;
  const folder = el.closest("[data-session-folder]") as HTMLElement | null;
  const folderId = folder?.dataset.sessionFolder;
  if (folderId && cardId && card && folder.contains(card)) {
    return { kind: "folder", id: folderId };
  }
  if (cardId) return { kind: "session", id: cardId };
  if (folderId) return { kind: "folder", id: folderId };
  return null;
}

function FolderColorSwatches({
  colorIndex,
  customColor,
  onChange,
  onCustomChange,
}: {
  colorIndex: number | undefined;
  customColor: string | undefined;
  onChange: (index: number | null) => void;
  onCustomChange: (color: string) => void;
}) {
  const paletteColor =
    colorIndex != null ? TAB_GROUP_COLORS[colorIndex] : TAB_GROUP_COLORS[0];
  const pickerValue =
    customColor ?? normalizeHex(paletteColor ?? TAB_GROUP_COLORS[0]);
  return (
    <div className="px-1 py-1">
      <ColorSwatchRow
        colors={TAB_GROUP_COLORS}
        colorIndex={colorIndex}
        customColor={customColor}
        customPickerOpen
        customHighlighted={customColor != null}
        onPickIndex={(index) => onChange(index === 0 ? null : index)}
      />
      <ColorPickerPopover value={pickerValue} onChange={onCustomChange} />
    </div>
  );
}

function FolderRow({
  folder,
  sessions,
  expanded,
  dropTarget,
  busy,
  done,
  needsApproval,
  groupIcon,
  label = false,
  dense = false,
  onPointerDown,
  onToggle,
  onContextMenu,
  onRename,
}: {
  folder: Pick<SessionFolder, "name" | "colorIndex" | "customColor">;
  label?: boolean;
  dense?: boolean;
  sessions: SessionSummary[];
  expanded: boolean;
  dropTarget: boolean;
  busy: boolean;
  done: boolean;
  needsApproval: boolean;
  groupIcon?: ReactNode;
  onPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onToggle: () => void;
  onContextMenu?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  onRename?: () => void;
}) {
  const count = sessions.length;
  const accent = folderAccent(folder.colorIndex, folder.customColor);
  if (label)
    return (
      <button
        type="button"
        title={folder.name}
        aria-expanded={expanded}
        data-tauri-drag-region="false"
        onPointerDown={onPointerDown}
        onClick={onToggle}
        onContextMenu={onContextMenu}
        onKeyDown={(event) => {
          if (event.key === "F2" && onRename) {
            event.preventDefault();
            onRename();
          }
        }}
        className={`relative flex h-7 w-full touch-none items-center gap-1.5 rounded-md px-2 text-left text-ui-sm font-medium text-content-muted hover:text-content/80 ${
          dropTarget ? "text-content" : ""
        }`}
      >
        {dropTarget ? (
          <div className="pointer-events-none absolute inset-0 rounded-md bg-accent/20" />
        ) : null}
        {accent ? (
          <span
            aria-hidden
            className="relative size-1.5 shrink-0 rounded-full"
            style={{ background: accent }}
          />
        ) : null}
        <span className="relative min-w-0 truncate">{folder.name}</span>
        <ChevronDown
          className={`relative size-3 shrink-0 transition-transform motion-reduce:transition-none ${
            expanded ? "" : "-rotate-90"
          }`}
          strokeWidth={2}
        />
        <span className="relative ml-auto flex shrink-0 items-center gap-1 text-ui-xs tabular-nums">
          {!expanded && needsApproval ? (
            <CircleAlert
              className="size-3 text-state-waiting-fg"
              strokeWidth={1.75}
            />
          ) : !expanded && busy ? (
            <TerminalSpinner className="inline-block w-3 select-none text-center text-ui-xs leading-none text-state-working" />
          ) : !expanded && done ? (
            <Check className="size-3 text-state-done" strokeWidth={2.25} />
          ) : null}
          {expanded ? null : <span>{count}</span>}
        </span>
      </button>
    );
  return (
    <button
      type="button"
      title={folder.name}
      aria-expanded={expanded}
      data-tauri-drag-region="false"
      onPointerDown={onPointerDown}
      onClick={onToggle}
      onContextMenu={onContextMenu}
      onKeyDown={(event) => {
        if (event.key === "F2" && onRename) {
          event.preventDefault();
          onRename();
        }
      }}
      className={`group relative flex w-full touch-none items-center ${
        dense ? "gap-2" : "gap-1.5"
      } px-2 h-8 text-left ${expanded || dense ? "rounded-md" : ""} ${
        dropTarget
          ? "text-content"
          : dense
            ?
              "text-content-muted hover:bg-content/10 hover:text-content"
            : expanded
              ? "text-content hover:bg-content/10"
              : "text-content/80 hover:bg-content/10 hover:text-content"
      }`}
    >
      {dropTarget ? (
        <div className="pointer-events-none absolute inset-0 rounded-md bg-accent/20" />
      ) : null}
      <span
        className={`relative grid size-4 shrink-0 place-items-center ${
          dense ? "opacity-70" : accent ? "" : "text-content-muted"
        }`}
        style={accent ? { color: accent } : undefined}
      >
        {expanded ? (
          groupIcon ? (
            <>
              <span className="group-hover:hidden group-focus-visible:hidden">
                {groupIcon}
              </span>
              <ChevronDown
                className={`hidden ${dense ? "size-4" : "size-3.5 text-content"} group-hover:block group-focus-visible:block`}
                strokeWidth={1.75}
              />
            </>
          ) : (
            <ChevronDown
              className={dense ? "size-4" : "size-3.5 text-content"}
              strokeWidth={1.75}
            />
          )
        ) : (
          <>
            <span className="group-hover:hidden group-focus-visible:hidden">
              {groupIcon ?? (
                <Folder
                  className={dense ? "size-4" : "size-3.5 text-content"}
                  strokeWidth={1.75}
                />
              )}
            </span>
            <ChevronRight
              className={`hidden ${dense ? "size-4" : "size-3.5 text-content"} group-hover:block group-focus-visible:block`}
              strokeWidth={1.75}
            />
          </>
        )}
      </span>
      <span
        className={`relative min-w-0 flex-1 truncate ${
          dense
            ? "text-ui font-medium leading-tight"
            : "text-ui font-semibold leading-snug text-content"
        }`}
      >
        {folder.name}
      </span>
      <span
        className={`relative flex shrink-0 items-center gap-1 text-ui-xs tabular-nums ${
          dense ? "text-content-muted" : "text-content-muted"
        }`}
      >
        {!expanded && needsApproval ? (
          <CircleAlert
            className="size-3 text-state-waiting-fg"
            strokeWidth={1.75}
          />
        ) : !expanded && busy ? (
          <TerminalSpinner className="inline-block w-3 select-none text-center text-ui-xs leading-none text-state-working" />
        ) : !expanded && done ? (
          <Check className="size-3 text-state-done" strokeWidth={2.25} />
        ) : null}
        <span>{count}</span>
      </span>
    </button>
  );
}

function FolderRenameRow({
  folder,
  memberCount,
  dropTarget,
  onCommit,
  onCancel,
}: {
  folder: SessionFolder;
  memberCount: number;
  dropTarget: boolean;
  onCommit: (name: string) => void;
  onCancel: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const [value, setValue] = useState(folder.name);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const finish = (success: boolean) => {
    if (finished.current) return;
    if (success) {
      const trimmed = value.trim();
      if (!trimmed) {
        onCancel();
        return;
      }
      finished.current = true;
      onCommit(trimmed);
      return;
    }
    finished.current = true;
    onCancel();
  };

  return (
    <div
      className={`relative flex w-full items-center gap-1.5 px-2 py-1.5 ${
        dropTarget ? "" : "text-content"
      }`}
    >
      {dropTarget ? (
        <div className="pointer-events-none absolute inset-0 rounded-md bg-accent/20" />
      ) : null}
      <span className="relative grid size-4 shrink-0 place-items-center text-content/50">
        <ChevronDown className="size-3.5" strokeWidth={1.75} />
      </span>
      <input
        ref={inputRef}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            finish(true);
            return;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            finish(false);
          }
        }}
        className="relative min-w-0 flex-1 rounded bg-content/10 px-2 py-0.5 text-ui font-semibold leading-snug text-content outline-none ring-1 ring-accent/40"
      />
      <span className="relative shrink-0 text-ui-xs tabular-nums text-content-muted">
        {memberCount}
      </span>
    </div>
  );
}

const SESSION_PREFETCH_DELAY_MS = 120;
const SESSION_INSERT_WINDOW_MS = 15_000;

type SessionInsertMotion = { cwd: string; seen: Set<string> };

type ChildThreadsNesting = {
  depth: number;
  childCount: number;
  childrenCollapsed: boolean;
  isLastChild?: boolean;
  guideContinues?: readonly boolean[];
};

type ProjectChatEntriesProps = {
  path: string;
  model: ProjectChatsModel;
  active: boolean;
  activeSessionId?: string;
  selectedSessionIds: ReadonlySet<string>;
  busyIds: ReadonlySet<string>;
  approvalIds: ReadonlySet<string>;
  doneIds: ReadonlySet<string>;
  motion: RefObject<SessionInsertMotion>;
  renamingFolderId: string | null;
  folderSortable: ReturnType<typeof useSortable> | null;
  dropTargetAt: (kind: "session" | "folder", id: string) => boolean;
  canCreateInFolder: boolean;
  remoteDisconnected: boolean;
  onNewInFolder?: (folderId: string) => void;
  onFolderContextMenu?: (
    folderId: string,
    event: ReactMouseEvent<HTMLButtonElement>,
  ) => void;
  onRenameFolder: (folderId: string) => void;
  onCancelFolderRename: () => void;
  onCommitFolderRename: (folderId: string, name: string) => void;
  onToggleFolder: (folderId: string) => void;
  onToggleChildThreads?: (sessionId: string) => void;
  renderSession: (
    session: SessionSummary,
    compact: boolean,
    options?: {
      nested?: boolean;
      startedCount?: number;
      startedOpen?: boolean;
      startedInView?: boolean;
      nesting?: ChildThreadsNesting;
      childThreadsTone?: ChildThreadsTone;
      onToggleChildThreads?: (sessionId: string) => void;
    },
  ) => ReactNode;
};

function ProjectChatEntries({
  path,
  model,
  active,
  activeSessionId,
  selectedSessionIds,
  busyIds,
  approvalIds,
  doneIds,
  motion,
  renamingFolderId,
  folderSortable,
  dropTargetAt,
  canCreateInFolder,
  remoteDisconnected,
  onNewInFolder,
  onFolderContextMenu,
  onRenameFolder,
  onCancelFolderRename,
  onCommitFolderRename,
  onToggleFolder,
  onToggleChildThreads,
  renderSession,
}: ProjectChatEntriesProps) {
  const knownStarted = useRef<Set<string> | null>(null);
  if (!model.loading && !model.error && knownStarted.current === null) {
    knownStarted.current = new Set(model.started.childIds);
  }
  const freshStarted = knownStarted.current
    ? new Set(
        [...model.started.childIds].filter(
          (id) => !knownStarted.current!.has(id),
        ),
      )
    : new Set<string>();
  useEffect(() => {
    if (!knownStarted.current) return;
    for (const id of freshStarted) knownStarted.current.add(id);
  });

  const inPlay = (id: string) =>
    id === activeSessionId || selectedSessionIds.has(id) || busyIds.has(id);

  const nesting = model.started.nesting;
  const childThreadsTone = (parentId: string): ChildThreadsTone =>
    resolveChildThreadsTone(
      collectSessionDescendants(
        parentId,
        nesting?.childrenByParent ?? null,
      ).map((session) => session.id),
      { busyIds, approvalIds, doneIds },
    );

  const withStarted = (session: SessionSummary, compact: boolean) => {
    if (nesting) {
      const entry = nesting.byId.get(session.id);
      const childCount = entry?.childCount ?? 0;
      if (!childCount) return renderSession(session, compact);
      const collapsed = entry?.childrenCollapsed === true;
      const descendants = nesting.descendantsByRoot.get(session.id) ?? [];
      return (
        <>
          {renderSession(session, compact, {
            nesting: { depth: 0, childCount, childrenCollapsed: collapsed },
            childThreadsTone: childThreadsTone(session.id),
            onToggleChildThreads,
            startedInView: descendants.some(
              (child) =>
                child.session.id === activeSessionId ||
                selectedSessionIds.has(child.session.id),
            ),
          })}
          <RevealHeight
            className="ml-2.5"
            data-started-sessions={session.id}
            open={!collapsed}
            animateIn={
              descendants.length > 0 &&
              descendants.every((child) => freshStarted.has(child.session.id))
            }
          >
            <div className="pt-1">
              {descendants.map((child) => (
                <RevealHeight
                  key={child.session.id}
                  className="zen-phase-step orchestration-tree-step"
                  animateIn={
                    freshStarted.has(child.session.id) &&
                    !descendants.every((other) =>
                      freshStarted.has(other.session.id),
                    )
                  }
                >
                  {renderSession(child.session, compact, {
                    nested: true,
                    nesting: {
                      depth: child.depth,
                      childCount: child.childCount ?? 0,
                      childrenCollapsed: child.childrenCollapsed === true,
                      isLastChild: child.isLastChild,
                      guideContinues: child.guideContinues,
                    },
                    childThreadsTone: childThreadsTone(child.session.id),
                    onToggleChildThreads,
                  })}
                </RevealHeight>
              ))}
            </div>
          </RevealHeight>
        </>
      );
    }
    const started = model.started.byParent.get(session.id);
    if (!started?.length) return renderSession(session, compact);
    const open =
      inPlay(session.id) || started.some((child) => inPlay(child.id));
    return (
      <>
        {renderSession(session, compact, {
          startedCount: started.length,
          startedOpen: open,
          startedInView: started.some(
            (child) =>
              child.id === activeSessionId || selectedSessionIds.has(child.id),
          ),
        })}
        <RevealHeight
          className="ml-2.5"
          data-started-sessions={session.id}
          open={open}
          animateIn={started.every((child) => freshStarted.has(child.id))}
        >
          <div className="pt-1">
            {started.map((child) => (
              <RevealHeight
                key={child.id}
                className="zen-phase-step orchestration-tree-step"
                animateIn={
                  freshStarted.has(child.id) &&
                  !started.every((other) => freshStarted.has(other.id))
                }
              >
                {renderSession(child, compact, { nested: true })}
              </RevealHeight>
            ))}
          </div>
        </RevealHeight>
      </>
    );
  };

  if (model.loading) return null;
  if (model.error) {
    return (
      <p className="px-3 py-1.5 text-ui-sm text-content-muted">
        Couldn’t load sessions
      </p>
    );
  }
  if (model.entries.length === 0) {
    if (!model.hasSessions) {
      return (
        <p className="px-3 py-1.5 text-ui-sm text-content/45">
          {remoteDisconnected
            ? "This project’s machine isn’t connected on this computer."
            : "No sessions yet"}
        </p>
      );
    }
    return (
      <p className="px-3 py-1.5 text-ui-sm text-content-muted">
        No sessions match these filters
      </p>
    );
  }

  const folderIds = folderSortable
    ? model.entries.flatMap((entry) =>
        entry.kind === "folder" ? [entry.folder.id] : [],
      )
    : [];
  const remaining = Math.max(0, model.ungroupedTotal - model.shown);

  return (
    <ul
      data-session-list
      data-project-chats={path}
      className="flex flex-col gap-0.5 py-1 pl-4 pr-1.5"
    >
      {model.entries.map((entry, index) => {
        const beforeUngrouped = model.entries[index + 1]?.kind === "session";
        if (entry.kind === "reminders" || entry.kind === "pinned") {
          const isReminders = entry.kind === "reminders";
          const expanded = !entry.collapsed;
          const sessions = entry.sessions;
          return (
            <li
              key={`${entry.kind}-sessions`}
              data-pinned-sessions={isReminders ? undefined : ""}
              data-reminder-sessions={isReminders ? "" : undefined}
              className={`relative ${expanded || beforeUngrouped ? "mb-1" : ""}`}
            >
              <div className="overflow-hidden rounded-md bg-content/5">
                <FolderRow
                  folder={
                    isReminders
                      ? { name: "Reminders", customColor: REMINDERS_COLOR }
                      : { name: "Pinned" }
                  }
                  sessions={sessions}
                  expanded={expanded}
                  dropTarget={false}
                  busy={sessions.some((session) => busyIds.has(session.id))}
                  done={sessions.some((session) => doneIds.has(session.id))}
                  needsApproval={sessions.some((session) =>
                    approvalIds.has(session.id),
                  )}
                  groupIcon={
                    isReminders ? (
                      <Clock className="size-3.5" strokeWidth={1.75} />
                    ) : (
                      <Pin
                        className="size-3.5 text-content"
                        strokeWidth={1.75}
                      />
                    )
                  }
                  onToggle={
                    isReminders ? model.onToggleReminders : model.onTogglePinned
                  }
                />
                {expanded ? (
                  <ul className="flex flex-col gap-px p-1">
                    {sessions.map((session) => (
                      <SessionListItem
                        key={session.id}
                        session={session}
                        cwd={path}
                        motion={motion}
                      >
                        {withStarted(session, true)}
                      </SessionListItem>
                    ))}
                  </ul>
                ) : null}
              </div>
            </li>
          );
        }
        if (entry.kind === "folder") {
          const folder = entry.folder;
          const expanded = !folder.collapsed;
          const shellFill = folderShellFill(
            folder.colorIndex,
            folder.customColor,
          );
          const folderIndex = folderIds.indexOf(folder.id);
          const draggingFolder = folderSortable?.draggingId === folder.id;
          const showFolderDropStart =
            !!folderSortable?.draggingId &&
            folderSortable.toIndex === folderIndex &&
            folderSortable.fromIndex !== null &&
            folderSortable.toIndex < folderSortable.fromIndex;
          const showFolderDropEnd =
            !!folderSortable?.draggingId &&
            folderSortable.toIndex === folderIndex &&
            folderSortable.fromIndex !== null &&
            folderSortable.toIndex > folderSortable.fromIndex;
          return (
            <li
              key={folder.id}
              ref={
                folderSortable
                  ? (el) => folderSortable.setItemRef(folder.id, el)
                  : undefined
              }
              data-session-folder={folder.id}
              className={`relative ${
                expanded || beforeUngrouped ? "mb-1" : ""
              } ${draggingFolder ? "opacity-40" : ""}`}
            >
              {showFolderDropStart ? (
                <div className="pointer-events-none absolute inset-x-1 top-0 z-20 h-0.5 rounded-full bg-accent" />
              ) : null}
              {showFolderDropEnd ? (
                <div className="pointer-events-none absolute inset-x-1 bottom-0 z-20 h-0.5 rounded-full bg-accent" />
              ) : null}
              <div
                className={`overflow-hidden rounded-md ${
                  shellFill ? "" : "bg-content/5"
                }`}
                style={shellFill ? { background: shellFill } : undefined}
              >
                {renamingFolderId === folder.id ? (
                  <FolderRenameRow
                    folder={folder}
                    memberCount={entry.sessions.length}
                    dropTarget={dropTargetAt("folder", folder.id)}
                    onCommit={(name) => onCommitFolderRename(folder.id, name)}
                    onCancel={onCancelFolderRename}
                  />
                ) : (
                  <FolderRow
                    folder={folder}
                    sessions={entry.sessions}
                    expanded={expanded}
                    dropTarget={dropTargetAt("folder", folder.id)}
                    busy={entry.sessions.some((session) =>
                      busyIds.has(session.id),
                    )}
                    done={entry.sessions.some((session) =>
                      doneIds.has(session.id),
                    )}
                    needsApproval={entry.sessions.some((session) =>
                      approvalIds.has(session.id),
                    )}
                    onPointerDown={
                      folderSortable
                        ? (event) =>
                            folderSortable.onItemPointerDown(folder.id, event)
                        : undefined
                    }
                    onToggle={() => {
                      if (folderSortable?.consumeClick()) return;
                      onToggleFolder(folder.id);
                    }}
                    onContextMenu={
                      onFolderContextMenu
                        ? (event) => onFolderContextMenu(folder.id, event)
                        : undefined
                    }
                    onRename={
                      active ? () => onRenameFolder(folder.id) : undefined
                    }
                  />
                )}
                {expanded ? (
                  <>
                    <ul className="flex flex-col gap-px p-1">
                      {entry.sessions.map((session) => (
                        <SessionListItem
                          key={session.id}
                          session={session}
                          cwd={path}
                          motion={motion}
                        >
                          {withStarted(session, true)}
                        </SessionListItem>
                      ))}
                    </ul>
                    {canCreateInFolder && onNewInFolder ? (
                      <div className="border-t border-stroke p-1">
                        <button
                          type="button"
                          data-no-drag
                          data-tauri-drag-region="false"
                          title="New session"
                          aria-label="New session"
                          onClick={() => onNewInFolder(folder.id)}
                          className="relative flex w-full items-center gap-1 rounded-md border border-transparent px-2.5 py-1.5 text-left text-content-muted hover:bg-content/10 hover:text-content"
                        >
                          <Plus
                            className="size-3 shrink-0"
                            strokeWidth={1.75}
                          />
                          <span className="text-ui font-semibold leading-snug">
                            New session
                          </span>
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            </li>
          );
        }
        return (
          <SessionListItem
            key={entry.session.id}
            session={entry.session}
            cwd={path}
            motion={motion}
          >
            {withStarted(entry.session, false)}
          </SessionListItem>
        );
      })}
      {model.hasMore ? (
        <li className="list-none">
          <button
            type="button"
            onClick={model.onShowMore}
            className="flex h-7 w-full items-center rounded-md px-2 text-left text-ui-sm text-content-muted hover:bg-content/5 hover:text-content/70"
          >
            Show {remaining} more
          </button>
        </li>
      ) : null}
    </ul>
  );
}

function SessionListItem({
  session,
  cwd,
  motion,
  children,
}: {
  session: SessionSummary;
  cwd: string;
  motion: RefObject<SessionInsertMotion>;
  children: ReactNode;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const played = useRef(false);
  useLayoutEffect(() => {
    if (played.current) return;
    played.current = true;
    const state = motion.current;
    const fresh =
      state.cwd === cwd &&
      !state.seen.has(session.id) &&
      (session.createdAt === 0 ||
        Date.now() - session.createdAt < SESSION_INSERT_WINDOW_MS);
    state.seen.add(session.id);
    const el = ref.current;
    const content = el?.firstElementChild;
    if (
      !fresh ||
      !el ||
      !(content instanceof HTMLElement) ||
      typeof el.animate !== "function" ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const offset =
      el.offsetHeight +
      (parseFloat(getComputedStyle(el.parentElement ?? el).rowGap) || 0);
    const timing = {
      duration: 380,
      easing: "cubic-bezier(0.32, 0.72, 0, 1)",
    };
    for (
      let node: Element | null = el;
      node && !node.hasAttribute("data-session-list");
      node = node.parentElement
    ) {
      for (
        let below = node.nextElementSibling;
        below;
        below = below.nextElementSibling
      ) {
        if (!(below instanceof HTMLElement)) continue;
        below.animate(
          [{ transform: `translateY(${-offset}px)` }, { transform: "none" }],
          { ...timing, composite: "add" },
        );
      }
    }
    content.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 220,
      easing: "ease-out",
    });
  }, []);
  return <li ref={ref}>{children}</li>;
}

const CHILD_THREADS_INDENT_PX = 10;
const CHILD_THREADS_STEM_CLASS =
  "pointer-events-none absolute z-10 border-content/15";
const childThreadsStemX = (level: number) =>
  level === 0 ? 6 : level * CHILD_THREADS_INDENT_PX + 13;

function ChildThreadStems({ nesting }: { nesting: ChildThreadsNesting }) {
  const depth = nesting.depth;
  const stems: ReactNode[] = [];
  for (let level = 0; level < depth - 1; level += 1) {
    if (nesting.guideContinues?.[level] !== true) continue;
    stems.push(
      <span
        key={level}
        aria-hidden="true"
        className={`${CHILD_THREADS_STEM_CLASS} -inset-y-px border-l`}
        style={{ left: childThreadsStemX(level) }}
      />,
    );
  }
  if (depth > 0) {
    const parentX = childThreadsStemX(depth - 1);
    const glyphX = depth * CHILD_THREADS_INDENT_PX + 13;
    const hookWidth = Math.max(0, glyphX - 4 - parentX);
    stems.push(
      nesting.isLastChild ? (
        <span
          key="parent"
          aria-hidden="true"
          className={`${CHILD_THREADS_STEM_CLASS} -top-px h-[calc(50%+1px)] rounded-bl-md border-b border-l`}
          style={{ left: parentX, width: hookWidth }}
        />
      ) : (
        <span
          key="parent"
          aria-hidden="true"
          className={`${CHILD_THREADS_STEM_CLASS} -inset-y-px border-l`}
          style={{ left: parentX }}
        />
      ),
    );
  }
  if (nesting.childCount > 0 && !nesting.childrenCollapsed) {
    stems.push(
      <span
        key="own"
        aria-hidden="true"
        className={`${CHILD_THREADS_STEM_CLASS} top-[calc(50%+6px)] -bottom-px border-l`}
        style={{
          left: depth === 0 ? 16 : depth * CHILD_THREADS_INDENT_PX + 13,
        }}
      />,
    );
  }
  return <>{stems}</>;
}

const CHILD_THREADS_CHIP_TONE_CLASS: Record<ChildThreadsTone, string> = {
  waiting:
    "border-state-waiting-fg/35 bg-state-waiting-fg/15 text-state-waiting-fg",
  active: "border-state-working/30 bg-state-working/15 text-state-working",
  quiet: "border-content/15 text-content/55 hover:text-content",
};

function ChildThreadsChip({
  count,
  collapsed,
  tone,
  onToggle,
}: {
  count: number;
  collapsed: boolean;
  tone: ChildThreadsTone;
  onToggle: () => void;
}) {
  const label = collapsed
    ? `Show ${count} child ${count === 1 ? "session" : "sessions"}`
    : `Hide ${count} child ${count === 1 ? "session" : "sessions"}`;
  return (
    <button
      type="button"
      aria-expanded={!collapsed}
      aria-label={label}
      title={label}
      data-child-threads-chip
      data-no-drag
      data-tauri-drag-region="false"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onToggle();
      }}
      className={`group/child-chip z-20 grid size-4 shrink-0 cursor-pointer place-items-center rounded border text-ui-2xs font-semibold leading-none tabular-nums transition-colors outline-none focus-visible:ring-1 focus-visible:ring-ring/50 ${
        collapsed
          ? CHILD_THREADS_CHIP_TONE_CLASS[tone]
          : "border-content/15 bg-content/10 text-content/80"
      }`}
    >
      <span className="group-hover/child-chip:hidden group-focus-visible/child-chip:hidden">
        {count > 9 ? "9+" : count}
      </span>
      <ChevronDown
        className={`hidden size-3 group-hover/child-chip:block group-focus-visible/child-chip:block ${
          collapsed ? "-rotate-90" : ""
        }`}
        strokeWidth={1.75}
      />
    </button>
  );
}

export const SessionCard = memo(function SessionCard({
  session,
  isActive,
  isSelected,
  busy,
  done,
  linkedUpdate,
  reminderOverdue = false,
  needsApproval,
  dropTarget,
  splitDisabled = false,
  compact = false,
  dense = false,
  nested = false,
  startedCount = 0,
  startedOpen = false,
  startedInView = false,
  nesting,
  childThreadsTone = "quiet",
  onToggleChildThreads,
  modelInFooter = false,
  statusLabel,
  project,
  now,
  onSelect,
  onOpenWorkItem,
  onPrefetch,
  onPlaceOnPane,
  onListDrop,
  onListDropTargetChange,
  onContextMenu,
  onArchive,
  onRename,
  onDelete,
}: {
  session: SessionSummary;
  isActive: boolean;
  isSelected: boolean;
  busy: boolean;
  done: boolean;
  linkedUpdate: boolean;
  reminderOverdue?: boolean;
  needsApproval: boolean;
  dropTarget?: boolean;
  splitDisabled?: boolean;
  compact?: boolean;
  dense?: boolean;
  nested?: boolean;
  startedCount?: number;
  startedOpen?: boolean;
  startedInView?: boolean;
  nesting?: ChildThreadsNesting;
  childThreadsTone?: ChildThreadsTone;
  onToggleChildThreads?: (sessionId: string) => void;
  modelInFooter?: boolean;
  statusLabel?: string;
  project?: string;
  now: number;
  onSelect: (
    sessionId: string,
    event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  ) => void;
  onOpenWorkItem?: (item: LinkedWorkItem, sessionId: string) => void;
  onPrefetch?: (sessionId: string) => void;
  onPlaceOnPane?: (sessionId: string, targetId: string, edge: PaneEdge) => void;
  onListDrop?: (draggedId: string, target: SessionListDropTarget) => void;
  onListDropTargetChange?: (target: SessionListDropTarget | null) => void;
  onContextMenu?: (
    sessionId: string,
    e: ReactMouseEvent<HTMLDivElement>,
  ) => void;
  onArchive?: (sessionId: string, archived: boolean) => void;
  onRename?: (sessionId: string) => void;
  onDelete?: (sessionId: string) => void;
}) {
  const skipClickUntil = useRef(0);
  const prefetchTimer = useRef<number | null>(null);
  const previewAnchor = useRef<HTMLDivElement>(null);
  const previewCloseTimer = useRef<number | null>(null);
  const previewId = useId();
  const [previewOpen, setPreviewOpen] = useState(false);
  const orchestrationTooltipRootRef = useRef<HTMLDivElement>(null);
  const orchestrationTooltipId = useId();
  const [dragging, setDragging] = useState(false);
  const [orchestrationTooltipOpen, setOrchestrationTooltipOpen] =
    useState(false);
  const cancelPreviewClose = useCallback(() => {
    if (previewCloseTimer.current != null) {
      window.clearTimeout(previewCloseTimer.current);
      previewCloseTimer.current = null;
    }
  }, []);
  const closePreview = useCallback(() => {
    cancelPreviewClose();
    setPreviewOpen(false);
  }, [cancelPreviewClose]);
  const showPreview = () => {
    cancelPreviewClose();
    if (dense && !dragging) setPreviewOpen(true);
  };
  const schedulePreviewClose = () => {
    cancelPreviewClose();
    previewCloseTimer.current = window.setTimeout(closePreview, 120);
  };
  useEffect(() => cancelPreviewClose, [cancelPreviewClose]);
  const orchestration = session.orchestration;
  const draft = !!session.draft;
  const orchestrationExpanded =
    !!orchestration && (isActive || isSelected || busy);
  const expandable =
    dense &&
    !nested &&
    ((!!orchestration && !orchestrationExpanded) ||
      (startedCount > 0 && !startedOpen));
  const childChip =
    nesting && nesting.childCount > 0 && onToggleChildThreads ? (
      <ChildThreadsChip
        count={nesting.childCount}
        collapsed={nesting.childrenCollapsed}
        tone={childThreadsTone}
        onToggle={() => onToggleChildThreads(session.id)}
      />
    ) : null;
  const markHover = expandable ? " group-hover:hidden" : "";
  const modeStyle = orchestration
    ? MODE_COMMAND_STYLES[ORCHESTRATOR_COMMAND.name]
    : startedCount > 0
      ? MODE_COMMAND_STYLES[OPERATOR_COMMAND.name]
      : undefined;
  const modeLabel = orchestration
    ? `Orchestrator, ${orchestration.tasks.length} ${
        orchestration.tasks.length === 1 ? "agent" : "agents"
      }`
    : `Operator, started ${startedCount} ${
        startedCount === 1 ? "session" : "sessions"
      }`;
  const modeBadge =
    dense && !nested && modeStyle ? (
      <span
        role="img"
        title={modeLabel}
        aria-label={modeLabel}
        data-session-mode={orchestration ? "orchestrator" : "operator"}
        className={`grid size-4 shrink-0 place-items-center ${modeStyle.className}`}
      >
        <modeStyle.Icon className="size-3" strokeWidth={1.75} />
      </span>
    ) : null;
  const cardShown = useRef(false);
  useEffect(() => {
    cardShown.current = true;
  }, []);
  const orchestrationDone =
    orchestration?.tasks.filter((task) => task.status === "completed").length ??
    0;
  const title = sessionDisplayTitle(session.title, session.harness);
  const gitLabel = session.worktreeRemoved
    ? NO_BRANCH_LABEL
    : formatGitLabel(session.repo, session.branch);
  const time = formatRelativeAgo(session.updatedAt, now);
  const headerRow = !(compact && !orchestrationExpanded) && !modelInFooter;
  const model =
    compact && !orchestrationExpanded
      ? null
      : resolveModel(session.harness, session.model).name;
  const statusClass = needsApproval
    ? "text-state-waiting-fg"
    : busy
      ? "text-state-working"
      : done
        ? "text-state-done"
        : draft
          ? "text-content-muted"
          : "text-content-muted";
  const status = (
    <span
      className={`flex shrink-0 items-center gap-1 text-ui-xs tabular-nums ${statusClass}`}
    >
      {needsApproval ? (
        <>
          <CircleAlert className="size-3" strokeWidth={1.75} />
          <span>{orchestration ? "Needs input" : "Need approval"}</span>
        </>
      ) : busy ? (
        <>
          <TerminalSpinner className="inline-block w-3 select-none text-center text-ui-xs leading-none text-state-working" />
          <span>Working...</span>
        </>
      ) : done ? (
        <>
          <Check className="size-3" strokeWidth={2.25} />
          <span>Done</span>
        </>
      ) : draft ? (
        <>
          <CircleDashed className="size-3" strokeWidth={1.75} />
          <span>Draft</span>
        </>
      ) : (
        <span>{statusLabel ?? time}</span>
      )}
    </span>
  );

  const pullRequests = useThreadPullRequests(session.id);
  const [pullRequestsAnchor, setPullRequestsAnchor] =
    useState<HTMLElement | null>(null);
  const linkedWorkItem = session.linkedWorkItem;
  const linkedUpdateDot = linkedUpdate ? (
    <span
      title={`Linked ${linkedWorkItem?.kind === "pr" ? "PR" : "issue"} updated since this session`}
      aria-label="Linked work item updated"
      className="size-1.5 shrink-0 rounded-full bg-accent"
    />
  ) : null;
  const workItemBadge = linkedWorkItem ? (
    <button
      type="button"
      data-no-drag
      data-tauri-drag-region="false"
      title={`Open ${linkedWorkItem.kind === "pr" ? "PR" : "issue"} #${linkedWorkItem.number} beside this session (${MOD}-click for GitHub)`}
      aria-label={`Open ${linkedWorkItem.kind === "pr" ? "PR" : "issue"} #${linkedWorkItem.number}`}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (event.metaKey || event.ctrlKey) {
          void openUrl(linkedWorkItem.url).catch(() => undefined);
          return;
        }
        if (onOpenWorkItem) onOpenWorkItem(linkedWorkItem, session.id);
        else void openUrl(linkedWorkItem.url).catch(() => undefined);
      }}
      onAuxClick={(event) => {
        if (event.button !== 1) return;
        event.preventDefault();
        event.stopPropagation();
        void openUrl(linkedWorkItem.url).catch(() => undefined);
      }}
      className="flex shrink-0 cursor-pointer items-center gap-0.5 rounded px-0.5 text-ui-xs tabular-nums text-accent hover:underline"
    >
      {linkedWorkItem.kind === "pr" ? (
        <GitPullRequest className="size-3" strokeWidth={1.75} />
      ) : (
        <CircleDot className="size-3" strokeWidth={1.75} />
      )}
      {dense ? null : <span>#{linkedWorkItem.number}</span>}
    </button>
  ) : null;

  const pullRequestBadge =
    pullRequests.count > 0 && pullRequests.newestUrl ? (
      <button
        type="button"
        data-no-drag
        data-tauri-drag-region="false"
        title={
          pullRequests.count === 1
            ? "Open the pull request this thread mentions"
            : `Open the newest of ${pullRequests.count} pull requests this thread mentions`
        }
        aria-label={
          pullRequests.count === 1
            ? "1 pull request"
            : `${pullRequests.count} pull requests`
        }
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setPullRequestsAnchor(event.currentTarget);
        }}
        className="flex shrink-0 cursor-pointer items-center gap-0.5 rounded px-0.5 text-ui-xs tabular-nums text-accent hover:underline"
      >
        <GitPullRequest className="size-3" strokeWidth={1.75} />
        <span>{pullRequests.count}</span>
      </button>
    ) : null;

  const pullRequestsMenu = pullRequestsAnchor ? (
    <ThreadPullRequestsMenu
      sessionId={session.id}
      badge={pullRequests}
      anchor={pullRequestsAnchor}
      onDismiss={() => setPullRequestsAnchor(null)}
    />
  ) : null;

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      closePreview();
      onSelect(session.id, e);
      return;
    }
    if (e.key === "F2" && onRename) {
      e.preventDefault();
      onRename(session.id);
      return;
    }
    if ((e.key === "Delete" || e.key === "Backspace") && onDelete) {
      e.preventDefault();
      onDelete(session.id);
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (prefetchTimer.current != null) {
      window.clearTimeout(prefetchTimer.current);
      prefetchTimer.current = null;
    }
    onPrefetch?.(session.id);
    if (!onPlaceOnPane && !onListDrop) return;
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let active = false;
    let lastX = startX;
    let lastY = startY;
    let lastList: SessionListDropTarget | null = null;
    handle.setPointerCapture(pointerId);
    const restoreSelection = suppressTextSelection();

    const setListTarget = (next: SessionListDropTarget | null) => {
      if (lastList?.kind === next?.kind && lastList?.id === next?.id) return;
      lastList = next;
      onListDropTargetChange?.(next);
    };

    const onMove = (ev: PointerEvent) => {
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (!active) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
        active = true;
        setDragging(true);
        if (onPlaceOnPane) {
          setExternalPaneDrop({
            fromId: session.id,
            overId: null,
            edge: "left",
          });
        }
      }
      setListTarget(
        onListDrop
          ? sessionListDropFromPoint(ev.clientX, ev.clientY, session.id)
          : null,
      );
      if (!onPlaceOnPane) return;
      const over = paneDropFromPoint(ev.clientX, ev.clientY);
      if (!over || over.id === session.id) {
        setExternalPaneDrop({
          fromId: session.id,
          overId: over?.id === session.id ? session.id : null,
          edge: over?.edge ?? "left",
        });
        return;
      }
      setExternalPaneDrop({
        fromId: session.id,
        overId: over.id,
        edge: over.edge,
      });
    };

    const onUp = () => finish(true);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      finish(false);
    };

    function finish(commit: boolean) {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("keydown", onKey);
      restoreSelection();
      setDragging(false);
      setExternalPaneDrop(null);
      setListTarget(null);
      try {
        handle.releasePointerCapture(pointerId);
      } catch {
      }
      if (!active) return;
      skipClickUntil.current = performance.now() + 400;
      if (!commit) return;
      const listOver = onListDrop
        ? sessionListDropFromPoint(lastX, lastY, session.id)
        : null;
      if (listOver) {
        onListDrop?.(session.id, listOver);
        return;
      }
      const over = paneDropFromPoint(lastX, lastY);
      if (over && over.id !== session.id) {
        onPlaceOnPane?.(session.id, over.id, over.edge);
      }
    }

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("keydown", onKey);
  };

  useEffect(
    () => () => {
      if (prefetchTimer.current != null) {
        window.clearTimeout(prefetchTimer.current);
        prefetchTimer.current = null;
      }
    },
    [onPrefetch, session.id],
  );

  const schedulePrefetch = () => {
    if (!onPrefetch || prefetchTimer.current != null) return;
    prefetchTimer.current = window.setTimeout(() => {
      prefetchTimer.current = null;
      onPrefetch(session.id);
    }, SESSION_PREFETCH_DELAY_MS);
  };

  const cancelScheduledPrefetch = () => {
    if (prefetchTimer.current == null) return;
    window.clearTimeout(prefetchTimer.current);
    prefetchTimer.current = null;
  };

  const archiveLabel = session.archived ? "Unarchive" : "Archive";
  const splitDisabledAffordance = splitDisabled ? (
    <button
      type="button"
      data-remote-split-disabled
      data-no-drag
      data-tauri-drag-region="false"
      aria-disabled="true"
      aria-label={REMOTE_SPLIT_EXPLANATION}
      title={REMOTE_SPLIT_EXPLANATION}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      className="grid size-5 shrink-0 place-items-center rounded-md text-content/40 outline-none focus-visible:ring-1 focus-visible:ring-ring/50"
    >
      <PanelRightToggle className="size-3.5" strokeWidth={1.75} />
    </button>
  ) : null;
  const cardPaddingY = dense
    ? "py-[3px]"
    : orchestrationExpanded
      ? compact
        ? "pb-2.5 pt-1.5"
        : "pb-2.5 pt-2"
      : compact
        ? "py-1.5"
        : "py-2";

  return (
    <>
      <div className="group relative">
        <div
          ref={previewAnchor}
          title={dense ? undefined : title}
          data-session-card={session.id}
          data-orchestration-card={orchestration ? "true" : undefined}
          data-session-selected={isSelected ? "true" : undefined}
          data-reminder-due={reminderOverdue ? "true" : undefined}
          data-tauri-drag-region="false"
          onPointerDown={onPointerDown}
          onPointerDownCapture={closePreview}
          onPointerEnter={(event) => {
            schedulePrefetch();
            if (event.pointerType !== "touch") showPreview();
          }}
          onPointerLeave={() => {
            cancelScheduledPrefetch();
            if (previewOpen) schedulePreviewClose();
          }}
          onClick={(event) => {
            closePreview();
            if (performance.now() < skipClickUntil.current) return;
            onSelect(session.id, event);
          }}
          onContextMenu={(event) => {
            closePreview();
            onContextMenu?.(session.id, event);
          }}
          style={
            nesting && nesting.depth > 0
              ? {
                  paddingLeft: 6 + nesting.depth * CHILD_THREADS_INDENT_PX,
                }
              : undefined
          }
          className={`relative border flex w-full cursor-default select-none touch-none flex-col rounded-md ${nested ? "px-1.5" : dense ? "px-2" : "px-2.5"} text-left ${cardPaddingY} ${
            dragging ? "opacity-40" : ""
          } ${
            dropTarget
              ? "text-content border-transparent"
              : isSelected
                ? `bg-accent/15 text-content ${draft ? "border-content/30 border-dashed" : "border-transparent"}`
                : needsApproval
                  ? "bg-content/20 text-content border-content/30 border-dashed"
                  : isActive
                    ? `bg-selection text-content ${draft ? "border-content/30 border-dashed" : "border-transparent"}`
                    : draft
                      ? "border-content/25 border-dashed text-content/80 hover:bg-content/5 hover:text-content"
                      : `text-content/80 hover:text-content border-transparent ${
                          orchestrationExpanded && !dense
                            ? "bg-content/5 hover:bg-content/10"
                            : startedInView
                              ? "bg-content/5"
                              : "hover:bg-content/5"
                        }`
          } ${
            reminderOverdue && !dropTarget && !isSelected
              ? "ring-1 ring-inset ring-accent/45"
              : ""
          }`}
        >
          {dropTarget ? (
            <div className="pointer-events-none absolute inset-0 rounded-md bg-accent/20" />
          ) : null}
          {nesting ? <ChildThreadStems nesting={nesting} /> : null}
          <div
            role="button"
            tabIndex={0}
            aria-current={isActive ? "true" : undefined}
            aria-pressed={isSelected}
            data-session-select={session.id}
            aria-describedby={dense && previewOpen ? previewId : undefined}
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible")) showPreview();
            }}
            onBlur={closePreview}
            onKeyDown={onKeyDown}
            onMouseDown={(event) => {
              if (event.button !== 0) return;
              // EXTERNAL(Browser): Browser :focus-visible heuristics can trigger a focus ring
              // on Shift-click unless default focus behavior is prevented on pointer/mouse
              // interaction.
              event.preventDefault();
              const focused = event.currentTarget.ownerDocument.activeElement;
              if (focused instanceof HTMLElement) focused.blur();
            }}
            className="rounded-sm outline-none focus-visible:ring-1 focus-visible:ring-ring/50"
          >
            {dense ? (
              <span
                className={`relative flex min-w-0 items-center ${
                  nested ? "h-5 gap-1.5" : "h-6 gap-2"
                }`}
              >
                {childChip}
                {expandable ? (
                  <span className="hidden size-4 shrink-0 place-items-center text-content/60 group-hover:grid">
                    <ChevronDown className="size-3.5" strokeWidth={1.75} />
                  </span>
                ) : null}
                {busy ? (
                  <span
                    className={`grid size-4 shrink-0 place-items-center${markHover}`}
                  >
                    <TerminalSpinner
                      aria-label="Working"
                      className="inline-block w-3.5 select-none text-center text-ui-xs leading-none text-state-working"
                    />
                  </span>
                ) : done ? (
                  <span
                    className={`grid size-4 shrink-0 place-items-center${markHover}`}
                  >
                    <Check
                      role="img"
                      aria-label="Done"
                      className="size-3.5 text-state-done"
                      strokeWidth={2.25}
                    />
                  </span>
                ) : (
                  <HarnessIcon
                    harness={session.harness}
                    className={`${nested ? "size-3.5" : "size-4"} shrink-0${markHover}`}
                  />
                )}
                {session.pinned ? (
                  <Pin
                    className="-mx-0.5 size-3.5 shrink-0 text-content/45"
                    strokeWidth={1.75}
                  />
                ) : null}
                <ParticleText
                  text={title}
                  className={`line-clamp-1 min-w-0 flex-1 leading-tight ${
                    nested
                      ? `text-ui ${
                          isActive || isSelected
                            ? "text-content"
                            : "text-content/80 group-hover:text-content"
                        }`
                      : "text-ui font-medium text-content"
                  }`}
                />
                <span className="flex shrink-0 items-center gap-1">
                  {splitDisabledAffordance}
                  {linkedUpdateDot}
                  {workItemBadge}
                  {pullRequestBadge}
                  {pullRequestsMenu}
                  {modeBadge}
                  {session.automationId ? (
                    <span
                      data-automation-icon
                      role="img"
                      title="Started by an automation"
                      aria-label="Started by an automation"
                      className="grid size-4 shrink-0 place-items-center text-state-waiting-fg"
                    >
                      <Zap className="size-3" strokeWidth={1.75} />
                    </span>
                  ) : null}
                  {onArchive ? (
                    <button
                      type="button"
                      data-no-drag
                      data-tauri-drag-region="false"
                      title={archiveLabel}
                      aria-label={`${archiveLabel} ${title}`}
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        onArchive(session.id, !session.archived);
                      }}
                      className="-mr-[3px] hidden size-5 place-items-center rounded-md text-content/50 hover:bg-content/10 hover:text-content group-focus-within:grid group-hover:grid"
                    >
                      <Archive className="size-3 shrink-0" strokeWidth={1.75} />
                    </button>
                  ) : null}
                  <span
                    className={`flex items-center text-ui-xs tabular-nums text-content-muted ${
                      onArchive
                        ? "group-focus-within:hidden group-hover:hidden"
                        : ""
                    }`}
                  >
                    {needsApproval ? (
                      <CircleAlert
                        role="img"
                        aria-label={
                          orchestration ? "Needs input" : "Needs approval"
                        }
                        className="size-3.5 text-state-waiting-fg"
                        strokeWidth={1.75}
                      />
                    ) : draft ? (
                      <CircleDashed
                        role="img"
                        aria-label="Draft"
                        className="size-3.5"
                        strokeWidth={1.75}
                      />
                    ) : (
                      (statusLabel ?? time)
                    )}
                  </span>
                </span>
              </span>
            ) : null}
            {!dense && headerRow ? (
              <span className="relative flex items-center gap-2">
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <HarnessIcon
                    harness={session.harness}
                    className="size-3.5 shrink-0"
                  />
                  <span className="min-w-0 truncate text-ui-xs text-content-muted">
                    {model}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {linkedUpdateDot}
                  {status}
                </span>
              </span>
            ) : null}
            {dense ? null : (
              <span
                className={`relative flex min-w-0 items-center gap-1.5 ${
                  headerRow ? "mt-1" : ""
                }`}
              >
                {session.pinned ? (
                  <Pin
                    className="size-3 shrink-0 text-content/45"
                    strokeWidth={1.75}
                  />
                ) : null}
                <ParticleText
                  text={title}
                  className="line-clamp-1 text-ui font-semibold leading-snug text-content"
                />
                {headerRow ? null : (
                  <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
                    {linkedUpdateDot}
                    {status}
                  </span>
                )}
              </span>
            )}
          </div>
          {orchestrationExpanded && !dense ? (
            <OrchestrationSidebarAgents
              leadId={session.id}
              summary={orchestration!}
            />
          ) : null}
          {dense ? null : (
            <span className="relative mt-1 flex items-center gap-2">
              {project && !gitLabel ? (
                <span
                  className="flex min-w-0 flex-1 items-center gap-1 text-ui-xs text-content-muted"
                  title={session.cwd}
                >
                  <Folder className="size-3 shrink-0" strokeWidth={1.75} />
                  <span className="min-w-0 truncate">{project}</span>
                </span>
              ) : gitLabel ? (
                <span
                  className="flex min-w-0 flex-1 items-center gap-1 text-ui-xs text-content/45"
                  title={
                    session.worktreeCwd
                      ? `${gitLabel}\n${session.worktreeCwd}`
                      : gitLabel
                  }
                >
                  <GitBranch className="size-3 shrink-0" strokeWidth={1.75} />
                  <span className="min-w-0 truncate">
                    {project ? `${project} · ${gitLabel}` : gitLabel}
                  </span>
                </span>
              ) : (
                <span className="min-w-0 flex-1" />
              )}
              <span className="relative flex shrink-0 items-center gap-px">
                {splitDisabledAffordance}
                {modelInFooter && model ? (
                  <span
                    title={model}
                    className="flex min-w-0 items-center text-ui-xs text-content-muted"
                  >
                    <span className="max-w-0 truncate pr-0 opacity-0 transition-[max-width,opacity,padding] duration-200 ease-out group-focus-within:max-w-32 group-focus-within:pr-1.5 group-focus-within:opacity-100 group-hover:max-w-32 group-hover:pr-1.5 group-hover:opacity-100 motion-reduce:transition-none">
                      {model}
                    </span>
                    <HarnessIcon
                      harness={session.harness}
                      className="size-3.5 shrink-0"
                    />
                  </span>
                ) : null}
                {onArchive ? (
                  <button
                    type="button"
                    data-no-drag
                    data-tauri-drag-region="false"
                    title={archiveLabel}
                    aria-label={`${archiveLabel} ${title}`}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation();
                      onArchive(session.id, !session.archived);
                    }}
                    className="pointer-events-none grid size-5 place-items-center rounded-md text-content/50 opacity-0 hover:bg-content/10 hover:text-content group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
                  >
                    <Archive className="size-3 shrink-0" strokeWidth={1.75} />
                  </button>
                ) : null}
                {workItemBadge}
                {pullRequestBadge}
                {pullRequestsMenu}
                {session.automationId ? (
                  <span
                    data-automation-icon
                    role="img"
                    title="Started by an automation"
                    aria-label="Started by an automation"
                    className="grid size-5 -mr-1 shrink-0 place-items-center text-state-waiting-fg"
                  >
                    <Zap className="size-3" strokeWidth={1.75} />
                  </span>
                ) : null}
                {orchestration ? (
                  <div
                    ref={orchestrationTooltipRootRef}
                    className="relative shrink-0"
                    onMouseEnter={() => setOrchestrationTooltipOpen(true)}
                    onMouseLeave={() => setOrchestrationTooltipOpen(false)}
                  >
                    <button
                      type="button"
                      data-no-drag
                      data-tauri-drag-region="false"
                      data-orchestration-icon
                      aria-label={`Orchestrator, ${orchestration.tasks.length} ${
                        orchestration.tasks.length === 1
                          ? "subagent"
                          : "subagents"
                      }, ${orchestrationDone} done`}
                      aria-describedby={
                        orchestrationTooltipOpen
                          ? orchestrationTooltipId
                          : undefined
                      }
                      onPointerDown={(event) => event.stopPropagation()}
                      onFocus={() => setOrchestrationTooltipOpen(true)}
                      onBlur={() => setOrchestrationTooltipOpen(false)}
                      onClick={(event) => {
                        event.stopPropagation();
                        setOrchestrationTooltipOpen(false);
                        onSelect(session.id, event);
                      }}
                      className="grid size-5 shrink-0 place-items-center rounded-md text-content/55 hover:bg-content/6 hover:text-content"
                    >
                      <Share className="size-3" />
                    </button>
                  </div>
                ) : null}
              </span>
            </span>
          )}
        </div>
        {dense && previewOpen && previewAnchor.current ? (
          <SessionCardPreview
            anchor={previewAnchor.current}
            id={previewId}
            session={session}
            status={status}
            onClose={closePreview}
            onPointerEnter={cancelPreviewClose}
            onPointerLeave={schedulePreviewClose}
          />
        ) : null}
        {orchestration && orchestrationTooltipOpen ? (
          <Popover
            anchor={orchestrationTooltipRootRef}
            side="right"
            align="end"
            width={248}
            maxHeight={320}
            role="tooltip"
            id={orchestrationTooltipId}
            className="pointer-events-none overflow-y-auto p-2.5"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-ui-xs font-semibold text-content/85">
                Subagents
              </span>
              <span className="shrink-0 text-ui-2xs tabular-nums text-content-muted">
                {orchestrationDone}/{orchestration.tasks.length} done
              </span>
            </div>
            <div className="mt-1.5 flex flex-col gap-0.5">
              {orchestration.tasks.map((task) => {
                const label = orchestrationTaskLabel(task, orchestration);
                return (
                  <div
                    key={task.sessionId}
                    className="flex min-w-0 items-center gap-1.5 rounded-md px-1 py-1"
                  >
                    <HarnessIcon
                      harness={task.harness}
                      className="size-3.5 shrink-0 opacity-75"
                    />
                    <span className="min-w-0 flex-1 truncate text-ui-xs text-content/75">
                      {task.title}
                    </span>
                    <span
                      className={`shrink-0 text-ui-2xs ${
                        task.needsInput ||
                        task.status === "failed" ||
                        task.status === "blocked" ||
                        task.status === "interrupted"
                          ? "text-state-waiting-fg"
                          : label === "Working"
                            ? "text-state-working"
                            : task.status === "completed"
                              ? "text-state-done"
                              : "text-content-muted"
                      }`}
                    >
                      {label}
                    </span>
                  </div>
                );
              })}
            </div>
          </Popover>
        ) : null}
      </div>
      {orchestration && dense ? (
        <RevealHeight
          open={orchestrationExpanded}
          animateIn={cardShown.current}
        >
          <div>
            <OrchestrationSidebarAgents
              leadId={session.id}
              summary={orchestration}
              variant="tree"
            />
          </div>
        </RevealHeight>
      ) : null}
    </>
  );
});

function SessionRenameRow({
  session,
  isActive,
  needsApproval,
  onCommit,
  onCancel,
}: {
  session: SessionSummary;
  isActive: boolean;
  needsApproval: boolean;
  onCommit: (title: string) => void;
  onCancel: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const [value, setValue] = useState(() =>
    sessionDisplayTitle(session.title, session.harness),
  );

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  const finish = (success: boolean) => {
    if (finished.current) return;
    if (success) {
      const trimmed = value.trim();
      if (!trimmed) {
        onCancel();
        return;
      }
      finished.current = true;
      onCommit(trimmed);
      return;
    }
    finished.current = true;
    onCancel();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      finish(true);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      finish(false);
    }
  };

  return (
    <div
      className={`flex w-full flex-col rounded-md px-2.5 py-2 ${
        needsApproval
          ? "bg-state-waiting/10 text-content"
          : isActive
            ? "bg-selection text-content"
            : "text-content/80"
      }`}
    >
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={onKeyDown}
        className="w-full rounded bg-content/10 px-2 py-1 text-ui font-semibold leading-snug text-content outline-none ring-1 ring-accent/40"
      />
    </div>
  );
}

function DiffStat({
  additions,
  deletions,
}: {
  additions: number;
  deletions: number;
}) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLSpanElement>(null);
  const hasChanges = additions > 0 || deletions > 0;

  useLayoutEffect(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content) return;

    let availableWidth = 0;
    let textWidth = 0;
    let fontSize = parseFloat(content.style.fontSize) || 11;
    let frame = 0;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.target === container)
          availableWidth = entry.contentRect.width;
        else textWidth = entry.contentRect.width;
      }
      if (!availableWidth || !textWidth || frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const next = Math.max(
          0.1,
          Math.min(
            11,
            Math.floor((fontSize * availableWidth * 10) / textWidth) / 10,
          ),
        );
        if (next === fontSize) return;
        content.style.fontSize = `${next}px`;
        fontSize = next;
      });
    });
    observer.observe(container);
    observer.observe(content);
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [hasChanges]);

  if (additions <= 0 && deletions <= 0) return null;

  const label = [
    additions > 0 ? `+${formatInteger(additions)}` : "",
    deletions > 0 ? `-${formatInteger(deletions)}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <span
      ref={containerRef}
      title={`${label} uncommitted`}
      className="flex h-full w-full min-w-0 items-center justify-center overflow-hidden"
    >
      <span
        ref={contentRef}
        className="flex shrink-0 items-center gap-[0.55em] whitespace-nowrap font-sans text-ui-xs font-semibold tabular-nums"
      >
        {additions > 0 ? (
          <span className="text-diff-add-fg">
            +<TightDiffNumber value={additions} />
          </span>
        ) : null}
        {deletions > 0 ? (
          <span className="text-diff-del-fg">
            -<TightDiffNumber value={deletions} />
          </span>
        ) : null}
      </span>
    </span>
  );
}

function TightDiffNumber({ value }: { value: number }) {
  const [first, ...rest] = formatInteger(value).split(",");
  return (
    <>
      {first}
      {rest.map((part, index) => (
        <span key={index}>
          <span className="-mr-px">,</span>
          {part}
        </span>
      ))}
    </>
  );
}

function formatGitLabel(repo?: string, branch?: string): string {
  if (repo && branch) return `${repo}/${branch}`;
  return branch || repo || "";
}
