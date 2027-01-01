import { SettingsQuickMenu } from "./SettingsQuickMenu";
import { TeammatesRail } from "../../features/teammates/ui/TeammatesRail";
import type { Session } from "../../features/sessions/model/session";
import {
  AlertCircle,
  Archive,
  Search,
  BellOff,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Internet,
  Bot,
  ListBullet,
  MessageSquare,
  MoreHorizontal,
  Pin,
  PinOff,
  PenLine,
  Plus,
  SlidersHorizontal,
  X,
} from "../../shared/ui/icons";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { TerminalAgentSession } from "../../features/fleet/model/terminalAgentSessions";
import { sessionDisplayTitle } from "../../features/sessions/model/session";
import { useDragResize } from "../../shared/hooks/useDragResize";
import { beginLayoutTransition } from "../../shared/lib/layoutTransition";
import {
  canAnimateElement,
  canAnimateLayout,
  panelTiming,
} from "../../shared/lib/motion";
import { useLockOverscroll } from "../../shared/hooks/useLockOverscroll";
import { useProjectDiffStats } from "../../features/source-control/hooks/useProjectDiffStats";
import { useAnimatedReorder } from "../../shared/hooks/useAnimatedReorder";
import {
  loadProjectRailWidth,
  PROJECT_RAIL_WIDTH_DEFAULT,
  PROJECT_RAIL_WIDTH_MAX,
  PROJECT_RAIL_WIDTH_MIN,
  saveProjectRailWidth,
} from "../../features/settings/model/appearance";
import { basename, type GitDiffStats } from "../../platform/tauri/fs";
import { useTrafficLightsVisible } from "../../platform/tauri/useTrafficLightsVisible";
import { formatInteger } from "../../shared/lib/numbers";
import { pathKey, projectKey } from "../../shared/lib/paths";
import { remoteProjectThreadCount } from "../../features/projects/model/remoteProjectRemoval";
import {
  collectRailProjects,
  isRemoteProjectPath,
  loadPinnedProjects,
  loadProjectRailOrder,
  normalizeProjectPath,
  projectRailSections,
  sameProjectPath,
  savePinnedProjects,
  saveProjectRailOrder,
  subscribeProjectPathsChanged,
  syncProjectRailOrder,
  toggleProjectPin,
  type RecentProject,
} from "../../features/projects/model/recents";
import {
  loadTabGroupColors,
  loadTabGroupCustomColors,
  loadTabGroupLabels,
  resolveTabGroupLabel,
} from "../../features/workspace/model/tabGroups";
import {
  loadProjectGroupAssignments,
  loadProjectGroups,
  projectGroupColor,
  projectGroupIdForPath,
  reorderProjectGroups,
  updateProjectGroup,
  type ProjectGroup,
} from "../../features/projects/model/projectGroups";
import {
  lastProject,
  loadSpacesUi,
  orderedSpaceIds,
  reconcileSpaces,
  rememberProject,
  resolveActiveSpaceId,
  saveSpacesUi,
  type SpacesUiState,
} from "../../features/projects/model/spaces";
import type { LiveAgent } from "../../features/sessions/model/liveAgents";
import { LiveAgentsPreview } from "../../features/sessions/ui/LiveAgentsPreview";
import { ProjectDot } from "../../features/projects/ui/ProjectDot";
import { RailAction } from "./RailAction";
import { RAIL_ACTION_CLASS, RAIL_ROW_CLASS, RailRow, railStatus } from "./RailRow";
import { APP_VIEW_ICONS } from "./appViewIcons";
import {
  loadRailTools,
  loadRailView,
  RAIL_TOOL_IDS,
  saveRailView,
  toggleRailTool,
  type RailToolId,
} from "../model/railPreferences";
import { APP_VIEW_LABELS } from "../../features/workspace/model/appViewTabs";
import { ExplorerMenu } from "../../features/files/ui/ExplorerMenu";
import { useShortcutLabel } from "../../features/settings/model/useShortcutLabel";
import { MOD } from "../../platform/tauri/platform";
import { formatRelativeCompact } from "../../shared/lib/relativeTime";
import { useRailTooltip } from "./RailTooltip";
import { DevModeSlot, TabVisitNav } from "./TitleBar";
import { SidebarUpdateFooter, UpdateRailButton } from "./SidebarUpdate";
import type { InstalledUpdate } from "../model/updateNotice";
import { SettingsNav } from "./SettingsRail";
import { Shimmer } from "../../shared/ui/Shimmer";
import type { SettingsSectionId } from "../../features/settings/model/settings";
import { useNestAgentCreatedThreads } from "../../features/settings/model/displayPrefs";
import { InboxNotificationMenu } from "../../features/inbox/ui/InboxNotificationMenu";
import { notificationMuteStatus } from "../../features/notifications/ui/notificationMuteActions";
import { useProjectNotificationPreferences } from "../../features/notifications/hooks/useProjectNotificationPreferences";
import { useNotificationProjects } from "../../features/notifications/hooks/useNotificationProjects";
import { Popover } from "../../shared/ui/Popover";
import { OPEN_REMOTE_PROJECT_EVENT } from "../../features/connections/model/connections";
import {
  useRemoteMachineOnline,
  useRemoteMachines,
} from "../../features/connections/model/connections";
import { remoteProjectFor } from "../../features/connections/model/remoteProjects";
import { useProjectMenu } from "./useProjectMenu";
import { MonoRailSection, type MonoRailProps } from "./VibeRailSection";
import {
  useProjectHoverCard,
  type ProjectThreadStats,
} from "./ProjectHoverCard";
import { useProjectFolderMissing } from "../../features/projects/hooks/useProjectFolderMissing";
import { ProjectChats, type ProjectChatsModel } from "./ProjectChats";
import { NeedsYouSection } from "./NeedsYouSection";
import { RevealHeight } from "../../shared/ui/RevealHeight";
import { useSignatureDesign } from "../../features/themes/signature/effects";
import { LIST_PAGE_SIZE } from "../../shared/lib/listWindow";
import { useProjectRailExpanded } from "../../features/projects/model/projectRailExpanded";
import type { SessionSummary } from "../../features/sessions/data/sessionStore";
import { DEFAULT_SESSION_SIDEBAR_FILTERS } from "../../features/sessions/model/sessionFilters";
import {
  upcomingReminderSessionIds,
  type SessionReminder,
} from "../../features/sessions/model/sessionReminders";
import type { NeedsYouItem } from "../../features/sessions/model/needsYou";
import type { WorktreeFocus } from "../../features/source-control/model/worktreeFocus";

const RAIL_TOOL_LABELS = { ...APP_VIEW_LABELS, agents: "CLI Agent" };
const EMPTY_IDS: ReadonlySet<string> = new Set();
const EMPTY_SESSIONS: readonly SessionSummary[] = [];
const EMPTY_REMINDERS: readonly SessionReminder[] = [];
const EMPTY_NEEDS_YOU: readonly NeedsYouItem[] = [];

export type CrewRailProps = {
  mode: "Chat" | "Crew";
  onModeChange: (mode: "Chat" | "Crew") => void;
  activeTeammateId?: string | null;
  sessions?: readonly Session[];
  onStopSession?: (sessionId: string) => void;
  onOpenSettingsSection?: (section: SettingsSectionId) => void;
};

type Props = {
  visible?: boolean;
  closing?: boolean;
  animateOnMount?: boolean;
  collapseToWidth?: number;
  onCloseComplete?: () => void;
  headerless?: boolean;
  sharedWidth?: {
    width: number;
    min: number;
    max: () => number;
    onCommit: (width: number) => void;
  };
  cwd: string;
  onNewGeneralSession?: () => void;
  generalSessions?: readonly SessionSummary[];
  recentSessions?: readonly SessionSummary[];
  generalHistoryError?: boolean;
  onRetryGeneralHistory?: () => void;
  onSelectGeneralSession?: (id: string) => void;
  onPinRecentSession?: (id: string, pinned: boolean) => void;
  onArchiveGeneralSession?: (id: string, archived: boolean) => void;
  onSearch?: (trigger: HTMLButtonElement) => void;
  recents: RecentProject[];
  inboxUnseen?: boolean;
  busyPaths?: Iterable<string>;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  searchActive?: boolean;
  hubsActive?: boolean;
  onOpenHubs?: () => void;
  onOpenInbox?: () => void;
  inboxActive?: boolean;
  notesActive?: boolean;
  canvasActive?: boolean;
  onOpenCanvas?: () => void;
  onOpenTasks?: () => void;
  onOpenBoard?: () => void;
  tasksActive?: boolean;
  boardActive?: boolean;
  onOpenAutomations?: () => void;
  automationsActive?: boolean;
  onOpenAgents?: () => void;
  agentsActive?: boolean;
  onOpenPlugins?: () => void;
  onOpenUsage?: () => void;
  pluginsActive?: boolean;
  usageActive?: boolean;
  onTogglePanel?: () => void;
  onSelectProject: (path: string) => void;
  onOpenProject: () => void;
  onRemoveProject?: (
    path: string,
    options: { purgeData: boolean; hostAlreadyRemoved?: boolean },
  ) => void;
  onProjectRelocated?: (from: string, to: string) => void;
  liveAgents?: LiveAgent[];
  activeSessionId?: string;
  terminalAgentSessions?: readonly TerminalAgentSession[];
  activeTerminalAgentSessionId?: string;
  onSelectTerminalAgentSession?: (session: TerminalAgentSession) => void;
  onEndTerminalAgentSession?: (session: TerminalAgentSession) => void;
  onSelectAgent?: (sessionId: string) => void;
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
  crew?: CrewRailProps | undefined;
  projectSessions?: readonly SessionSummary[];
  loadedProjects?: ReadonlySet<string>;
  historyErrors?: ReadonlySet<string>;
  onEnsureProjectHistory?: (path: string) => void;
  reminders?: readonly SessionReminder[];
  busySessionIds?: ReadonlySet<string>;
  approvalSessionIds?: ReadonlySet<string>;
  unseenFinishedIds?: ReadonlySet<string>;
  needsYou?: readonly NeedsYouItem[];
  onOpenNeedsYou?: (item: NeedsYouItem) => void;
  now?: number;
  worktreeFocus?: WorktreeFocus;
  openSessions?: readonly SessionSummary[];
  collapsedChildParentIds?: ReadonlySet<string>;
  renderProjectChats?: (path: string, model: ProjectChatsModel) => ReactNode;
};

export function ProjectRail({
  visible = true,
  closing = false,
  animateOnMount = false,
  collapseToWidth = 0,
  onCloseComplete,
  headerless = false,
  sharedWidth,
  onNewGeneralSession,
  recentSessions,
  generalSessions = [],
  generalHistoryError = false,
  onRetryGeneralHistory,
  onSelectGeneralSession,
  onPinRecentSession,
  onArchiveGeneralSession,
  onSearch,
  cwd,
  recents,
  inboxUnseen = false,
  busyPaths,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  searchActive = false,
  hubsActive = false,
  onOpenHubs,
  onOpenInbox,
  inboxActive = false,
  notesActive = false,
  canvasActive = false,
  onOpenCanvas,
  onOpenTasks,
  onOpenBoard,
  tasksActive = false,
  boardActive = false,
  onOpenAutomations,
  automationsActive = false,
  onOpenAgents,
  agentsActive = false,
  onOpenPlugins,
  onOpenUsage,
  pluginsActive = false,
  usageActive = false,
  onTogglePanel,
  onSelectProject,
  onOpenProject,
  onRemoveProject,
  onProjectRelocated,
  liveAgents = [],
  activeSessionId,
  terminalAgentSessions,
  activeTerminalAgentSessionId,
  onSelectTerminalAgentSession,
  onEndTerminalAgentSession,
  onSelectAgent,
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
  crew,
  projectSessions = EMPTY_SESSIONS,
  loadedProjects,
  historyErrors,
  onEnsureProjectHistory,
  reminders = EMPTY_REMINDERS,
  busySessionIds = EMPTY_IDS,
  approvalSessionIds = EMPTY_IDS,
  unseenFinishedIds = EMPTY_IDS,
  needsYou = EMPTY_NEEDS_YOU,
  onOpenNeedsYou,
  now = Date.now(),
  worktreeFocus,
  openSessions = EMPTY_SESSIONS,
  collapsedChildParentIds,
  renderProjectChats,
}: Props) {
  const trafficLightsVisible = useTrafficLightsVisible();
  const nestChildThreads = useNestAgentCreatedThreads();
  const resize = useDragResize({
    min: sharedWidth?.min ?? PROJECT_RAIL_WIDTH_MIN,
    max:
      sharedWidth?.max ??
      (() =>
        Math.min(PROJECT_RAIL_WIDTH_MAX, Math.floor(window.innerWidth * 0.35))),
    defaultWidth: PROJECT_RAIL_WIDTH_DEFAULT,
    initial: sharedWidth?.width ?? loadProjectRailWidth(),
    onCommit: sharedWidth?.onCommit ?? saveProjectRailWidth,
  });
  const sharedWidthValue = sharedWidth?.width;
  const { setPaneWidth } = resize;
  useLayoutEffect(() => {
    if (visible && sharedWidthValue != null) setPaneWidth(sharedWidthValue);
  }, [visible, sharedWidthValue, setPaneWidth]);
  const [railOrder, setRailOrder] = useState(loadProjectRailOrder);
  const [pinnedPaths, setPinnedPaths] = useState(loadPinnedProjects);
  const [groupLabels, setGroupLabels] = useState(loadTabGroupLabels);
  const [groupColors, setGroupColors] = useState(loadTabGroupColors);
  const [groupCustomColors, setGroupCustomColors] = useState(
    loadTabGroupCustomColors,
  );
  const [projectGroups, setProjectGroups] = useState(loadProjectGroups);
  const [projectGroupAssignments, setProjectGroupAssignments] = useState(
    loadProjectGroupAssignments,
  );
  const [spacesUi, setSpacesUi] = useState<SpacesUiState>(loadSpacesUi);
  useEffect(
    () =>
      subscribeProjectPathsChanged(() => {
        setRailOrder(loadProjectRailOrder());
        setPinnedPaths(loadPinnedProjects());
        setGroupLabels(loadTabGroupLabels());
        setGroupColors(loadTabGroupColors());
        setGroupCustomColors(loadTabGroupCustomColors());
        setProjectGroups(loadProjectGroups());
        setProjectGroupAssignments(loadProjectGroupAssignments());
      }),
    [],
  );
  const allProjects = useMemo(
    () => collectRailProjects(recents, cwd),
    [cwd, recents],
  );
  const activeSpaceId = resolveActiveSpaceId(
    spacesUi.activeSpaceId,
    projectGroups.map((group) => group.id),
  );
  const activateSpace = (spaceId: string | null) => {
    setSpacesUi((prev) => {
      const next = { ...prev, activeSpaceId: spaceId };
      saveSpacesUi(next);
      return next;
    });
    if (!spaceId) return;
    updateProjectGroup(spaceId, (current) => ({
      ...current,
      collapsed: false,
    }));
    const remembered = lastProject(spacesUi, spaceId);
    const project = remembered ? allProjects.get(remembered) : undefined;
    if (project) onSelectProject(project.path);
  };
  const handleSelectProject = (path: string) => {
    onSelectProject(path);
    setSpacesUi((prev) => {
      const next = rememberProject(prev, activeSpaceId, pathKey(path));
      saveSpacesUi(next);
      return next;
    });
  };
  useEffect(() => {
    setSpacesUi((prev) => {
      const next = reconcileSpaces(
        prev,
        projectGroups.map((group) => group.id),
        projectGroupAssignments,
        {},
      );
      if (
        next.activeSpaceId === prev.activeSpaceId &&
        JSON.stringify(next.lastProjectIdBySpace) ===
          JSON.stringify(prev.lastProjectIdBySpace) &&
        JSON.stringify(next.lastThreadIdBySpace) ===
          JSON.stringify(prev.lastThreadIdBySpace)
      ) {
        return prev;
      }
      saveSpacesUi(next);
      return next;
    });
  }, [projectGroups, projectGroupAssignments]);
  const [inboxMenu, setInboxMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const sessionsByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const session of [...projectSessions, ...openSessions]) {
      const key = normalizeProjectPath(session.cwd);
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [openSessions, projectSessions]);
  const projectMenu = useProjectMenu({
    onRemoveProject,
    onOpenNotificationSettings,
    onProjectRelocated,
    onOpen: () => setInboxMenu(null),
    activeSpaceId,
    onActivateSpace: activateSpace,
    projectThreadCount: (path) =>
      isRemoteProjectPath(path)
        ? remoteProjectThreadCount(path)
        : (sessionsByProject.get(normalizeProjectPath(path)) ?? 0),
  });
  useEffect(() => {
    if (visible) return;
    projectMenu.dismiss();
    setInboxMenu(null);
    setRailMenu(null);
  }, [visible]);
  const notificationPreferences = useProjectNotificationPreferences();
  const notificationProjects = useNotificationProjects([...allProjects.keys()]);
  const menuTrigger = useRef<HTMLElement | null>(null);
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const muteStatuses = new Map<string, string | null>();
  for (const project of notificationProjects.projects) {
    const status = notificationMuteStatus(notificationPreferences[project.id]);
    for (const path of project.paths) muteStatuses.set(pathKey(path), status);
  }
  const sections = useMemo(
    () => projectRailSections(recents, cwd, railOrder, pinnedPaths),
    [cwd, pinnedPaths, railOrder, recents],
  );
  const groupedProjectSections = useMemo(() => {
    const byGroup = new Map<string, RecentProject[]>(
      projectGroups.map((group) => [group.id, []]),
    );
    const ungrouped: RecentProject[] = [];
    for (const project of sections.projects) {
      const groupId = projectGroupIdForPath(
        project.path,
        projectGroupAssignments,
      );
      const items = groupId ? byGroup.get(groupId) : undefined;
      if (items) items.push(project);
      else ungrouped.push(project);
    }
    const grouped = projectGroups.map((group) => ({
      group,
      items: byGroup.get(group.id) ?? [],
    }));
    const byId = new Map(grouped.map((entry) => [entry.group.id, entry]));
    const ordered = orderedSpaceIds(
      projectGroups.map((group) => group.id),
      activeSpaceId,
    )
      .filter((id): id is string => id !== null)
      .map((id) => byId.get(id))
      .filter((entry): entry is (typeof grouped)[number] => entry != null);
    return { ungrouped, grouped: ordered };
  }, [
    activeSpaceId,
    projectGroupAssignments,
    projectGroups,
    sections.projects,
  ]);
  const busy = useMemo(() => {
    const set = new Set<string>();
    for (const path of busyPaths ?? []) set.add(path);
    return set;
  }, [busyPaths]);

  const [chatLimits, setChatLimits] = useState<Record<string, number>>({});
  const projectsExpanded = useProjectRailExpanded(cwd, [...allProjects.keys()]);
  const projectThreads = useMemo(() => {
    const map = new Map<string, ProjectThreadStats>();
    for (const session of [...projectSessions, ...openSessions]) {
      const key = normalizeProjectPath(session.cwd);
      const entry = map.get(key) ?? { count: 0, lastActivity: 0 };
      entry.count += 1;
      entry.lastActivity = Math.max(entry.lastActivity, session.updatedAt);
      map.set(key, entry);
    }
    return map;
  }, [openSessions, projectSessions]);
  const terminalSessionsByProject = useMemo(() => {
    const map = new Map<string, TerminalAgentSession[]>();
    for (const session of terminalAgentSessions ?? []) {
      const key = normalizeProjectPath(session.cwd);
      const rows = map.get(key) ?? [];
      rows.push(session);
      map.set(key, rows);
    }
    return map;
  }, [terminalAgentSessions]);
  const chatsEnabled = visible && !settingsOpen && !!renderProjectChats;
  const chats: ProjectChatsSlot | null = chatsEnabled
    ? {
        isExpanded: (path) => projectsExpanded.isExpanded(path),
        toggle: (path) => projectsExpanded.toggle(path),
        expand: (path) => projectsExpanded.expand(path),
        hasChats: (path) => {
          const key = normalizeProjectPath(path);
          if (loadedProjects && !loadedProjects.has(key)) return true;
          return (
            (sessionsByProject.get(key) ?? 0) > 0 ||
            terminalSessionsByProject.has(key)
          );
        },
        render: (path) => (
          <ProjectChats
            key={path}
            path={path}
            sessions={projectSessions}
            loaded={
              loadedProjects
                ? loadedProjects.has(normalizeProjectPath(path))
                : true
            }
            failed={historyErrors?.has(normalizeProjectPath(path)) ?? false}
            filters={DEFAULT_SESSION_SIDEBAR_FILTERS}
            busyIds={busySessionIds}
            approvalIds={approvalSessionIds}
            doneIds={unseenFinishedIds}
            now={now}
            limit={chatLimits[normalizeProjectPath(path)] ?? LIST_PAGE_SIZE}
            reminderSessionIds={upcomingReminderSessionIds(reminders, now)}
            worktreeFocus={worktreeFocus}
            openSessions={openSessions}
            activeSessionId={activeSessionId ?? null}
            nestChildThreads={nestChildThreads}
            collapsedChildParentIds={collapsedChildParentIds}
            onEnsure={(next) => onEnsureProjectHistory?.(next)}
            onShowMore={(next) => {
              const key = normalizeProjectPath(next);
              setChatLimits((prev) => ({
                ...prev,
                [key]: (prev[key] ?? LIST_PAGE_SIZE) + LIST_PAGE_SIZE,
              }));
            }}
            render={(path, model) => {
              const terminalSessions = terminalSessionsByProject.get(
                normalizeProjectPath(path),
              );
              return (
                <>
                  {terminalSessions ? (
                    <ul
                      aria-label="CLI Agent sessions"
                      className="rail-indent flex flex-col gap-px"
                    >
                      {terminalSessions.map((session) => (
                        <li key={session.id}>
                          <RailRow
                            harness={session.harnessId}
                            title={session.title}
                            current={
                              activeTerminalAgentSessionId === session.id
                                ? "true"
                                : undefined
                            }
                            onSelect={() =>
                              onSelectTerminalAgentSession?.(session)
                            }
                            buttonProps={{
                              "data-terminal-agent-session": session.id,
                            }}
                            actions={
                              onEndTerminalAgentSession ? (
                                <button
                                  type="button"
                                  aria-label={`End CLI session ${session.title}`}
                                  title="End CLI session"
                                  onClick={() =>
                                    onEndTerminalAgentSession(session)
                                  }
                                  className={RAIL_ACTION_CLASS}
                                >
                                  <X className="size-3.5" aria-hidden="true" />
                                </button>
                              ) : null
                            }
                          />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {terminalSessions && !model.hasSessions && !model.error
                    ? null
                    : renderProjectChats?.(path, model)}
                </>
              );
            }}
          />
        ),
      }
    : null;

  useEffect(() => {
    setRailOrder((prev) => {
      const synced = syncProjectRailOrder(prev, allProjects);
      if (synced.join("\0") === prev.join("\0")) return prev;
      saveProjectRailOrder(synced);
      return synced;
    });
  }, [allProjects]);

  useEffect(() => {
    const pinned = loadPinnedProjects();
    const next = pinned.filter((path) => allProjects.has(path));
    if (next.length !== pinned.length) savePinnedProjects(next);
  }, [allProjects]);

  useEffect(() => {
    if (!projectMenu.isOpen) return;
    const onScroll = () => projectMenu.close();
    const scrollParent = scrollRef.current ?? window;
    scrollParent.addEventListener("scroll", onScroll, true);
    return () => scrollParent.removeEventListener("scroll", onScroll, true);
  }, [projectMenu.isOpen]);

  const onProjectContextMenu = (
    path: string,
    event: MouseEvent<HTMLElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.querySelector<HTMLButtonElement>("button")?.focus();
    projectMenu.open(path, event.clientX, event.clientY);
  };

  const reorderSubset = (
    fullOrder: string[],
    subsetOrder: string[],
    subsetPaths: Set<string>,
  ) => {
    const next: string[] = [];
    let subsetIndex = 0;
    for (const path of fullOrder) {
      if (!subsetPaths.has(path)) {
        next.push(path);
        continue;
      }
      if (subsetIndex < subsetOrder.length) {
        next.push(subsetOrder[subsetIndex++]);
      }
    }
    return next;
  };

  const onReorderPinned = (ids: string[]) => {
    const subset = new Set(sections.pinned.map((item) => item.path));
    const next = reorderSubset(railOrder, ids, subset);
    setRailOrder(next);
    saveProjectRailOrder(next);
  };

  const onReorderProjects = (ids: string[]) => {
    const subset = new Set(ids);
    const next = reorderSubset(railOrder, ids, subset);
    setRailOrder(next);
    saveProjectRailOrder(next);
  };

  const otherViewActive =
    searchActive ||
    hubsActive ||
    inboxActive ||
    notesActive ||
    canvasActive ||
    tasksActive ||
    boardActive ||
    usageActive ||
    automationsActive ||
    agentsActive ||
    pluginsActive ||
    !!monos?.activeId;
  const pinnedIds = sections.pinned.map((item) => item.path);
  const projectIds = groupedProjectSections.ungrouped.map((item) => item.path);
  const groupIds = groupedProjectSections.grouped.map(({ group }) => group.id);
  const groupSortable = useAnimatedReorder(groupIds, reorderProjectGroups, "y");
  const pinnedSortable = useAnimatedReorder(pinnedIds, onReorderPinned, "y");
  const projectSortable = useAnimatedReorder(
    projectIds,
    onReorderProjects,
    "y",
  );
  const [localMode, setLocalMode] = useState<"Chat" | "Crew">("Chat");
  const mode: "Chat" | "Crew" = crew?.mode ?? localMode;
  const setMode = (next: "Chat" | "Crew") => {
    if (crew) crew.onModeChange(next);
    else setLocalMode(next);
  };
  const [showMoreNavigation, setShowMoreNavigation] = useState(false);
  const generalIds = useMemo(() => new Set(generalSessions.map(s => s.id)), [generalSessions]);
  const [recentView, setRecentView] = useState(() => loadRailView() === "recent");
  const [railTools, setRailTools] = useState(loadRailTools);
  const [railMenu, setRailMenu] = useState<{
    kind: "view" | "tools";
    x: number;
    y: number;
  } | null>(null);
  const railMenuTrigger = useRef<HTMLElement | null>(null);
  const openRailMenu = (
    kind: "view" | "tools",
    trigger: HTMLElement,
    x: number,
    y: number,
  ) => {
    railMenuTrigger.current = trigger;
    projectMenu.close();
    setInboxMenu(null);
    setRailMenu({ kind, x, y });
  };
  const closeRailMenu = () => {
    setRailMenu(null);
    railMenuTrigger.current?.focus();
  };
  const searchShortcut = useShortcutLabel("App: Search", `${MOD}K`);
  const rowStatus = (session: SessionSummary) =>
    railStatus(
      session,
      now,
      approvalSessionIds.has(session.id),
      busySessionIds.has(session.id),
      unseenFinishedIds.has(session.id),
    );
  const toolProps: Record<
    RailToolId,
    { open?: () => void; active: boolean; optional?: boolean }
  > = {
    hubs: { open: onOpenHubs, active: hubsActive },
    inbox: { open: onOpenInbox, active: inboxActive },
    tasks: { open: onOpenTasks, active: tasksActive },
    board: { open: onOpenBoard, active: boardActive },
    automations: { open: onOpenAutomations, active: automationsActive },
    canvas: { open: onOpenCanvas, active: canvasActive, optional: true },
    agents: { open: onOpenAgents, active: agentsActive },
    plugins: { open: onOpenPlugins, active: pluginsActive },
    usage: { open: onOpenUsage, active: usageActive },
  };
  const availableTools = RAIL_TOOL_IDS.filter(
    (id) => !toolProps[id].optional || toolProps[id].open,
  );
  const missingHistory = useMemo(() =>
    !recentView || !loadedProjects ? [] : [...allProjects.keys()].filter(path =>
      !isRemoteProjectPath(path) && !loadedProjects.has(normalizeProjectPath(path))),
    [allProjects, recentView, loadedProjects]);
  const missingErrors = missingHistory.filter(path => historyErrors?.has(normalizeProjectPath(path)));
  useEffect(() => {
    if (!chatsEnabled || mode !== "Chat" || !onEnsureProjectHistory) return;
    for (const path of missingHistory) {
      if (!historyErrors?.has(normalizeProjectPath(path))) onEnsureProjectHistory(path);
    }
  }, [missingHistory, historyErrors, onEnsureProjectHistory, chatsEnabled, mode]);
  const recentGroups = useMemo(() => {
    if (!recentView) return [];
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const rows = recentSessions ?? [...projectSessions, ...generalSessions, ...openSessions];
    const unique = new Map(rows.map(s => [s.id, s]));
    const groups: Record<string, SessionSummary[]> = { Pinned: [], Today: [], Yesterday: [], Earlier: [] };
    for (const session of [...unique.values()].sort((a, b) => b.updatedAt - a.updatedAt)) {
      if (session.archived || session.sidebarHidden || session.draft) continue;
      const date = session.updatedAt;
      groups[session.pinned ? "Pinned" : date >= +today ? "Today" : date >= +yesterday ? "Yesterday" : "Earlier"].push(session);
    }
    return Object.entries(groups).filter(([, sessions]) => sessions.length);
  }, [recentView, recentSessions, projectSessions, generalSessions, openSessions, now]);
  const [showAllGeneralSessions, setShowAllGeneralSessions] = useState(false);
  const railTooltip = useRailTooltip();
  const railRendered = visible || closing;
  const railNavRef = useRef<HTMLElement | null>(null);
  const railInnerRef = useRef<HTMLDivElement | null>(null);
  const railBodyRef = useRef<HTMLDivElement | null>(null);
  const railAnimRef = useRef<Animation | null>(null);
  const railBodyAnimRef = useRef<Animation | null>(null);
  const railStartFrameRef = useRef(0);
  const railTransitionEndRef = useRef<(() => void) | null>(null);
  const wasRailVisibleRef = useRef(animateOnMount ? false : visible);
  const resizeWidthRef = useRef(resize.width);
  resizeWidthRef.current = resize.width;
  const onCloseCompleteRef = useRef(onCloseComplete);
  onCloseCompleteRef.current = onCloseComplete;
  const setPaneRef = resize.setPaneRef;
  const setNavRef = useCallback(
    (node: HTMLElement | null) => {
      railNavRef.current = node;
      setPaneRef(node);
    },
    [setPaneRef],
  );

  useLayoutEffect(() => {
    const nav = railNavRef.current;
    const inner = railInnerRef.current;
    const body = railBodyRef.current;

    if (!visible && !closing) {
      if (railStartFrameRef.current) {
        cancelAnimationFrame(railStartFrameRef.current);
        railStartFrameRef.current = 0;
      }
      railAnimRef.current?.cancel();
      railAnimRef.current = null;
      railBodyAnimRef.current?.cancel();
      railBodyAnimRef.current = null;
      if (nav) {
        nav.removeAttribute("data-rail-animating");
        nav.style.overflow = "";
        nav.style.width = `${resizeWidthRef.current}px`;
      }
      if (inner) inner.style.minWidth = "";
      railTransitionEndRef.current?.();
      railTransitionEndRef.current = null;
      wasRailVisibleRef.current = false;
      return;
    }

    if (wasRailVisibleRef.current === visible) return;
    wasRailVisibleRef.current = visible;

    const full = resizeWidthRef.current;
    const collapsedWidth = Math.min(collapseToWidth, full);
    const fadeTarget = collapsedWidth > 0 ? body : inner;
    const inFlight = railAnimRef.current;
    const fromWidth = inFlight && nav ? nav.getBoundingClientRect().width : null;
    const fromOpacity =
      inFlight && fadeTarget
        ? Math.min(
            1,
            Math.max(
              0,
              Number.parseFloat(getComputedStyle(fadeTarget).opacity) || 0,
            ),
          )
        : null;
    if (railStartFrameRef.current) {
      cancelAnimationFrame(railStartFrameRef.current);
      railStartFrameRef.current = 0;
    }
    inFlight?.cancel();
    railAnimRef.current = null;
    const previousBody = railBodyAnimRef.current;
    railBodyAnimRef.current = null;
    previousBody?.cancel();
    railTransitionEndRef.current?.();
    railTransitionEndRef.current = null;

    if (!canAnimateLayout(nav)) {
      const rail = railNavRef.current;
      if (rail) {
        rail.removeAttribute("data-rail-animating");
        rail.style.overflow = "";
        rail.style.width = `${resizeWidthRef.current}px`;
      }
      if (inner) inner.style.minWidth = "";
      if (!visible) onCloseCompleteRef.current?.();
      return;
    }

    const startWidth = fromWidth ?? (visible ? collapsedWidth : full);
    const endWidth = visible ? full : collapsedWidth;
    const endTransition = beginLayoutTransition();
    railTransitionEndRef.current = endTransition;
    nav.setAttribute("data-rail-animating", "");
    nav.style.overflow = "hidden";
    if (inner) inner.style.minWidth = `${full}px`;

    const timing = panelTiming(startWidth, endWidth, full - collapsedWidth, visible);
    const animation = nav.animate(
      [{ width: `${startWidth}px` }, { width: `${endWidth}px` }],
      timing,
    );
    let bodyAnimation: Animation | null = null;
    if (canAnimateElement(fadeTarget)) {
      const startOpacity = fromOpacity ?? (visible ? 0 : 1);
      const endOpacity = visible ? 1 : 0;
      const offset = (opacity: number) => collapsedWidth ? 0 : -12 * (1 - opacity);
      bodyAnimation = fadeTarget.animate(
        [startOpacity, endOpacity].map((opacity) => ({
          opacity,
          transform: `translate3d(${offset(opacity)}px, 0, 0)`,
        })),
        timing,
      );
      railBodyAnimRef.current = bodyAnimation;
    }
    railAnimRef.current = animation;
    if (
      typeof animation.pause === "function" &&
      typeof animation.play === "function"
    ) {
      animation.pause();
      bodyAnimation?.pause?.();
      railStartFrameRef.current = requestAnimationFrame(() => {
        railStartFrameRef.current = 0;
        if (railAnimRef.current !== animation) return;
        animation.play();
        bodyAnimation?.play?.();
      });
    }
    const finishRail = (cancelled: boolean) => {
      if (railAnimRef.current !== animation) return;
      if (visible) {
        railAnimRef.current = null;
        const body = railBodyAnimRef.current;
        railBodyAnimRef.current = null;
        body?.cancel();
      }
      nav.removeAttribute("data-rail-animating");
      nav.style.overflow = "";
      if (inner) inner.style.minWidth = "";
      if (visible) {
        nav.style.width = `${resizeWidthRef.current}px`;
        if (!cancelled) animation.cancel();
      } else {
        const body = railBodyAnimRef.current;
        railBodyAnimRef.current = null;
        body?.cancel();
      }
      railTransitionEndRef.current?.();
      railTransitionEndRef.current = null;
      if (!visible) onCloseCompleteRef.current?.();
    };
    animation.onfinish = () => finishRail(false);
    animation.oncancel = () => finishRail(true);
  }, [visible, closing, collapseToWidth]);

  useEffect(
    () => () => {
      if (railStartFrameRef.current) {
        cancelAnimationFrame(railStartFrameRef.current);
        railStartFrameRef.current = 0;
      }
      const railAnim = railAnimRef.current;
      railAnimRef.current = null;
      railAnim?.cancel();
      const railBodyAnim = railBodyAnimRef.current;
      railBodyAnimRef.current = null;
      railBodyAnim?.cancel();
      railTransitionEndRef.current?.();
      railTransitionEndRef.current = null;
    },
    [],
  );

  return (
    <nav
      ref={setNavRef}
      aria-label="Projects"
      data-tour="rail"
      inert={closing || undefined}
      className={`sidebar-surface relative shrink-0 flex-col border-r border-stroke ${
        railRendered ? "flex" : "hidden"
      } ${closing ? "pointer-events-none" : ""}`}
    >
      <div ref={railInnerRef} className="project-rail-surface flex min-h-0 flex-1 flex-col">
      {headerless ? null : (
        <div
          className="project-rail-header flex h-9 shrink-0 select-none items-center pr-1.5"
          data-tauri-drag-region="deep"
        >
          {trafficLightsVisible ? <div className="w-[78px] shrink-0" /> : null}
          <span
            data-testid="rail-wordmark"
            className="flex shrink-0 select-none items-center pl-1.5 text-ui font-semibold tracking-tight text-content/90"
          >
            VibeGrid
          </span>
          <DevModeSlot />
          <TabVisitNav
            canGoBack={canGoBack}
            canGoForward={canGoForward}
            onGoBack={onGoBack}
            onGoForward={onGoForward}
            onTogglePanel={settingsOpen ? undefined : onTogglePanel}
            panelActive
          />
        </div>
      )}

      <div className="project-rail-body flex min-h-0 flex-1">
        <div
          role="group"
          aria-label="Main navigation"
          {...railTooltip.handlers}
          className="project-tool-rail flex w-12 shrink-0 flex-col items-center"
        >
          <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="flex flex-col items-center gap-1 px-1.5 py-1.5">
              {availableTools.map((id) => {
                const { open, active } = toolProps[id];
                if (!railTools.includes(id) && !showMoreNavigation && !active)
                  return null;
                const inbox = id === "inbox";
                return (
                  <RailAction
                    key={id}
                    compact
                    label={RAIL_TOOL_LABELS[id]}
                    icon={APP_VIEW_ICONS[id]}
                    tourAnchor={inbox ? "inbox" : undefined}
                    onClick={open}
                    onOpenContextMenu={(x, y) => {
                      const trigger = document.activeElement as HTMLElement;
                      if (!inbox) {
                        openRailMenu("tools", trigger, x, y);
                        return;
                      }
                      menuTrigger.current = trigger;
                      projectMenu.close();
                      setRailMenu(null);
                      setInboxMenu({ x, y });
                    }}
                    active={active}
                    dot={inbox && inboxUnseen}
                    ariaLabel={
                      inbox && inboxUnseen
                        ? "PRs, new items"
                        : RAIL_TOOL_LABELS[id]
                    }
                  />
                );
              })}
              {showMoreNavigation ? (
                <RailAction
                  compact
                  label="Customize tools"
                  icon={SlidersHorizontal}
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    openRailMenu(
                      "tools",
                      event.currentTarget,
                      rect.right + 8,
                      rect.top,
                    );
                  }}
                />
              ) : null}
              <button
                type="button"
                data-rail-tip={
                  showMoreNavigation ? "Fewer tools" : "More tools"
                }
                aria-label={showMoreNavigation ? "Fewer tools" : "More tools"}
                aria-expanded={showMoreNavigation}
                onClick={() => setShowMoreNavigation((open) => !open)}
                className="grid size-8 shrink-0 place-items-center rounded-md text-content-muted hover:bg-content/10 hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                <MoreHorizontal className="size-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
          {settingsOpen ? (
            <UpdateRailButton
              update={updateNotice}
              onOpenWhatsNew={onOpenWhatsNew}
              onDismissUpdate={onDismissUpdate}
            />
          ) : null}
          <div className="shrink-0 p-2" data-rail-tip="Settings">
            <SettingsQuickMenu
              compact
              onOpenSettings={onOpenSettings}
              onSelectSection={onSelectSettingsSection}
            />
          </div>
          {railTooltip.tooltip}
        </div>
        <div ref={railBodyRef} className="flex min-w-0 flex-1 flex-col">
          {settingsOpen ? (
            <SettingsNav
              section={settingsSection}
              onSelect={(next) => onSelectSettingsSection?.(next)}
              onClose={() => onCloseSettings?.()}
            />
          ) : (
            <>
              <div className="rail-top flex shrink-0 items-center gap-1 px-2">
              <div
                role="group"
                aria-label="Workspace mode"
                data-mode={mode}
                className="rail-switcher flex min-w-0 flex-1"
              >
                {(["Chat", "Crew"] as const).map((name) => {
                  const Icon = name === "Chat" ? MessageSquare : Bot;
                  return (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={mode === name}
                      onClick={() => setMode(name)}
                      className="flex h-6 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md text-ui-sm font-medium text-content-muted hover:text-content focus-visible:outline-2 focus-visible:outline-ring aria-pressed:text-content"
                    >
                      <Icon aria-hidden className="size-3.5" strokeWidth={1.75} />
                      {name}
                    </button>
                  );
                })}
              </div>
              {onSelectGeneralSession ? (
                <button
                  type="button"
                  aria-label={`Browse sessions: ${recentView ? "Recent" : "By project"}`}
                  title="Browse sessions"
                  aria-haspopup="menu"
                  aria-expanded={railMenu?.kind === "view"}
                  disabled={mode !== "Chat"}
                  onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    openRailMenu(
                      "view",
                      event.currentTarget,
                      rect.left,
                      rect.bottom + 4,
                    );
                  }}
                  className="rail-view-button grid size-7 shrink-0 place-items-center rounded-md text-content-muted hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60 disabled:invisible"
                >
                  <ListBullet className="size-4" strokeWidth={1.75} />
                </button>
              ) : null}
              </div>
              {mode === "Crew" ? (
                <TeammatesRail
                  activeTeammateId={crew?.activeTeammateId ?? null}
                  recents={recents}
                  sessions={crew?.sessions ?? []}
                  onOpenSettingsSection={crew?.onOpenSettingsSection ?? onSelectSettingsSection}
                  onStopSession={crew?.onStopSession}
                />
              ) : null}
              <div hidden={mode !== "Chat"} className="rail-view flex min-h-0 flex-1 flex-col">
                <div className="rail-shortcuts flex shrink-0 gap-1 px-2">
                  {onNewGeneralSession ? (
                    <RailAction
                      label="New session"
                      icon={PenLine}
                      onClick={onNewGeneralSession}
                    />
                  ) : null}
                  {onSearch ? (
                    <RailAction
                      label="Search"
                      shortcut={searchShortcut}
                      icon={Search}
                      onClick={(event) => onSearch(event.currentTarget)}
                    />
                  ) : null}
                </div>
                <div
                  ref={(el) => {
                    lockOverscroll(el);
                    scrollRef.current = el;
                  }}
                  className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-none pb-2"
                >
                  {generalHistoryError ? (
                    <div role="alert" className="mx-4 my-2 text-xs text-content-muted">
                      Could not load recent chats. {onRetryGeneralHistory ? <button type="button" className="underline hover:text-content focus-visible:outline focus-visible:outline-1" onClick={onRetryGeneralHistory}>Try again</button> : null}
                    </div>
                  ) : null}
                  {recentView && onSelectGeneralSession ? (
                    <section aria-label="Recent sessions" className="px-2">
                      {missingErrors.length > 0 && <p role="alert" className="p-2 text-ui-sm text-content-muted">
                        Some sessions couldn’t load. <button type="button" className="underline" onClick={() => missingErrors.forEach(path => onEnsureProjectHistory?.(path))}>Retry</button>
                      </p>}
                      {missingHistory.length > missingErrors.length && <p role="status" className="p-2 text-ui-sm text-content-muted">Loading sessions…</p>}
                      {!missingHistory.length && !recentGroups.length && <p className="p-2 text-ui-sm text-content-muted">No recent sessions</p>}
                      {recentGroups.map(([label, sessions]) => (
                        <div key={label} className="flex flex-col gap-px">
                          <h3 className="rail-section-title px-2 pb-1 pt-3 leading-5">{label}</h3>
                          {sessions.map(s => (
                            <RailRow
                              key={s.id}
                              harness={s.harness}
                              status={rowStatus(s)}
                              title={sessionDisplayTitle(s.title, s.harness)}
                              detail={generalIds.has(s.id) ? "General chat" : [s.cwd.split(/[\\/]/).pop() || "General", s.branch].filter(Boolean).join(" · ")}
                              tooltip={generalIds.has(s.id) ? "General chat" : s.cwd}
                              time={formatRelativeCompact(s.updatedAt, now)}
                              current={!otherViewActive && activeSessionId === s.id ? "page" : undefined}
                              onSelect={() => onSelectGeneralSession(s.id)}
                              actions={
                                <>
                                  {onPinRecentSession && <button type="button" className={RAIL_ACTION_CLASS}
                                    aria-label={s.pinned ? "Unpin session" : "Pin session"}
                                    onClick={() => onPinRecentSession(s.id, !s.pinned)}>
                                    {s.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                                  </button>}
                                  {onArchiveGeneralSession && !approvalSessionIds.has(s.id) && !busySessionIds.has(s.id) &&
                                    <button type="button" className={RAIL_ACTION_CLASS}
                                      aria-label="Archive session" onClick={() => onArchiveGeneralSession(s.id, true)}>
                                      <Archive className="size-3.5" />
                                    </button>}
                                </>
                              }
                            />
                          ))}
                        </div>
                      ))}
                    </section>
                  ) : <>
                  {generalSessions.length > 0 && onSelectGeneralSession ? (
                    <section aria-label="Recent chats" className="mb-2 flex shrink-0 flex-col gap-px px-2">
                      <div className="rail-section-title px-2 pb-1 pt-1 leading-5">
                        Recent chats
                      </div>
                      {generalSessions
                        .slice(0, showAllGeneralSessions ? undefined : 12)
                        .map((session) => (
                          <RailRow
                            key={session.id}
                            harness={session.harness}
                            status={rowStatus(session)}
                            title={sessionDisplayTitle(
                              session.title,
                              session.harness,
                            )}
                            time={formatRelativeCompact(session.updatedAt, now)}
                            current={
                              session.id === activeSessionId && !otherViewActive
                                ? "page"
                                : undefined
                            }
                            onSelect={() => onSelectGeneralSession(session.id)}
                            actions={
                              onArchiveGeneralSession ? (
                                <button
                                  type="button"
                                  aria-label={`Archive ${sessionDisplayTitle(session.title, session.harness)}`}
                                  title="Archive session"
                                  onClick={() =>
                                    onArchiveGeneralSession(session.id, true)
                                  }
                                  className={RAIL_ACTION_CLASS}
                                >
                                  <Archive
                                    className="size-3.5"
                                    strokeWidth={1.75}
                                  />
                                </button>
                              ) : null
                            }
                          />
                        ))}
                      {generalSessions.length > 12 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setShowAllGeneralSessions((shown) => !shown)
                          }
                          className="self-start rounded-md py-1 pl-8 pr-2 text-left text-ui-sm text-content-muted hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                        >
                          {showAllGeneralSessions ? "Show less" : "Show more"}
                        </button>
                      ) : null}
                    </section>
                  ) : null}
                  <NeedsYouSection
                    items={needsYou}
                    onOpen={(item) => onOpenNeedsYou?.(item)}
                  />
                  {monos ? <MonoRailSection {...monos} /> : null}

                  {sections.pinned.length > 0 ? (
                    <ProjectSection
                      label="Pinned"
                      items={sections.pinned}
                      muteStatuses={muteStatuses}
                      cwd={cwd}
                      busy={busy}
                      statsEnabled={visible}
                      sortable={pinnedSortable}
                      pinned
                      searchActive={otherViewActive}
                      onSelect={handleSelectProject}
                      onTogglePin={toggleProjectPin}
                      onContextMenu={onProjectContextMenu}
                      onOpenMenu={projectMenu.open}
                      groupLabels={groupLabels}
                      chats={chats}
                      threads={projectThreads}
                      now={now}
                    />
                  ) : null}

                  {projectGroups.length > 0 ? (
                    <div className="mb-2 shrink-0">
                      <ProjectSectionHeader
                        label="Groups"
                        onAddGroup={(x, y) => projectMenu.createGroup(x, y)}
                      />
                      <div className="flex flex-col gap-px px-2">
                        {groupedProjectSections.grouped.map(
                          ({ group, items }) => (
                            <ProjectGroupSection
                              key={group.id}
                              group={group}
                              active={group.id === activeSpaceId}
                              groupSortable={groupSortable}
                              items={items}
                              muteStatuses={muteStatuses}
                              cwd={cwd}
                              busy={busy}
                              statsEnabled={visible}
                              searchActive={otherViewActive}
                              onSelect={handleSelectProject}
                              onTogglePin={toggleProjectPin}
                              onContextMenu={onProjectContextMenu}
                              onOpenMenu={projectMenu.open}
                              onReorder={onReorderProjects}
                              onToggleCollapsed={() =>
                                updateProjectGroup(group.id, (current) => ({
                                  ...current,
                                  collapsed: !current.collapsed,
                                }))
                              }
                              onOpenGroupMenu={(x, y) =>
                                projectMenu.openGroupMenu(group.id, x, y)
                              }
                              groupLabels={groupLabels}
                              chats={chats}
                              threads={projectThreads}
                              now={now}
                            />
                          ),
                        )}
                      </div>
                    </div>
                  ) : null}

                  <ProjectSection
                    label="Projects"
                    items={groupedProjectSections.ungrouped}
                    muteStatuses={muteStatuses}
                    emptyLabel={
                      sections.projects.length === 0 && projectGroups.length === 0
                        ? "No projects yet"
                        : undefined
                    }
                    onAdd={onOpenProject}
                    cwd={cwd}
                    busy={busy}
                    statsEnabled={visible}
                    sortable={projectSortable}
                    pinned={false}
                    searchActive={otherViewActive}
                    onSelect={handleSelectProject}
                    onTogglePin={toggleProjectPin}
                    onContextMenu={onProjectContextMenu}
                    onOpenMenu={projectMenu.open}
                    groupLabels={groupLabels}
                    chats={chats}
                    threads={projectThreads}
                    now={now}
                  />
                  </>}
                </div>
              </div>
              <LiveAgentsPreview
                agents={liveAgents}
                activeSessionId={activeSessionId}
                onSelect={onSelectAgent}
                groupLabels={groupLabels}
                groupColors={groupColors}
                groupCustomColors={groupCustomColors}
              />
              <SidebarUpdateFooter
                update={updateNotice}
                onOpenWhatsNew={onOpenWhatsNew}
                onDismissUpdate={onDismissUpdate}
              />
            </>
          )}
        </div>
      </div>
      </div>
      {visible ? projectMenu.element : null}
      {visible && railMenu ? (
        <ExplorerMenu
          x={railMenu.x}
          y={railMenu.y}
          width={200}
          ariaLabel={
            railMenu.kind === "view" ? "Browse sessions" : "Customize tools"
          }
          items={
            railMenu.kind === "view"
              ? [
                  {
                    kind: "item",
                    id: "projects",
                    label: "By project",
                    checked: !recentView,
                  },
                  {
                    kind: "item",
                    id: "recent",
                    label: "Recent",
                    checked: recentView,
                  },
                ]
              : availableTools.map((id) => ({
                  kind: "item" as const,
                  id,
                  label: RAIL_TOOL_LABELS[id],
                  checked: railTools.includes(id),
                }))
          }
          onPick={(id) => {
            if (railMenu.kind === "tools") {
              setRailTools((tools) => toggleRailTool(tools, id as RailToolId));
              return;
            }
            const next = id === "recent" ? "recent" : "projects";
            saveRailView(next);
            setRecentView(next === "recent");
            scrollRef.current?.scrollTo?.(0, 0);
            closeRailMenu();
          }}
          onClose={closeRailMenu}
        />
      ) : null}
      {visible && inboxMenu ? (
        <InboxNotificationMenu
          {...inboxMenu}
          projectPaths={[...allProjects.keys()]}
          onOpenSettings={onOpenNotificationSettings}
          onClose={() => {
            setInboxMenu(null);
            menuTrigger.current?.focus();
          }}
        />
      ) : null}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize project sidebar"
        aria-valuenow={resize.width}
        aria-valuemin={PROJECT_RAIL_WIDTH_MIN}
        aria-valuemax={PROJECT_RAIL_WIDTH_MAX}
        className={`absolute inset-y-0 -right-px z-10 w-1.5 cursor-col-resize touch-none ${
          headerless
            ? ""
            : resize.dragging
              ? "bg-content/15"
              : "hover:bg-content/10"
        }`}
        onPointerDown={resize.onPointerDown}
        onDoubleClick={resize.onDoubleClick}
      />
    </nav>
  );
}

type SortableHandle = ReturnType<typeof useAnimatedReorder>;

type ProjectChatsSlot = {
  isExpanded: (path: string) => boolean;
  toggle: (path: string) => void;
  expand: (path: string) => void;
  hasChats: (path: string) => boolean;
  render: (path: string) => ReactNode;
};

function ProjectSection({
  label,
  items,
  muteStatuses,
  emptyLabel,
  onAdd,
  cwd,
  busy,
  statsEnabled,
  sortable,
  pinned,
  searchActive,
  onSelect,
  onTogglePin,
  onContextMenu,
  onOpenMenu,
  groupLabels,
  chats,
  threads,
  now,
}: {
  label: string;
  items: RecentProject[];
  muteStatuses: ReadonlyMap<string, string | null>;
  emptyLabel?: string;
  onAdd?: () => void;
  cwd: string;
  busy: Set<string>;
  statsEnabled: boolean;
  sortable: SortableHandle;
  pinned: boolean;
  searchActive: boolean;
  onSelect: (path: string) => void;
  onTogglePin: (path: string) => void;
  onContextMenu: (path: string, event: MouseEvent<HTMLElement>) => void;
  onOpenMenu: (path: string, x: number, y: number) => void;
  groupLabels: Record<string, string>;
  chats?: ProjectChatsSlot | null;
  threads?: ReadonlyMap<string, ProjectThreadStats>;
  now?: number;
}) {
  return (
    <div className="shrink-0 mb-3">
      <ProjectSectionHeader label={label} onAdd={onAdd} />
      {items.length === 0 && emptyLabel ? (
        <p className="px-4 pb-1 text-ui-xs leading-tight text-content-muted">
          {emptyLabel}
        </p>
      ) : null}
      <div className="flex flex-col gap-px px-2">
        {items.map((item) => (
          <ProjectCard
            key={item.path}
            item={item}
            muteStatus={muteStatuses.get(pathKey(item.path)) ?? undefined}
            selected={!searchActive && sameProjectPath(item.path, cwd)}
            busy={isBusyPath(item.path, busy)}
            statsEnabled={statsEnabled}
            pinned={pinned}
            sortable={sortable}
            onSelect={onSelect}
            onTogglePin={onTogglePin}
            onContextMenu={onContextMenu}
            onOpenMenu={onOpenMenu}
            groupLabels={groupLabels}
            chats={chats}
            threads={threads?.get(normalizeProjectPath(item.path))}
            now={now ?? Date.now()}
          />
        ))}
      </div>
    </div>
  );
}

function ProjectSectionHeader({
  label,
  onAdd,
  onAddGroup,
}: {
  label: string;
  onAdd?: () => void;
  onAddGroup?: (x: number, y: number) => void;
}) {
  return (
    <div className="flex items-center gap-1 px-3 pb-1 pt-1">
      <span className="rail-section-title min-w-0 flex-1 truncate px-1 leading-5">
        {label}
      </span>
      {onAddGroup ? (
        <button
          type="button"
          title="New project group"
          aria-label="New project group"
          onClick={(event) => {
            const rect = event.currentTarget.getBoundingClientRect();
            onAddGroup(rect.left, rect.bottom);
          }}
          className={RAIL_ACTION_CLASS}
        >
          <FolderPlus className="size-3.5" strokeWidth={1.75} />
        </button>
      ) : null}
      {onAdd ? <AddProjectButton onOpenFolder={onAdd} /> : null}
    </div>
  );
}

function ProjectGroupSection({
  group,
  active = false,
  groupSortable,
  items,
  muteStatuses,
  cwd,
  busy,
  statsEnabled,
  searchActive,
  onSelect,
  onTogglePin,
  onContextMenu,
  onOpenMenu,
  onReorder,
  onToggleCollapsed,
  onOpenGroupMenu,
  groupLabels,
  chats,
  threads,
  now,
}: {
  group: ProjectGroup;
  active?: boolean;
  groupSortable: SortableHandle;
  items: RecentProject[];
  muteStatuses: ReadonlyMap<string, string | null>;
  cwd: string;
  busy: Set<string>;
  statsEnabled: boolean;
  searchActive: boolean;
  onSelect: (path: string) => void;
  onTogglePin: (path: string) => void;
  onContextMenu: (path: string, event: MouseEvent<HTMLElement>) => void;
  onOpenMenu: (path: string, x: number, y: number) => void;
  onReorder: (ids: string[]) => void;
  onToggleCollapsed: () => void;
  onOpenGroupMenu: (x: number, y: number) => void;
  groupLabels: Record<string, string>;
  chats?: ProjectChatsSlot | null;
  threads?: ReadonlyMap<string, ProjectThreadStats>;
  now?: number;
}) {
  const sortable = useAnimatedReorder(
    items.map((item) => item.path),
    onReorder,
    "y",
  );
  const countLabel = `${items.length} ${items.length === 1 ? "project" : "projects"}`;
  const expanded = !group.collapsed;
  const openMenu = (target: HTMLElement, x?: number, y?: number) => {
    const rect = target.getBoundingClientRect();
    onOpenGroupMenu(x ?? rect.left, y ?? rect.bottom);
  };

  return (
    <div
      ref={(el) => groupSortable.setItemRef(group.id, el)}
      className={`reorder-item relative shrink-0 overflow-hidden rounded-md ${
        expanded ? "mb-1.5" : ""
      }`}
      data-project-group={group.id}
      role="group"
      aria-label={group.name}
    >
      <div
        className={`${RAIL_ROW_CLASS} project-reorder-item cursor-default touch-none px-2`}
        onPointerDown={(event) =>
          groupSortable.onItemPointerDown(group.id, event)
        }
        onContextMenu={(event) => {
          event.preventDefault();
          event.currentTarget
            .querySelector<HTMLButtonElement>("button")
            ?.focus();
          openMenu(event.currentTarget, event.clientX, event.clientY);
        }}
      >
        <button
          type="button"
          aria-expanded={!group.collapsed}
          aria-label={`${group.name}, ${countLabel}`}
          title={`${group.name} · ${countLabel}`}
          onClick={() => {
            if (groupSortable.consumeClick()) return;
            onToggleCollapsed();
          }}
          className="flex min-w-0 flex-1 cursor-default items-center gap-2 text-left focus-visible:outline-none"
        >
          <div className="grid size-4 shrink-0 place-items-center">
            {group.collapsed ? (
              <>
                <span
                  data-group-dot
                  className="grid size-4 place-items-center group-hover:hidden group-has-[button:focus-visible]:hidden"
                >
                  <ProjectDot
                    color={projectGroupColor(group)}
                    className="size-3"
                  />
                </span>
                <ChevronRight
                  data-group-chevron
                  className="hidden size-3.5 group-hover:block group-has-[button:focus-visible]:block"
                  strokeWidth={1.75}
                />
              </>
            ) : (
              <ChevronDown
                data-group-chevron
                className="size-3.5"
                strokeWidth={1.75}
              />
            )}
          </div>
          <span className={nameClassName}>{group.name}</span>
          {active ? (
            <span
              data-active-space
              className="shrink-0 text-xs font-normal text-content-muted"
            >
              · Active
            </span>
          ) : null}
          <span aria-hidden className="rail-row-trailing rail-row-swap text-ui-xs tabular-nums">
            {group.collapsed ? items.length : null}
          </span>
        </button>
        <span className="rail-row-actions">
        <button
          type="button"
          data-no-drag
          title="Group options"
          aria-label={`${group.name} group options`}
          aria-haspopup="menu"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            openMenu(event.currentTarget);
          }}
          className={RAIL_ACTION_CLASS}
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </button>
        </span>
      </div>
      {expanded ? (
        <div data-project-group-items className="rail-indent flex flex-col gap-px pt-px">
          {items.map((item) => (
            <ProjectCard
              key={item.path}
              item={item}
              muteStatus={muteStatuses.get(pathKey(item.path)) ?? undefined}
              selected={!searchActive && sameProjectPath(item.path, cwd)}
              busy={isBusyPath(item.path, busy)}
              statsEnabled={statsEnabled}
              pinned={false}
              sortable={sortable}
              onSelect={onSelect}
              onTogglePin={onTogglePin}
              onContextMenu={onContextMenu}
              onOpenMenu={onOpenMenu}
              groupLabels={groupLabels}
              chats={chats}
              threads={threads?.get(normalizeProjectPath(item.path))}
              now={now ?? Date.now()}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

const nameClassName =
  "min-w-0 flex-1 truncate text-ui font-medium leading-tight";

function ProjectCard({
  item,
  muteStatus,
  selected,
  busy,
  statsEnabled,
  pinned,
  sortable,
  onSelect,
  onTogglePin,
  onContextMenu,
  onOpenMenu,
  groupLabels,
  chats,
  threads,
  now,
}: {
  item: RecentProject;
  muteStatus?: string;
  selected: boolean;
  busy: boolean;
  statsEnabled: boolean;
  pinned: boolean;
  sortable: SortableHandle;
  onSelect: (path: string) => void;
  onTogglePin: (path: string) => void;
  onContextMenu: (path: string, event: MouseEvent<HTMLElement>) => void;
  onOpenMenu: (path: string, x: number, y: number) => void;
  groupLabels: Record<string, string>;
  chats?: ProjectChatsSlot | null;
  threads?: ProjectThreadStats;
  now?: number;
}) {
  const fallbackName = basename(item.path);
  const key = projectKey(item.path);
  const name = resolveTabGroupLabel(key, groupLabels, fallbackName);
  const diffEnabled = statsEnabled && Boolean(item.path) && item.path !== "~";
  const stats = useProjectDiffStats(item.path, diffEnabled);
  const missing = useProjectFolderMissing(item.path);
  const files = stats?.files ?? 0;
  const additions = stats?.additions ?? 0;
  const deletions = stats?.deletions ?? 0;
  const hasChanges = files > 0 || additions > 0 || deletions > 0;
  const remote = remoteProjectFor(item.path);
  const { machines } = useRemoteMachines(!!remote);
  const machine = remote
    ? machines.find((entry) => entry.environmentId === remote.environmentId)
    : undefined;
  const online = useRemoteMachineOnline(machine?.id);
  const connection = !remote
    ? ""
    : !machine
      ? "Machine not connected on this computer"
      : online === undefined
        ? "Connecting"
        : online
          ? "Connected"
          : "Reconnecting";
  const hover = useProjectHoverCard(
    item.path,
    name,
    threads,
    now ?? Date.now(),
    !remote,
    { additions, deletions },
  );
  const cardTitle = projectCardTitle(
    remote
      ? `${remote.cwd} on ${machine?.name ?? "another machine"} (${connection})`
      : item.path,
    name,
    stats,
    busy,
  );
  const cardAriaLabel = projectCardAriaLabel(name, stats, busy, machine?.name);
  const labelClassName = machine
    ? "min-w-0 max-w-[75%] shrink-0 truncate text-ui font-medium leading-tight"
    : nameClassName;
  const expanded = chats ? chats.isExpanded(item.path) : false;
  const signature = useSignatureDesign();
  const hasChats = chats ? chats.hasChats(item.path) : false;
  const FolderGlyph = expanded ? FolderOpen : Folder;
  const chatsId = `project-chats-${projectKey(item.path)}`;

  return (
    <div
      ref={(el) => sortable.setItemRef(item.path, el)}
      data-project-card={item.path}
      className="reorder-item relative flex flex-col rounded-md"
    >
      <div
        ref={hover.rowRef}
        data-selected={selected || undefined}
        onPointerEnter={hover.handlers.onPointerEnter}
        onPointerLeave={hover.handlers.onPointerLeave}
        className={`${RAIL_ROW_CLASS} project-reorder-item cursor-default touch-none gap-2 px-2`}
        onPointerDown={(event) => {
          hover.handlers.onPointerDown();
          if (event.button !== 0) return;
          if ((event.target as HTMLElement | null)?.closest("[data-no-drag]")) {
            return;
          }
          sortable.onItemPointerDown(item.path, event);
        }}
        onClick={(event) => {
          if ((event.target as HTMLElement | null)?.closest("[data-no-drag]")) {
            return;
          }
          if (sortable.consumeClick()) return;
          onSelect(item.path);
          if (chats && !expanded && hasChats) chats.expand(item.path);
        }}
        onContextMenu={(event) => onContextMenu(item.path, event)}
        onKeyDown={(event) => {
          if (
            event.key !== "ContextMenu" &&
            !(event.shiftKey && event.key === "F10")
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          onOpenMenu(item.path, rect.left, rect.bottom);
        }}
      >
        {chats ? (
          <button
            type="button"
            data-no-drag
            aria-expanded={expanded}
            aria-controls={chatsId}
            aria-label={`${expanded ? "Collapse" : "Expand"} ${name}`}
            title={
              hasChats
                ? `${expanded ? "Collapse" : "Expand"} chats`
                : "No chats"
            }
            disabled={!hasChats}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              if (sortable.consumeClick()) return;
              chats.toggle(item.path);
            }}
            className="rail-disclosure relative grid size-4 shrink-0 cursor-default place-items-center self-center rounded-sm text-content-muted enabled:hover:text-content focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <FolderGlyph
              className="rail-disclosure-icon size-4"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <ChevronRight
              aria-hidden="true"
              className={`rail-disclosure-chevron absolute size-3.5 transition-transform motion-reduce:transition-none ${
                expanded ? "rotate-90" : ""
              }`}
              strokeWidth={2}
            />
          </button>
        ) : (
          <FolderGlyph
            className="ml-4 size-4 shrink-0 self-center text-content-muted"
            strokeWidth={1.75}
            aria-hidden="true"
          />
        )}
        <button
          type="button"
          title={muteStatus ? `${cardTitle}\n${muteStatus}` : cardTitle}
          aria-label={
            muteStatus ? `${cardAriaLabel}, ${muteStatus}` : cardAriaLabel
          }
          aria-current={selected ? "true" : undefined}
          className="flex min-w-0 flex-1 cursor-default items-center gap-2 text-left focus-visible:outline-none"
        >
          {busy ? (
            <Shimmer as="span" duration={1.4} className={labelClassName}>
              {name}
            </Shimmer>
          ) : (
            <span className={labelClassName}>{name}</span>
          )}
          {machine ? (
            <span className="min-w-0 flex-1 truncate text-ui-xs leading-tight text-content-muted">
              {machine.name}
            </span>
          ) : null}
          {missing ? (
            <span
              role="img"
              aria-label="Folder not found"
              title="Folder not found"
              className="grid size-4 shrink-0 place-items-center text-state-waiting-fg"
            >
              <AlertCircle
                className="size-3.5"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </span>
          ) : null}
          {remote ? (
            <span
              role="img"
              aria-label={connection}
              className="relative grid size-4 shrink-0 place-items-center text-content/45"
            >
              <Internet
                className="size-3"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span
                aria-hidden="true"
                className={`absolute right-0 bottom-0 size-1.5 rounded-full ring-1 ring-background-base ${
                  online ? "bg-state-done" : "bg-content/35"
                }`}
              />
            </span>
          ) : null}
          {muteStatus ? (
            <span
              role="img"
              aria-label={muteStatus}
              title={muteStatus}
              className="grid size-4 shrink-0 place-items-center text-state-waiting-fg"
            >
              <BellOff
                className="size-3.5"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </span>
          ) : null}
          <span aria-hidden="true" className="rail-row-trailing rail-row-swap">
            {hasChanges ? (
              <span
                data-project-changes
                className="size-1.5 rounded-full bg-content/40"
              />
            ) : null}
          </span>
        </button>
        <span className="rail-row-actions">
        <button
          type="button"
          data-no-drag
          title={pinned ? "Unpin project" : "Pin project"}
          aria-label={pinned ? "Unpin project" : "Pin project"}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onTogglePin(item.path);
          }}
          className={RAIL_ACTION_CLASS}
        >
          {pinned ? (
            <PinOff className="size-3.5" strokeWidth={1.75} />
          ) : (
            <Pin className="size-3.5" strokeWidth={1.75} />
          )}
        </button>
        <button
          type="button"
          data-no-drag
          title="Project options"
          aria-label="Project options"
          aria-haspopup="menu"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            onOpenMenu(
              item.path,
              event.detail === 0 ? rect.left : event.clientX,
              event.detail === 0 ? rect.bottom : event.clientY,
            );
          }}
          className={RAIL_ACTION_CLASS}
        >
          <MoreHorizontal className="size-4" strokeWidth={1.75} />
        </button>
        </span>
      </div>
      {hover.preview}
      {chats && (signature || expanded) ? (
        <RevealHeight open={expanded}>
          <div id={chatsId} data-project-chats={item.path} className="min-w-0">
            {chats.render(item.path)}
          </div>
        </RevealHeight>
      ) : null}
    </div>
  );
}

function isBusyPath(path: string, busy: Set<string>): boolean {
  for (const other of busy) {
    if (sameProjectPath(path, other)) return true;
  }
  return false;
}

function projectCardTitle(
  path: string,
  name: string,
  stats: GitDiffStats | null,
  busy: boolean,
): string {
  const parts = [name, path];
  if (busy) parts.push("Working");
  const files = stats?.files ?? 0;
  const additions = stats?.additions ?? 0;
  const deletions = stats?.deletions ?? 0;
  if (files > 0 || additions > 0 || deletions > 0) {
    parts.push(
      [
        files > 0 ? `${files} ${files === 1 ? "file" : "files"} changed` : "",
        additions > 0 ? `+${formatInteger(additions)}` : "",
        deletions > 0 ? `-${formatInteger(deletions)}` : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
  }
  return parts.join("\n");
}

function projectCardAriaLabel(
  name: string,
  stats: GitDiffStats | null,
  busy: boolean,
  machineName?: string,
): string {
  const files = stats?.files ?? 0;
  const additions = stats?.additions ?? 0;
  const deletions = stats?.deletions ?? 0;
  const changes = [
    additions > 0 ? `+${formatInteger(additions)}` : "",
    deletions > 0 ? `-${formatInteger(deletions)}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const parts = [[name, machineName, changes].filter(Boolean).join(" ")];
  if (busy) parts.push("working");
  if (files > 0) {
    parts.push(`${files} ${files === 1 ? "file" : "files"} changed`);
  }
  if (changes) parts.push("uncommitted");
  return parts.join(", ");
}

function AddProjectButton({ onOpenFolder }: { onOpenFolder: () => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const item =
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-ui text-content/80 hover:bg-content/8 hover:text-content";
  return (
    <>
      <button
        ref={anchor}
        type="button"
        title="Open project"
        aria-label="Open project"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`${RAIL_ACTION_CLASS} aria-expanded:bg-content/10 aria-expanded:text-content`}
      >
        <Plus className="size-3.5" strokeWidth={1.75} />
      </button>
      {open ? (
        <Popover
          anchor={anchor}
          align="start"
          width={230}
          onDismiss={() => setOpen(false)}
          role="menu"
          aria-label="Open project"
          className="p-1"
        >
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              onOpenFolder();
            }}
          >
            <FolderPlus className="size-3.5 shrink-0" strokeWidth={1.75} />
            Open folder…
          </button>
          <button
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              window.dispatchEvent(new Event(OPEN_REMOTE_PROJECT_EVENT));
            }}
          >
            <Internet className="size-3.5 shrink-0" strokeWidth={1.75} />
            Open folder on a machine…
          </button>
        </Popover>
      ) : null}
    </>
  );
}
