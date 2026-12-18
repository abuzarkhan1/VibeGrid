import { trackFeature } from "../../features/telemetry/telemetry";
import { useWorkspaceNavigation } from "../hooks/useWorkspaceNavigation";
import { useIdleSessionDetach } from "../hooks/useIdleSessionDetach";
import { useKeepAwake as useKeepAwakeHold } from "../hooks/useKeepAwake";
import { useKeepAwake as useKeepAwakeMode } from "../../features/settings/model/keepAwake";
import { HarnessEventQueue } from "../model/harnessFlush";
import { PersistenceQueue } from "../model/persistenceQueue";
import { noteStreamApplied } from "../../features/sessions/model/streamingPerformance";
import { beginTabSwitch, commitTabSwitch } from "../model/navigationPerformance";
import { useWorkspaceSessionState } from "../../features/sessions/model/sessionStateStore";
import { invoke } from "@tauri-apps/api/core";
import { orchestrator } from "../../features/orchestration/model/orchestration";
import type { OrchestrationWorkerDetail } from "../../features/orchestration/ui/OrchestrationActions";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { message } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useStableValue } from "../../shared/hooks/useStableValue";
import { resetTourSeen } from "../onboarding/model/featureTour";
import { completeOnboarding, loadOnboardingCompleted, resolveOnboardingGate } from "../onboarding/model/onboarding";
import type { FeedbackThreadContext } from "../../features/feedback/model/feedback";
import type { AppView } from "../../features/workspace/model/appViewTabs";
import { useHubSummaries } from "../../features/hubs/model/useHubSummaries";
import type { VibeOverviewTab } from "../../features/vibes/ui/VibeOverview";
import type { VibeActivitySelection } from "../../features/vibes/model/vibeActivity";
import type { SessionRemovalChoice } from "../../features/sessions/ui/SessionRemovalDialog";
import { createWorkspaceHarnessEventQueue } from "../model/harnessDispatch";
import type { LinkedWorkItemPanelState, Submit, SubmitOptions, WorkspacePropsInput } from "../model/workspaceTypes";
import { type WorktreeFocus, useWorktreeFocus } from "../../features/source-control/model/worktreeFocus";
import { pruneWorktrees, type Worktree } from "../../features/source-control/model/worktrees";
import { useProjectBranches } from "../../features/source-control/hooks/useProjectBranches";
import { loadEnvironmentPanelOpen, loadProjectRailOpen, loadSessionSidebarOpen, type SidebarTabId } from "../../features/settings/model/appearance";
import { loadProjectSidebarTab, saveProjectSidebarTab } from "../../features/settings/model/projectSidebarTab";
import { IS_MAC } from "../../platform/tauri/platform";
import { unlistenQuietly } from "../../platform/tauri/events";
import { readAppVersion } from "../model/updater";
import { prefetchProjectFiles } from "../../features/files/model/fileIndex";
import { focusedFileTab, isolateTerminalPanes, leafIds, newTab, closeBrowserPanesForSession, closeCanvasPane, type WorkspaceTab } from "../../features/workspace/model/layout";
import { peekSubagentBeside, subscribeSubagentBeside } from "../../features/workspace/model/openSubagentBeside.logic";
import { closeBrowserSession } from "../../platform/tauri/browser";
import { useBrowserOverlayOpen } from "../../shared/lib/browserOverlay";
import { findProjectTerminal, type DockSide, type ProjectTerminalDock as ProjectTerminal } from "../../features/projects/model/projectTerminal";
import { insertTabBesideActive } from "../../features/workspace/model/tabGroups";
import { newTerminalCwd } from "../../features/terminal/model/terminalTab";
import { applyHarnessEvents, cancelHarnessTurn, migrateVibeCodexSession, isLiveHarness, latestTurnNeedsHarnessLogin, probeHarnessAvailability, refreshHarnessCatalogs, respondHarnessApproval, startHarnessBridge, stopHarnessSession, configureHarnessIdlePark, stopHarnessTextPrompts } from "../../integrations/harness";
import { hookRuntime } from "../../features/hooks/model/hookRuntime";
import { supportsHarnessLogin } from "../../integrations/harness/core/authSupport";
import { sessionChildHarnesses } from "../../features/sessions/model/handoff";
import { createEditedResendCoordinator } from "../../features/sessions/model/editLastTurn";
import { finishSessionTurn } from "../../features/sessions/model/checkpoint";
import type { EditorNavigationTarget } from "../../features/search/model/search";
import { mergeModelSettings, resolveModel } from "../../features/sessions/model/models";
import { pathKey, projectName } from "../../shared/lib/paths";
import { rememberProjectLocation, synchronizeProjectLocation } from "../../features/projects/model/projectLocation";
import { lastProjectPath, loadRecents, loadPinnedProjects, isRemoteProjectPath, looksLikeProject, normalizeProjectPath, rememberProject, sameProjectPath } from "../../features/projects/model/recents";
import { filterTabsForProject, workspaceTabCwd, workspaceTabWorktree, focusedWorkspaceTabCwd } from "../../features/workspace/model/workspaceTabGroups";
import { applyAddToChatRequest } from "../../features/sessions/model/addChatToWorkspace";
import { ADD_TO_CHAT_EVENT, type AddToChatRequest } from "../../features/sessions/model/quoteDraft";
import { startProviderShimSync } from "../../features/providers/model/providerShims";
import { sessionNeedsInput, newDefaultSession, sessionWorkCwd, type Attachment, type Block, type HarnessId, type Session, type UsageLimit } from "../../features/sessions/model/session";
import { useTodos } from "../../features/todos/model/todoStore";
import { getSession, listLinkedSessions, listSessionsByProject, listGeneralSessions, persistFingerprint, replaceInFlightSessions, saveWorkspaceSnapshot, shouldPersistSession, upsertSession, type SessionSummary } from "../../features/sessions/data/sessionStore";
import { TranscriptPool } from "../../features/sessions/ui/TranscriptPool";
import { syncDockBadge } from "../../features/notifications/model/dockBadge";
import { liveAgentsFromSessions } from "../../features/sessions/model/liveAgents";
import { adoptChatWorkspace, needsChatWorkspace } from "../../features/sessions/model/chatWorkspace";
import { hiddenApprovalNotices } from "../../features/notifications/model/approvalToast";
import { useUnseenFinishedSessions } from "../../features/sessions/hooks/useUnseenFinishedSessions";
import { useUnseenReplyCounts } from "../../features/sessions/hooks/useUnseenReplyCounts";
import { loadNotificationsEnabled, probeNotificationPermission, setWindowFocused } from "../../features/notifications/model/notifications";
import { useInputNotifications } from "../../features/notifications/hooks/useInputNotifications";
import { canTabVisitBack, canTabVisitForward, emptyTabVisitHistory, pruneTabVisitHistory, recordTabVisit, type TabVisitHistory } from "../../features/workspace/model/tabVisitHistory";
import { listVibes, vibesSnapshot, saveOpenVibe, subscribeVibes } from "../../features/vibes/model/vibe";
import { detachVibeTabs } from "../../features/vibes/model/vibeWorkspace";
import { warmNativeSkills } from "../../features/skills/model/skills";
import { nativeSkillContextForSession } from "../../features/sessions/model/sessionSkills";
import { loadNotes } from "../../features/notes";
import { removeArtifactCard, ARTIFACT_DELETED_EVENT } from "../../features/artifacts/artifacts";
import type { VibeChangesRequest } from "../../features/vibes/ui/VibeChangesView";
import { listAutomations } from "../../features/automations/model/automations";
import { preloadNavigationWhenIdle } from "../model/preloadNavigation";
import type { SettingsAnchor } from "../../features/settings/ui/SettingsView";
import { REMOTE_HISTORY_UPDATED, remoteTabCwd } from "../../features/connections/model/connections";
import { remotePath, remoteProjectFor, remoteSessionGitCwd } from "../../features/connections/model/remoteProjects";
import type { InboxSessionPortal } from "../../features/inbox/ui/InboxDiscussionPanel";
import type { LinkedSessionUpdate } from "../../features/inbox/model/linkedSessionUpdates";
import { loadCanvasEnabled, loadCloseToTray, loadCollapsedProjectRailMode, loadLiveAgentsEnabled, loadNotesEnabled, loadMonosEnabled, subscribeCanvasEnabled, subscribeMonosEnabled, loadIdleAgentLimit, loadSettingsSection, subscribeLiveAgentsEnabled, subscribeNotesEnabled, type CollapsedProjectRailMode, type SettingsSectionId } from "../../features/settings/model/settings";
import { mergeProjectHistorySummary, replaceProjectHistory } from "../../features/sessions/data/sessionHistory";
import { inFlightRefs, inFlightSnapshotKey, shouldWriteInFlightSnapshot } from "../../features/sessions/model/inFlight";
import { foldTurnLifecycle } from "../../features/sessions/model/turnResume";
import { reconcileProjectReturn, type ProjectReturnMemory } from "../../features/projects/model/projectReturn";
import { collectWorkspaceSnapshot, workspaceSnapshotKey } from "../../features/workspace/model/workspaceSnapshot";
import { bindResumedSessions, closeBusyWindow, closeCurrentWindow, hasInFlightSessions, hideCurrentWindow, isAppQuitting, persistLiveTranscripts, persistQuitState, reapWindowRuntime, setQuitWorkspace } from "../model/appLifecycle";
import { setsEqual, openSessionIds, lastUserBlockId, providerSignInRequestKey, sameSettings } from "../workspaceHelpers";
import { InboxView, LinkedWorkItemPanel, NotesView, CanvasView, AutomationsView, AgentsView, TasksView, BoardView, UsageView } from "../workspaceSurfaces";

export function useWorkspaceCore(input: WorkspacePropsInput) {
  const { windowTransfer, resumed, installedUpdate, bootHistory, bootHistoryCwd } = input;

  const [projectCwd, setProjectCwd] = useState(
    () =>
      windowTransfer?.projectCwd ??
      resumed?.projectCwd ??
      lastProjectPath() ??
      "~",
  );
  const [recents, setRecents] = useState(() =>
    resumed?.projectCwd && looksLikeProject(resumed.projectCwd)
      ? rememberProject(resumed.projectCwd)
      : loadRecents(),
  );
  const [seed] = useState(() => {
    const cwd = lastProjectPath() ?? "~";
    const session = newDefaultSession(cwd);
    const tab = newTab(session.id);
    return { session, tab };
  });
  const {
    sessions,
    setSessions,
    sessionsRef,
    store: sessionState,
  } = useWorkspaceSessionState(
    () => windowTransfer?.sessions ?? resumed?.sessions ?? [seed.session],
  );
  const [sessionRemovalDialog, setSessionRemovalDialog] = useState<{
    mode: "archive" | "delete";
    title: string;
    unusedWorktree: string;
    resolve: (choice: SessionRemovalChoice) => void;
  }>();
  const [coldResumePrompt, setColdResumePrompt] = useState<{
    sessionId: string;
    text: string;
    attachments: Attachment[];
    options: SubmitOptions | undefined;
    contextTokens: number;
    idleMs: number;
  }>();
  /** Bumped per session when the app sends a draft the composer still holds. */
  const [composerDraftResetTokens, setComposerDraftResetTokens] = useState<
    Record<string, number>
  >({});
  const switchingWorktrees = useRef(new Map<string, string>());
  const removingWorktreePaths = useRef(new Set<string>());
  const removalConfirmationPending = useRef(false);
  const [tabs, setTabs] = useState<WorkspaceTab[]>(
    () => windowTransfer?.tabs ?? resumed?.tabs ?? [seed.tab],
  );
  const [projectTerminals, setProjectTerminals] = useState<ProjectTerminal[]>(
    () => windowTransfer?.projectTerminals ?? resumed?.projectTerminals ?? [],
  );
  /** Dock side a brand-new project's terminal starts with, persisted in the workspace snapshot. */
  const [lastDockSide, setLastDockSide] = useState<DockSide | null>(
    () => resumed?.lastDockSide ?? null,
  );
  const lastDockSideRef = useRef(lastDockSide);
  lastDockSideRef.current = lastDockSide;
  const [projectTerminalFocused, setProjectTerminalFocused] = useState(false);
  const [activeTabId, setActiveTabIdState] = useState(
    () => windowTransfer?.activeTabId ?? resumed?.activeTabId ?? seed.tab.id,
  );
  const [monoViewId, setMonoViewId] = useState<string | null>(null);
  // A Mono opens with its overview beside the chat until it is hidden.
  const [monoOverviewOpen, setMonoOverviewOpen] = useState(true);
  const [monoOverviewTab, setMonoOverviewTab] =
    useState<VibeOverviewTab>("sessions");
  const monoOverviewOpenRef = useRef(monoOverviewOpen);
  monoOverviewOpenRef.current = monoOverviewOpen;
  const monoOverviewTabRef = useRef(monoOverviewTab);
  monoOverviewTabRef.current = monoOverviewTab;
  // The Mono whose settings dialog is open; another Mono's view closes it.
  const [monoSettingsFor, setMonoSettingsFor] = useState<string | null>(null);
  const [monoOverviewDocument, setMonoOverviewDocument] = useState<
    string | null
  >(null);
  // A launched session or a document open over the overview's list. Hiding
  // the overview leaves them, so it opens on its list again.
  const [monoShownSession, setMonoShownSession] = useState<string | null>(null);
  // A document opened from the chat shows on the overview's Documents tab,
  // the same page the tab opens it on.
  const onOpenMonoArtifact = useCallback((_sessionId: string, id: string) => {
    setMonoShownSession(null);
    setMonoOverviewDocument(id);
    setMonoOverviewTab("documents");
    setMonoOverviewOpen(true);
  }, []);
  // What the overview's Changes tab was last asked to show.
  const [monoChangesRequest, setMonoChangesRequest] =
    useState<VibeChangesRequest>({});
  useEffect(() => {
    const listening = listen<string>(
      ARTIFACT_DELETED_EVENT,
      ({ payload: id }) => {
        const previous = sessionsRef.current;
        const updated = previous.map((session) =>
          removeArtifactCard(session, id),
        );
        if (updated.some((session, index) => session !== previous[index])) {
          sessionsRef.current = updated;
          setSessions(updated);
        }
        setMonoOverviewDocument((current) => (current === id ? null : current));
      },
    );
    return () => {
      void listening.then(unlistenQuietly);
    };
  }, []);
  // Archived worktrees beyond the retention count are reclaimed once per launch.
  useEffect(() => {
    const projects = new Set([
      ...loadRecents().map((project) => project.path),
      ...loadPinnedProjects(),
      ...listVibes().flatMap((mono) => mono.projects),
    ]);
    for (const path of projects) void pruneWorktrees(path);
  }, []);
  // Named profile commands are VibeGrid-owned shims kept in step with accounts.
  useEffect(() => startProviderShimSync(), []);
  const [monoActivity, setMonoActivity] =
    useState<VibeActivitySelection | null>(null);
  useEffect(() => {
    if (monoOverviewOpen) return;
    setMonoShownSession(null);
    setMonoOverviewDocument(null);
  }, [monoOverviewOpen]);
  // Whether the shown session, rather than the Mono's chat, holds focus.
  const [monoShownSessionFocused, setMonoShownSessionFocused] = useState(false);
  const shownMonoSessionId =
    monoViewId && monoOverviewOpen && monoShownSession
      ? monoShownSession
      : undefined;
  const shownMonoSessionIdRef = useRef(shownMonoSessionId);
  shownMonoSessionIdRef.current = shownMonoSessionId;
  // A turn's activity shows on the overview's Activity tab; picking the shown
  // one again clears it.
  const onShowMonoActivity = useCallback(
    (sessionId: string, turnId: string, blocks: Block[]) => {
      const shown =
        monoOverviewOpenRef.current &&
        monoOverviewTabRef.current === "activity";
      setMonoShownSession(null);
      setMonoOverviewDocument(null);
      setMonoOverviewTab("activity");
      setMonoOverviewOpen(true);
      setMonoActivity((previous) =>
        shown && previous?.sessionId === sessionId && previous.turnId === turnId
          ? null
          : { sessionId, turnId, blocks },
      );
    },
    [],
  );
  const monoViewIdRef = useRef(monoViewId);
  monoViewIdRef.current = monoViewId;
  const monoViewRequest = useRef(0);
  const closeMonoView = useCallback(() => {
    monoViewRequest.current += 1;
    monoViewIdRef.current = null;
    saveOpenVibe(undefined);
    setMonoViewId(null);
    setMonoActivity(null);
  }, []);
  const [composerFocused, setComposerFocused] = useState(() => {
    if (windowTransfer) return true;
    if (!resumed) return false;
    const tab =
      resumed.tabs.find((entry) => entry.id === resumed.activeTabId) ??
      resumed.tabs[0];
    return (
      !!tab && resumed.sessions.some((session) => session.id === tab.focusedId)
    );
  });
  const [composerFocusToken, setComposerFocusToken] = useState(0);
  /** Tab id -> project name, kept in sync with the rendered title tabs. */
  const tabProjectsRef = useRef(new Map<string, string>());
  const projectOfTab = useCallback(
    (id: string) => tabProjectsRef.current.get(id),
    [],
  );
  const [projectRailOpen, setProjectRailOpen] = useState(loadProjectRailOpen);
  const [onboardingCompleted, setOnboardingCompleted] = useState(
    loadOnboardingCompleted,
  );
  const [onboardingHydrated, setOnboardingHydrated] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  useEffect(() => setOnboardingHydrated(true), []);
  const onboardingOpen =
    resolveOnboardingGate({
      hydrated: onboardingHydrated,
      projectCount: recents.length,
      completed: onboardingCompleted,
    }) === "show";
  const finishOnboarding = useCallback(() => {
    completeOnboarding();
    setOnboardingCompleted(true);
  }, []);
  const startTourFromOnboarding = useCallback(() => {
    completeOnboarding();
    setOnboardingCompleted(true);
    resetTourSeen();
    setTourOpen(true);
  }, []);
  const [sessionSidebarOpen, setSessionSidebarOpen] = useState(
    loadSessionSidebarOpen,
  );
  // The docked workspace panel takes the window; the chat surface steps aside.
  const [sessionSidebarMaximized, setSessionSidebarMaximized] = useState(false);
  useEffect(() => {
    if (!sessionSidebarOpen) setSessionSidebarMaximized(false);
  }, [sessionSidebarOpen]);
  const [environmentOpen, setEnvironmentOpen] = useState(
    loadEnvironmentPanelOpen,
  );
  const tabCloseScope = "project" as const;
  const currentProjectDock = findProjectTerminal(projectTerminals, projectCwd);
  const dockVisible = !!currentProjectDock?.open;
  const [filesSearchOpen, setFilesSearchOpen] = useState(false);
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const [hubsViewOpen, setHubsViewOpen] = useState(false);
  const [searchViewOpen, setSearchViewOpen] = useState(false);
  const [searchViewFocusToken, setSearchViewFocusToken] = useState(0);
  const searchReturnFocus = useRef<HTMLElement | null>(null);
  const [inboxViewOpen, setInboxViewOpen] = useState(false);
  const [linkedWorkItemPanels, setLinkedWorkItemPanels] = useState<
    ReadonlyMap<string, LinkedWorkItemPanelState>
  >(() => new Map());
  const linkedWorkItemPanelRequest = useRef(0);
  const closeLinkedWorkItemPanel = useCallback((sessionId: string) => {
    linkedWorkItemPanelRequest.current += 1;
    setLinkedWorkItemPanels((current) => {
      if (!current.has(sessionId)) return current;
      const next = new Map(current);
      next.delete(sessionId);
      return next;
    });
  }, []);
  const [inboxAskPortal, setInboxAskPortal] =
    useState<InboxSessionPortal | null>(null);
  const openingInboxSessions = useRef(new Map<string, Promise<string>>());
  const [notesViewOpen, setNotesViewOpen] = useState(false);
  const [canvasViewOpen, setCanvasViewOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [tasksViewOpen, setTasksViewOpen] = useState(false);
  const [boardViewOpen, setBoardViewOpen] = useState(false);
  const { todos } = useTodos();
  const [automationsViewOpen, setAutomationsViewOpen] = useState(false);
  const [agentsViewOpen, setAgentsViewOpen] = useState(false);
  const [pluginsViewOpen, setPluginsViewOpen] = useState(false);
  const [usageViewOpen, setUsageViewOpen] = useState(false);
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  useEffect(() => {
    if (automationsViewOpen) trackFeature("automations");
  }, [automationsViewOpen]);
  useEffect(() => {
    if (usageViewOpen) trackFeature("usage");
  }, [usageViewOpen]);
  useEffect(() => {
    if (notesViewOpen) trackFeature("notes");
  }, [notesViewOpen]);
  useEffect(() => {
    if (canvasViewOpen) trackFeature("canvas");
  }, [canvasViewOpen]);
  useEffect(() => {
    if (searchViewOpen) trackFeature("search");
  }, [searchViewOpen]);
  useEffect(() => {
    if (inboxViewOpen) trackFeature("inbox");
  }, [inboxViewOpen]);
  useEffect(() => {
    if (libraryOpen) trackFeature("library");
  }, [libraryOpen]);
  useEffect(() => {
    if (boardViewOpen) trackFeature("board");
  }, [boardViewOpen]);
  useEffect(() => {
    if (pluginsViewOpen) trackFeature("plugins");
  }, [pluginsViewOpen]);
  const activeAppView: AppView | undefined = hubsViewOpen
    ? "hubs"
    : inboxViewOpen
      ? "inbox"
      : notesViewOpen
        ? "notes"
        : canvasViewOpen
          ? "canvas"
          : tasksViewOpen
            ? "tasks"
            : boardViewOpen
              ? "board"
              : automationsViewOpen
                ? "automations"
                : agentsViewOpen
                  ? "agents"
                  : pluginsViewOpen
                    ? "plugins"
                    : usageViewOpen
                      ? "usage"
                      : undefined;
  const [inspectedWorkerId, setInspectedWorkerId] = useState<string | null>(
    null,
  );
  // Set while the lead's tab is still opening; the agent tab lands on the
  // commit that brings it in.
  const [workerDetailRequest, setWorkerDetailRequest] = useState<{
    leadId: string;
    workers: OrchestrationWorkerDetail[];
  } | null>(null);
  // A subagent's "Open beside" action, raised from its parent's transcript.
  const subagentBesideRequest = useSyncExternalStore(
    subscribeSubagentBeside,
    peekSubagentBeside,
    () => null,
  );
  const orchestrationRuns = useSyncExternalStore(
    orchestrator.subscribe,
    orchestrator.snapshot,
    orchestrator.snapshot,
  );
  const notesEnabled = useSyncExternalStore(
    subscribeNotesEnabled,
    loadNotesEnabled,
    () => true,
  );
  const canvasEnabled = useSyncExternalStore(
    subscribeCanvasEnabled,
    loadCanvasEnabled,
    () => true,
  );
  const liveAgentsEnabled = useSyncExternalStore(
    subscribeLiveAgentsEnabled,
    loadLiveAgentsEnabled,
    () => true,
  );
  const [collapsedProjectRailMode, setCollapsedProjectRailMode] =
    useState<CollapsedProjectRailMode>(loadCollapsedProjectRailMode);
  // The classic layout's workspace panel docks on the window's right edge.
  const [sessionPanelHost, setSessionPanelHost] =
    useState<HTMLDivElement | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Titlebar menus, the command palette and dialogs report themselves here so
  // a native browser webview can step out from under them.
  const browserOverlayVisible = useBrowserOverlayOpen();
  useEffect(() => {
    if (settingsOpen) trackFeature("settings");
  }, [settingsOpen]);
  useEffect(() => {
    if (dockVisible) trackFeature("terminal");
  }, [dockVisible]);
  useEffect(() => {
    if (hubsViewOpen) trackFeature("hubs");
  }, [hubsViewOpen]);
  useEffect(() => {
    if (tasksViewOpen) trackFeature("tasks");
  }, [tasksViewOpen]);
  useEffect(() => {
    if (agentsViewOpen) trackFeature("agents");
  }, [agentsViewOpen]);
  const settingsReturnViewRef = useRef({
    hubs: false,
    search: false,
    inbox: false,
    notes: false,
    canvas: false,
    tasks: false,
    board: false,
    automations: false,
    agents: false,
    plugins: false,
    usage: false,
  });
  const [updateNotice, setUpdateNotice] = useState(installedUpdate);
  const [whatsNewVersion, setWhatsNewVersion] = useState<string | null>(null);
  const [announcementVersion, setAnnouncementVersion] = useState<string | null>(
    null,
  );
  useEffect(() => {
    void readAppVersion().then((version) =>
      setAnnouncementVersion(typeof version === "string" ? version : null),
    );
  }, []);
  const [feedbackContext, setFeedbackContext] =
    useState<FeedbackThreadContext | null>(null);
  const monosEnabled = useSyncExternalStore(
    subscribeMonosEnabled,
    loadMonosEnabled,
    () => true,
  );
  const monosSnap = useSyncExternalStore(subscribeVibes, vibesSnapshot);
  /** A Mono hides the terminal, so reaching for one leaves it. */
  const leaveCoveringMono = useCallback(() => {
    if (monoViewIdRef.current) closeMonoView();
  }, [closeMonoView]);
  const [providerSignInRequest, setProviderSignInRequest] = useState<{
    key: string;
    sessionId: string;
    harness: HarnessId;
  } | null>(null);
  const seenProviderSignInRequestsRef = useRef<Set<string> | null>(null);
  const seenProviderSignInRequests =
    seenProviderSignInRequestsRef.current ??
    (seenProviderSignInRequestsRef.current = new Set(
      sessions.flatMap((session) => {
        if (
          !supportsHarnessLogin(session.harness) ||
          !latestTurnNeedsHarnessLogin(session.blocks)
        ) {
          return [];
        }
        return [providerSignInRequestKey(session)];
      }),
    ));
  const [settingsSection, setSettingsSection] =
    useState<SettingsSectionId>(loadSettingsSection);
  const [settingsAnchor, setSettingsAnchor] = useState<SettingsAnchor | null>(
    null,
  );
  const [notificationProjectPath, setNotificationProjectPath] = useState<
    string | null
  >(null);
  const [notificationSettingsRequest, setNotificationSettingsRequest] =
    useState(0);
  const [editorNavigation, setEditorNavigation] =
    useState<EditorNavigationTarget | null>(null);
  const editorNavigationToken = useRef(0);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [filePickerInitialQuery, setFilePickerInitialQuery] = useState("");
  const [filePickerResetToken, setFilePickerResetToken] = useState(0);
  const [dirtyFiles, setDirtyFiles] = useState<Set<string>>(
    () => new Set(windowTransfer?.dirtyFileIds ?? []),
  );
  // Not carried across a window transfer the way dirty state is: the editor
  // re-lints whatever it mounts, so the counts rebuild themselves.
  const [fileErrorCounts, setFileErrorCounts] = useState<Map<string, number>>(
    () => new Map(),
  );
  const [history, setHistory] = useState<SessionSummary[]>(() => bootHistory);
  const [, refreshRemoteTabTitles] = useState(0);
  useEffect(() => {
    const updated = () => refreshRemoteTabTitles((value) => value + 1);
    window.addEventListener(REMOTE_HISTORY_UPDATED, updated);
    return () => window.removeEventListener(REMOTE_HISTORY_UPDATED, updated);
  }, []);
  const [storedLinkedSessions, setStoredLinkedSessions] = useState<
    SessionSummary[]
  >(() => bootHistory.filter((session) => session.linkedWorkItem));
  /**
   * Projects whose rows are already in `history`. This has to be state, not a
   * ref: `sidebarCwd` is derived during render, so the frame that first shows
   * a new project must already know the listing has not arrived yet.
   */
  const btwRequestsRef = useRef(
    new Map<string, { sessionId: string; controller: AbortController }>(),
  );
  const [loadedProjects, setLoadedProjects] = useState<ReadonlySet<string>>(
    () =>
      bootHistoryCwd
        ? new Set([normalizeProjectPath(bootHistoryCwd)])
        : new Set(),
  );
  /** Projects whose listing failed, so an error cannot leak to another one. */
  const [historyErrors, setHistoryErrors] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const historyLoadsInFlightRef = useRef(new Set<string>());

  const linkedSessionUpdatesRef = useRef<
    ReadonlyMap<string, LinkedSessionUpdate>
  >(new Map());
  const linkedWorkItemActivityFetches = useRef(new Map<string, number>());
  const queueDispatchingRef = useRef(new Set<string>());
  const [queueDispatchVersion, setQueueDispatchVersion] = useState(0);
  const usageResumingRef = useRef(new Set<string>());
  const usageResetLookups = useRef(new WeakSet<UsageLimit>());
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const dirtyFilesRef = useRef(dirtyFiles);
  dirtyFilesRef.current = dirtyFiles;
  const projectTerminalsRef = useRef(projectTerminals);
  projectTerminalsRef.current = projectTerminals;
  const projectTerminalFocusedRef = useRef(projectTerminalFocused);
  projectTerminalFocusedRef.current = projectTerminalFocused;
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;
  useLayoutEffect(() => commitTabSwitch(activeTabId), [activeTabId]);

  useLayoutEffect(() => {
    const migration = detachVibeTabs(
      tabs,
      sessions,
      activeTabId,
      projectCwd,
      (cwd) => newDefaultSession(cwd),
    );
    if (!migration) return;
    tabsRef.current = migration.tabs;
    sessionsRef.current = [...sessions, ...migration.addedSessions];
    setTabs(migration.tabs);
    setSessions(sessionsRef.current);
    setActiveTabIdState(migration.activeTabId);
    if (migration.agentViewId) {
      monoViewIdRef.current = migration.agentViewId;
      setMonoViewId(migration.agentViewId);
    }
  }, [tabs, sessions, activeTabId, projectCwd]);

  const projectWorktree = useWorktreeFocus(projectCwd);
  /** Tab or session id -> the workspace it was opened or moved in. A tab
   * belongs to the workspace it was opened in, whatever worktree it runs in:
   * opening a session, or moving one from its composer, never switches the
   * workspace. Unpinned tabs (restored ones) group by their own worktree. */
  // Only the default workspace's tabs were saved, so every restored tab
  // belongs to it, including one its composer moved to a worktree.
  const [restoredPins] = useState(
    () =>
      new Map(
        tabs.flatMap((tab) => {
          const project = workspaceTabCwd(tab, sessions);
          return project && !isRemoteProjectPath(project)
            ? [[tab.id, project] as const]
            : [];
        }),
      ),
  );
  const workspacePins = useRef(restoredPins);
  const tabWorkspace = useCallback(
    (tab: WorkspaceTab, list: readonly Session[]) => {
      const pinnedTab = workspacePins.current.get(tab.id);
      if (pinnedTab) return pinnedTab;
      for (const id of leafIds(tab.layout)) {
        const pinned = workspacePins.current.get(id);
        if (pinned) return pinned;
      }
      return workspaceTabWorktree(tab, list);
    },
    [],
  );
  const tabWorktreeOf = useCallback(
    (tab: WorkspaceTab) => tabWorkspace(tab, sessionsRef.current),
    [tabWorkspace],
  );
  /** Saved tabs: the app reopens on each project's default workspace, so
   * tabs from other worktrees close with it instead of piling up. */
  const keepWorkspaceTab = useCallback(
    (tab: WorkspaceTab) => {
      const project = workspaceTabCwd(tab, sessionsRef.current);
      if (!project || isRemoteProjectPath(project)) return true;
      const workspace = tabWorkspace(tab, sessionsRef.current);
      return !workspace || sameProjectPath(workspace, project);
    },
    [tabWorkspace],
  );

  const navigationHandlers = useRef<{
    moveSession: (
      id: string,
      tree: Worktree,
      isCurrent: () => boolean,
    ) => Promise<void>;
    activateTab: (id: string) => void;
    createTab: (project: string, focus?: WorktreeFocus) => string;
  }>({
    moveSession: () => Promise.resolve(),
    activateTab: () => {},
    createTab: () => "",
  });
  const workspaceNavigation = useWorkspaceNavigation({
    project: projectCwd,
    activeTabId,
    tabs,
    sessions,
    pins: workspacePins.current,
    tabWorkspace,
    moveSession: (id, tree, isCurrent) =>
      navigationHandlers.current.moveSession(id, tree, isCurrent),
    activateTab: (id) => navigationHandlers.current.activateTab(id),
    createTab: (project, focus) =>
      navigationHandlers.current.createTab(project, focus),
  });
  const sessionNavigationEpoch = useRef(0);
  // Every ordinary tab activation supersedes an unfinished workspace request,
  // including opening a session in the same tab or selecting a project.
  const setActiveTabId = useCallback(
    (id: string) => {
      sessionNavigationEpoch.current += 1;
      workspaceNavigation.cancel();
      closeMonoView();
      setActiveTabIdState(id);
    },
    [workspaceNavigation.cancel, closeMonoView],
  );

  const projectCwdRef = useRef(projectCwd);
  projectCwdRef.current = projectCwd;
  const hubsViewOpenRef = useRef(hubsViewOpen);
  hubsViewOpenRef.current = hubsViewOpen;
  const searchViewOpenRef = useRef(searchViewOpen);
  searchViewOpenRef.current = searchViewOpen;
  const inboxViewOpenRef = useRef(inboxViewOpen);
  inboxViewOpenRef.current = inboxViewOpen;
  const foregroundSurfaceRef = useRef<{
    workspaceVisible: boolean;
    standaloneSessionId?: string;
    /** A session shown beside the Mono's chat. */
    sideSessionId?: string;
  }>({ workspaceVisible: true });
  foregroundSurfaceRef.current = {
    workspaceVisible:
      !hubsViewOpen &&
      !inboxViewOpen &&
      !notesViewOpen &&
      !canvasViewOpen &&
      !tasksViewOpen &&
      !boardViewOpen &&
      !automationsViewOpen &&
      !agentsViewOpen &&
      !pluginsViewOpen &&
      !usageViewOpen &&
      !settingsOpen &&
      !monoViewId,
    standaloneSessionId: inboxViewOpen
      ? inboxAskPortal?.sessionId
      : !hubsViewOpen &&
          !notesViewOpen &&
          !canvasViewOpen &&
          !tasksViewOpen &&
          !boardViewOpen &&
          !automationsViewOpen &&
          !agentsViewOpen &&
          !pluginsViewOpen &&
          !usageViewOpen &&
          !settingsOpen
        ? (monoViewId ?? undefined)
        : undefined,
    sideSessionId:
      !inboxViewOpen &&
      !hubsViewOpen &&
      !notesViewOpen &&
      !canvasViewOpen &&
      !tasksViewOpen &&
      !boardViewOpen &&
      !automationsViewOpen &&
      !agentsViewOpen &&
      !pluginsViewOpen &&
      !usageViewOpen &&
      !settingsOpen
        ? shownMonoSessionId
        : undefined,
  };
  const notesViewOpenRef = useRef(notesViewOpen);
  notesViewOpenRef.current = notesViewOpen;
  const canvasViewOpenRef = useRef(canvasViewOpen);
  canvasViewOpenRef.current = canvasViewOpen;
  const tasksViewOpenRef = useRef(tasksViewOpen);
  tasksViewOpenRef.current = tasksViewOpen;
  const boardViewOpenRef = useRef(boardViewOpen);
  boardViewOpenRef.current = boardViewOpen;
  const automationsViewOpenRef = useRef(automationsViewOpen);
  automationsViewOpenRef.current = automationsViewOpen;
  const agentsViewOpenRef = useRef(agentsViewOpen);
  agentsViewOpenRef.current = agentsViewOpen;
  const pluginsViewOpenRef = useRef(pluginsViewOpen);
  pluginsViewOpenRef.current = pluginsViewOpen;
  const usageViewOpenRef = useRef(usageViewOpen);
  usageViewOpenRef.current = usageViewOpen;
  const settingsOpenRef = useRef(settingsOpen);
  settingsOpenRef.current = settingsOpen;
  const sessionNavigationIdsRef = useRef<readonly string[]>([]);
  const filePickerOpenRef = useRef(filePickerOpen);
  filePickerOpenRef.current = filePickerOpen;
  const whatsNewVersionRef = useRef(whatsNewVersion);
  whatsNewVersionRef.current = whatsNewVersion;
  useEffect(() => {
    const liveSessionIds = new Set(sessions.map((session) => session.id));
    for (const [key, request] of btwRequestsRef.current) {
      if (liveSessionIds.has(request.sessionId)) continue;
      request.controller.abort();
      btwRequestsRef.current.delete(key);
    }
  }, [sessions]);

  useEffect(
    () => () => {
      for (const request of btwRequestsRef.current.values()) {
        request.controller.abort();
      }
      btwRequestsRef.current.clear();
      void stopHarnessTextPrompts();
    },
    [],
  );

  useEffect(() => {
    if (!notesEnabled) setNotesViewOpen(false);
  }, [notesEnabled]);

  useEffect(() => {
    if (canvasEnabled) return;
    setCanvasViewOpen(false);
    setTabs((prev) => {
      if (!prev.some((tab) => (tab.canvasPanes ?? []).length > 0)) return prev;
      return prev.flatMap((tab) => {
        let next: WorkspaceTab | null = tab;
        for (const pane of tab.canvasPanes ?? []) {
          if (!next) break;
          next = closeCanvasPane(next, pane.id);
        }
        return next ? [next] : [];
      });
    });
  }, [canvasEnabled]);

  useEffect(
    () =>
      preloadNavigationWhenIdle([
        InboxView.preload,
        LinkedWorkItemPanel.preload,
        ...(canvasEnabled ? [CanvasView.preload] : []),
        AutomationsView.preload,
        AgentsView.preload,
        TasksView.preload,
        BoardView.preload,
        UsageView.preload,
        listAutomations,
        ...(notesEnabled ? [NotesView.preload, loadNotes] : []),
      ], { waitForInput: true }),
    [notesEnabled, canvasEnabled],
  );

  const projectReturnRef = useRef<ProjectReturnMemory>(
    resumed?.projectReturnMemory ?? new Map(),
  );
  const readProjectReturnMemory = useCallback(() => {
    projectReturnRef.current = reconcileProjectReturn({
      memory: projectReturnRef.current,
      tabs: tabsRef.current,
      sessions: sessionsRef.current,
      activeTabId: activeTabIdRef.current,
    });
    return projectReturnRef.current;
  }, []);
  useEffect(() => {
    readProjectReturnMemory();
  }, [activeTabId, tabs, sessions, readProjectReturnMemory]);

  const tabVisitRef = useRef(emptyTabVisitHistory(activeTabId));
  const tabVisitFromHistoryRef = useRef(false);
  const [tabVisitNav, setTabVisitNav] = useState({
    canBack: false,
    canForward: false,
  });
  const turnGen = useRef(new Map<string, number>());
  const editedResends = useRef(createEditedResendCoordinator()).current;
  const [persistenceQueue] = useState(() => new PersistenceQueue());
  const persistence = useSyncExternalStore(
    persistenceQueue.subscribe,
    persistenceQueue.getSnapshot,
    persistenceQueue.getSnapshot,
  );
  const lastPersisted = useRef(new Map<string, string>());
  const lastBoundProvider = useRef(new Map<string, string>());
  const lastPersistedUserBlock = useRef(new Map<string, string>());
  const inFlightSyncKey = useRef<string | null>(null);
  const sawInFlight = useRef(false);
  const workspaceSyncKey = useRef<string | null>(null);
  const observedSessions = useRef(new Map<string, Session>());
  const pendingPersist = useRef(new Map<string, Session>());
  const removingSessionIds = useRef(new Set<string>());
  const loadedSessionCache = useRef(new Map<string, Session>());
  const sessionLoads = useRef(new Map<string, Promise<Session | null>>());
  const sessionLoadEpochs = useRef(new Map<string, number>());
  const openingSessionIds = useRef(new Set<string>());
  const activeSessionPrefetch = useRef<Promise<Session | null> | null>(null);
  const [transcriptPool] = useState(() => new TranscriptPool());
  // Visible output advances per frame; hidden streams keep their own cadence.
  const [harnessEvents] = useState<HarnessEventQueue>(() =>
    createWorkspaceHarnessEventQueue({
      isForeground: (sessionId) => {
        const tab = tabsRef.current.find(
          (entry) => entry.id === activeTabIdRef.current,
        );
        // Standalone conversations live outside the workspace tab tree.
        return (
          foregroundSurfaceRef.current.standaloneSessionId === sessionId ||
          foregroundSurfaceRef.current.sideSessionId === sessionId ||
          (foregroundSurfaceRef.current.workspaceVisible &&
            !!tab &&
            (leafIds(tab.layout).includes(sessionId) ||
              tab.editorPanes.some((pane) =>
                pane.files.some(
                  (file) =>
                    file.id === pane.activeFileId &&
                    file.agent?.sessionId === sessionId,
                ),
              )))
        );
      },
      readSessions: () => sessionsRef.current,
      updateSessions: (update, textOnly) => sessionState.update(update, textOnly),
      applyHarnessEvents,
      foldTurnLifecycle,
      noteStreamApplied,
      syncDockBadge,
      observeHarnessEvents: (session, events) =>
        hookRuntime.observeHarnessEvents(session, events),
    }),
  );
  useEffect(() => {
    hookRuntime.setHandlers({
      denyApproval: (sessionId, requestId) => {
        const session = sessionsRef.current.find(
          (entry) => entry.id === sessionId,
        );
        if (session && !session.worktreeRemoved) {
          respondHarnessApproval(session.harness, sessionId, requestId, "deny");
        }
      },
      status: (sessionId, text) =>
        harnessEvents.enqueue(sessionId, {
          type: "status",
          key: "workspace-hook",
          text,
        }),
    });
    return () => hookRuntime.setHandlers({});
  }, [harnessEvents]);
  // Cap warm agent CLIs, sparing the conversations on screen.
  useEffect(() => {
    configureHarnessIdlePark({
      limit: loadIdleAgentLimit,
      keep: harnessEvents.isForeground,
    });
  }, [harnessEvents]);
  const skipForgetSessionIds = useRef(new Set<string>());
  const importedSessionsApplied = useRef(false);
  const projectLocationSyncs = useRef(
    new Map<string, ReturnType<typeof synchronizeProjectLocation>>(),
  );
  const submitAfterProjectSyncRef = useRef<Submit>(() => false);

  useEffect(() => {
    for (const project of recents) {
      void rememberProjectLocation(project.path).catch(() => undefined);
    }
  }, [recents]);

  useEffect(() => {
    if (importedSessionsApplied.current) return;
    const imported = windowTransfer?.sessions ?? resumed?.sessions;
    if (!imported?.length) return;
    importedSessionsApplied.current = true;
    for (const session of imported) {
      observedSessions.current.set(session.id, session);
      lastPersisted.current.set(session.id, persistFingerprint(session));
      const userId = lastUserBlockId(session);
      if (userId) lastPersistedUserBlock.current.set(session.id, userId);
      if (session.providerSessionId) {
        lastBoundProvider.current.set(session.id, session.providerSessionId);
      }
    }
  }, [windowTransfer, resumed]);

  const flushHarnessEvents = harnessEvents.flush;
  const flushForegroundHarnessEvents = harnessEvents.flushForeground;

  const stopSessionForRemoval = useCallback(
    async (sessionId: string): Promise<Session | undefined> => {
      // A session that stops for removal takes its browser panes and its
      // bearer token with it. Dropping the panes from every tab first is what
      // makes the revoke safe: no surviving tab still shows a pane it owns.
      setTabs((prev) =>
        prev.flatMap((tab) => {
          const next = closeBrowserPanesForSession(tab, sessionId);
          return next ? [next] : [];
        }),
      );
      void closeBrowserSession(sessionId).catch(() => {});
      await orchestrator.stopForSession(sessionId);
      const open = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      if (!open?.busy) return open;

      turnGen.current.set(sessionId, (turnGen.current.get(sessionId) ?? 0) + 1);
      flushHarnessEvents();
      await Promise.all(
        sessionChildHarnesses(open).map(async (harness) => {
          await cancelHarnessTurn(harness, sessionId).catch(() => undefined);
          await stopHarnessSession(harness, sessionId).catch(() => undefined);
        }),
      );
      await finishSessionTurn(sessionId, sessionWorkCwd(open));
      flushHarnessEvents();
      return sessionsRef.current.find((session) => session.id === sessionId);
    },
    [flushHarnessEvents],
  );
  const sidebarCwdRef = useRef("");

  const persistSession = useCallback(
    (session: Session | undefined) => {
      if (
        !session ||
        !shouldPersistSession(session) ||
        removingSessionIds.current.has(session.id) ||
        switchingWorktrees.current.has(session.id)
      )
        return;
      const fingerprint = persistFingerprint(session);
      const key = `session:${session.id}`;
      if (
        lastPersisted.current.get(session.id) === fingerprint &&
        !persistenceQueue.has(key)
      )
        return;
      persistenceQueue.enqueue(key, async () => {
        const summary = await upsertSession(session);
        if (!summary) return;
        lastPersisted.current.set(session.id, fingerprint);
        if (summary.cwd === sidebarCwdRef.current) {
          setHistory((current) => mergeProjectHistorySummary(current, summary));
        }
      });
    },
    [persistenceQueue],
  );

  const enqueuePendingSessions = useCallback(() => {
    const dirty = [...pendingPersist.current.values()];
    pendingPersist.current.clear();
    for (const session of dirty) persistSession(session);
  }, [persistSession]);

  const flushPersistence = useCallback(async () => {
    enqueuePendingSessions();
    return persistenceQueue.flush();
  }, [enqueuePendingSessions, persistenceQueue]);

  const enqueueHarnessEvent = harnessEvents.enqueue;

  useEffect(() => {
    if (resumed?.sessions.length) bindResumedSessions(resumed.sessions);
    const stopBridge = startHarnessBridge();
    const reap = () => {
      if (isAppQuitting()) return;
      void persistQuitState(
        sessionsRef.current,
        tabsRef.current,
        activeTabIdRef.current,
        projectCwdRef.current,
        readProjectReturnMemory(),
        "unload",
        projectTerminalsRef.current,
        lastDockSideRef.current ?? undefined,
      )
        .catch(() => undefined)
        .finally(() => {
          void reapWindowRuntime(
            sessionsRef.current,
            tabsRef.current,
            projectTerminalsRef.current,
          ).catch(() => undefined);
        });
    };
    window.addEventListener("pagehide", reap);
    window.addEventListener("beforeunload", reap);
    return () => {
      window.removeEventListener("pagehide", reap);
      window.removeEventListener("beforeunload", reap);
      stopBridge();
      harnessEvents.cancelScheduled();
    };
  }, [resumed, readProjectReturnMemory, harnessEvents]);

  useEffect(() => {
    let cancelled = false;
    // Retain known existing Mono threads before hiding their original entries.
    // Sending a turn uses the same migration lock, so it can safely overlap.
    void (async () => {
      for (const mono of listVibes()) {
        if (cancelled) return;
        if (!mono.sessionId) continue;
        try {
          const session =
            sessionsRef.current.find((s) => s.id === mono.sessionId) ??
            (await getSession(mono.sessionId));
          if (
            !session ||
            cancelled ||
            sessionsRef.current.find((s) => s.id === session.id)?.busy
          )
            continue;
          const cwd = sessionWorkCwd(session);
          if (!cwd || cwd === "~") continue;
          const threadIds = new Set<string>();
          if (session.harness === "codex" && session.providerSessionId)
            threadIds.add(session.providerSessionId);
          for (const block of session.blocks) {
            for (const thread of block.btwThreads ?? []) {
              if (
                (thread.harness ?? session.harness) === "codex" &&
                thread.providerThreadId
              )
                threadIds.add(thread.providerThreadId);
            }
          }
          for (const threadId of threadIds) {
            if (cancelled) return;
            await migrateVibeCodexSession({
              sessionId: session.id,
              threadId,
              cwd,
              providerAccountId: session.providerAccountId,
            });
          }
        } catch (error) {
          // Keep the original context intact; the next native operation retries.
          console.warn("Could not migrate saved Vibe Codex context", error);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [monosSnap]);

  useEffect(() => {
    void probeHarnessAvailability();
    // Only the harnesses already in this window. Probing every installed CLI
    // at boot left unused agents (especially Pi) running in the background.
    const harnesses = [
      ...new Set(sessionsRef.current.map((session) => session.harness)),
    ];
    void refreshHarnessCatalogs(harnesses).then(() => {
      setSessions((prev) =>
        prev.map((session) => {
          if (!isLiveHarness(session.harness)) return session;
          const resolved = resolveModel(session.harness, session.model);
          const modelSettings = mergeModelSettings(
            resolved,
            session.modelSettings,
          );
          if (
            resolved.id === session.model &&
            sameSettings(modelSettings, session.modelSettings)
          ) {
            return session;
          }
          return { ...session, model: resolved.id, modelSettings };
        }),
      );
    });
  }, []);

  // A stale id falls back within the project, never to another project's tab.
  const activeTab =
    tabs.find((t) => t.id === activeTabId) ??
    filterTabsForProject(tabs, sessions, projectCwd)[0] ??
    tabs[0];
  const active =
    sessions.find((session) => session.id === activeTab?.focusedId) ??
    sessions.find(
      (session) => activeTab && leafIds(activeTab.layout).includes(session.id),
    );
  const monoViewSession = monoViewId
    ? sessions.find((session) => session.id === monoViewId)
    : undefined;
  const monoCovers = !!monoViewId;
  const activeTabSessionIds = activeTab ? leafIds(activeTab.layout) : [];
  const activeLinkedWorkItemPanel = activeTab
    ? (linkedWorkItemPanels.get(activeTab.focusedId) ??
      [...linkedWorkItemPanels.values()]
        .reverse()
        .find((panel) => activeTabSessionIds.includes(panel.sessionId)) ??
      null)
    : null;

  // Panels are tab-local UI. Keep mounted panels alive while their tab is in
  // the workspace so switching away preserves the fetched issue and its UI
  // state, then discard them when their session leaves every open tab.
  useEffect(() => {
    const openSessionIds = new Set(tabs.flatMap((tab) => leafIds(tab.layout)));
    setLinkedWorkItemPanels((current) => {
      if ([...current.keys()].every((id) => openSessionIds.has(id))) {
        return current;
      }
      return new Map([...current].filter(([id]) => openSessionIds.has(id)));
    });
  }, [tabs]);

  const sessionDefaults = active ?? sessions[0];

  useEffect(() => {
    const openSessionForAddToChat = (event: Event) => {
      const detail = (event as CustomEvent<AddToChatRequest>).detail;
      if (!detail?.text) return;

      const result = applyAddToChatRequest({
        sessions: sessionsRef.current,
        tabs: tabsRef.current,
        activeTabId: activeTabIdRef.current,
        projectCwd: projectCwdRef.current,
        fallbackCwd: sessionDefaults?.cwd,
        defaultRuntimeMode: sessionDefaults?.runtimeMode,
        text: detail.text,
        mode: detail.mode,
      });
      if (!result) return;

      sessionsRef.current = result.sessions;
      tabsRef.current = result.tabs;
      setSessions(result.sessions);
      setTabs(result.tabs);
      setActiveTabId(result.activeTabId);
      setProjectTerminalFocused(false);
      setComposerFocused(true);
    };

    window.addEventListener(ADD_TO_CHAT_EVENT, openSessionForAddToChat);
    return () =>
      window.removeEventListener(ADD_TO_CHAT_EVENT, openSessionForAddToChat);
  }, [sessionDefaults?.cwd, sessionDefaults?.runtimeMode]);

  const activeSkillContext = active
    ? nativeSkillContextForSession(active)
    : null;
  const activeSkillCwd = activeSkillContext?.cwd;

  useEffect(() => {
    if (!activeSkillContext || !activeSkillCwd) return;
    warmNativeSkills(activeSkillContext);
  }, [activeSkillCwd, active?.id, active?.harness]);

  const activeFile = activeTab ? focusedFileTab(activeTab) : undefined;
  // A Mono belongs to no project, so its view keeps the project in place.
  const sidebarCwd =
    activeFile?.projectCwd ?? activeFile?.cwd ?? active?.cwd ?? projectCwd;
  sidebarCwdRef.current = sidebarCwd;
  const [sidebarTabSelection, setSidebarTabSelection] = useState<{
    project: string;
    tab: SidebarTabId;
  }>(() => ({
    project: pathKey(sidebarCwd),
    tab: loadProjectSidebarTab(sidebarCwd),
  }));
  const sidebarTab =
    sidebarTabSelection.project === pathKey(sidebarCwd)
      ? sidebarTabSelection.tab
      : loadProjectSidebarTab(sidebarCwd);
  const setSidebarTab = useCallback((tab: SidebarTabId, project?: string) => {
    const cwd = project ?? sidebarCwdRef.current;
    saveProjectSidebarTab(cwd, tab);
    setSidebarTabSelection({
      project: pathKey(cwd),
      tab,
    });
  }, []);
  const sidebarCwdKey =
    sidebarCwd && sidebarCwd !== "~" ? normalizeProjectPath(sidebarCwd) : null;
  const historyFailed =
    sidebarCwdKey != null && historyErrors.has(sidebarCwdKey);
  // True from the very first frame that shows a project we have never listed,
  // so the sidebar can stay blank instead of flashing "No sessions yet".
  const historyPending =
    sidebarCwdKey != null &&
    !loadedProjects.has(sidebarCwdKey) &&
    !historyFailed;
  const gitCwd =
    activeFile?.cwd ?? (active ? sessionWorkCwd(active) : sidebarCwd);
  const terminalCwd = newTerminalCwd({
    activeFile,
    session: active,
    fallback: sidebarCwd,
  });
  const gitCwdBranches = useProjectBranches(
    gitCwd,
    Boolean(gitCwd) && gitCwd !== "~" && !isRemoteProjectPath(sidebarCwd),
  );
  const explorerRootLabel =
    active?.worktreeCwd && sameProjectPath(gitCwd, sessionWorkCwd(active))
      ? active.branch || gitCwdBranches?.current || undefined
      : undefined;
  const remoteFilesProject = remoteProjectFor(sidebarCwd);
  // The host checkout the remote tab is aimed at — the attached session's
  // work path or a worktree picked before the first message.
  const remoteTabCheckout = remoteFilesProject
    ? remoteTabCwd(sidebarCwd, active?.id)
    : undefined;
  const filesCwd = remoteFilesProject
    ? isRemoteProjectPath(gitCwd)
      ? gitCwd
      : remotePath(
          remoteFilesProject.environmentId,
          remoteTabCheckout ??
            (gitCwd && gitCwd !== sidebarCwd ? gitCwd : remoteFilesProject.cwd),
        )
    : gitCwd;
  // Git follows the session's own work path (a linked worktree included),
  // never the terminal-following files cwd: a remote session working in a
  // separate worktree diffed the main checkout and showed "No file changes".
  const gitRootCwd = remoteFilesProject
    ? remoteSessionGitCwd(
        remoteFilesProject,
        gitCwd,
        sidebarCwd,
        remoteTabCheckout,
      )
    : gitCwd;
  const gitCwdRef = useRef(gitRootCwd);
  gitCwdRef.current = gitRootCwd;
  const projectBranches = useProjectBranches(
    sidebarCwd,
    Boolean(sidebarCwd) && sidebarCwd !== "~",
  );

  const nextBusySessionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const session of sessions) {
      if (session.busy) {
        ids.add(session.id);
        if (session.orchestrationLeadId) ids.add(session.orchestrationLeadId);
      }
    }
    return ids;
  }, [sessions]);
  const busySessionIdsRef = useRef(nextBusySessionIds);
  if (!setsEqual(busySessionIdsRef.current, nextBusySessionIds)) {
    busySessionIdsRef.current = nextBusySessionIds;
  }
  const busySessionIds = busySessionIdsRef.current;
  useKeepAwakeHold(useKeepAwakeMode(), busySessionIds.size > 0);

  /** Probe the active session's harness for its live model catalog whenever
   * the active harness changes. Catalogs load lazily (probing spawns a CLI
   * process) and the boot refresh runs before restored sessions land, so a
   * fresh session would otherwise show only the built-in fallback model
   * until the picker happened to be opened. Idempotent: refreshHarnessCatalogs
   * dedupes via hasLiveCatalog and its inflight map. */
  const activeHarness = active?.harness;
  useEffect(() => {
    if (!activeHarness || !isLiveHarness(activeHarness)) return;
    void refreshHarnessCatalogs([activeHarness]);
  }, [activeHarness]);

  const activeProviderSignInRequest = useMemo(() => {
    if (
      !active ||
      !supportsHarnessLogin(active.harness) ||
      !latestTurnNeedsHarnessLogin(active.blocks)
    ) {
      return null;
    }
    return {
      key: providerSignInRequestKey(active),
      sessionId: active.id,
      harness: active.harness,
    };
  }, [active]);
  useEffect(() => {
    if (!activeProviderSignInRequest) return;
    if (seenProviderSignInRequests.has(activeProviderSignInRequest.key)) {
      return;
    }
    seenProviderSignInRequests.add(activeProviderSignInRequest.key);
    setProviderSignInRequest(activeProviderSignInRequest);
  }, [activeProviderSignInRequest, seenProviderSignInRequests]);
  useEffect(() => {
    if (
      providerSignInRequest &&
      active?.id !== providerSignInRequest.sessionId
    ) {
      setProviderSignInRequest(null);
    }
  }, [active?.id, providerSignInRequest]);
  const nextApprovalSessionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const session of sessions) {
      if (sessionNeedsInput(session)) {
        ids.add(session.id);
        if (session.orchestrationLeadId) ids.add(session.orchestrationLeadId);
      }
    }
    return ids;
  }, [sessions]);
  const approvalSessionIdsRef = useRef(nextApprovalSessionIds);
  if (!setsEqual(approvalSessionIdsRef.current, nextApprovalSessionIds)) {
    approvalSessionIdsRef.current = nextApprovalSessionIds;
  }
  const approvalSessionIds = approvalSessionIdsRef.current;

  const activeSessionId = inboxViewOpen
    ? inboxAskPortal?.sessionId
    : shownMonoSessionId && monoShownSessionFocused
      ? shownMonoSessionId
      : (monoViewSession?.id ?? active?.id);
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  // The environment panel needs the record, not just the summary.
  const activeSessionRecord = useMemo(
    () => sessions.find((session) => session.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  // Sessions that belong in the UI: a habit's hidden run is not one of them,
  // and asks through its Mono's chat rather than on its own.
  const promptableSessions = useMemo(
    () => sessions.filter((session) => !session.ephemeral),
    [sessions],
  );
  useInputNotifications(promptableSessions, activeSessionId);

  // Cache the OS decision so a turn ending later can skip a denied banner.
  useEffect(() => {
    if (loadNotificationsEnabled()) void probeNotificationPermission();
  }, []);
  const unseenFinishedIds = useUnseenFinishedSessions(
    sessions,
    busySessionIds,
    activeSessionId,
  );
  const monoSessionIds = useMemo(
    () =>
      new Set(
        listVibes().flatMap((mono) => (mono.sessionId ? [mono.sessionId] : [])),
      ),
    // The roster is read through its snapshot.
    [monosSnap],
  );
  const hubSummaries = useHubSummaries({
    recents,
    currentCwd: projectCwd,
    sessions,
    monoSessionIds,
    orchestrationRuns,
    unseenFinishedIds,
    enabled: hubsViewOpen,
  });
  // How many replies each Mono has that the user has not read, for the rail.
  const monoReplies = useUnseenReplyCounts(
    monoSessionIds,
    busySessionIds,
    activeSessionId,
  );

  const liveAgentRows = useMemo(
    () =>
      liveAgentsEnabled
        ? liveAgentsFromSessions(
            promptableSessions,
            unseenFinishedIds,
            new Set(
              listVibes().flatMap((mono) =>
                mono.sessionId ? [mono.sessionId] : [],
              ),
            ),
          )
        : [],
    [liveAgentsEnabled, promptableSessions, unseenFinishedIds, monosSnap],
  );
  // Rebuilt for every streamed batch; identity only moves when a row does.
  const liveAgents = useStableValue(liveAgentRows);

  const hiddenApprovalToasts = useMemo(
    () =>
      hiddenApprovalNotices(
        monoViewId
          ? promptableSessions.filter((session) => session.id !== monoViewId)
          : promptableSessions,
        monoCovers ? "" : activeTabId,
        tabs,
        composerFocused,
      ),
    [
      promptableSessions,
      activeTabId,
      tabs,
      composerFocused,
      monoViewId,
      monoCovers,
    ],
  );
  const [reminderNoticesHeight, setReminderNoticesHeight] = useState(0);
  const [harnessUpdateHeight, setHarnessUpdateHeight] = useState(0);

  useEffect(() => {
    syncDockBadge(sessions);
  }, [sessions]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => {
        setWindowFocused(focused);
        if (focused) {
          flushForegroundHarnessEvents();
          syncDockBadge(sessionsRef.current);
          if (
            document.activeElement === document.body &&
            !projectTerminalFocusedRef.current &&
            !hubsViewOpenRef.current &&
            !searchViewOpenRef.current &&
            !inboxViewOpenRef.current &&
            !notesViewOpenRef.current &&
            !canvasViewOpenRef.current &&
            !tasksViewOpenRef.current &&
            !boardViewOpenRef.current &&
            !automationsViewOpenRef.current &&
            !agentsViewOpenRef.current &&
            !pluginsViewOpenRef.current &&
            !usageViewOpenRef.current &&
            !settingsOpenRef.current
          ) {
            setComposerFocused(true);
            setComposerFocusToken((token) => token + 1);
          }
        }
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      unlisten?.();
    };
  }, [flushForegroundHarnessEvents]);

  useEffect(() => {
    const onVisible = () => {
      // Flush on hiding too: WebKit can suspend a pending animation frame,
      // leaving the last output stranded until another event or activation.
      flushHarnessEvents();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [flushHarnessEvents]);

  useLayoutEffect(() => {
    // Catch up only the newly visible panes before paint. Other streams keep
    // their background timer instead of adding work to this tab switch.
    flushForegroundHarnessEvents();
  }, [
    activeTabId,
    monoViewId,
    hubsViewOpen,
    inboxViewOpen,
    inboxAskPortal?.sessionId,
    shownMonoSessionId,
    searchViewOpen,
    notesViewOpen,
    canvasViewOpen,
    tasksViewOpen,
    boardViewOpen,
    automationsViewOpen,
    settingsOpen,
    flushForegroundHarnessEvents,
  ]);

  useEffect(() => {
    let unlistenClose: (() => void) | undefined;
    const releaseQuit = setQuitWorkspace(
      () => sessionsRef.current,
      () => tabsRef.current,
      () => activeTabIdRef.current,
      () => projectCwdRef.current,
      () => projectTerminalsRef.current,
      readProjectReturnMemory,
      flushHarnessEvents,
      () => lastDockSideRef.current,
      keepWorkspaceTab,
    );
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        // Listening here makes close our job. Letting the default path run
        // calls JS `window.destroy`, which Tauri denies without a permission.
        event.preventDefault();
        if (
          IS_MAC &&
          (await invoke<boolean>("vibe_chat_keep_alive").catch(() => false))
        ) {
          flushHarnessEvents();
          void persistLiveTranscripts(sessionsRef.current);
          void hideCurrentWindow();
          return;
        }
        const toTray = loadCloseToTray();
        if (hasInFlightSessions(sessionsRef.current)) {
          flushHarnessEvents();
          if (!toTray && !IS_MAC) {
            void closeBusyWindow();
            return;
          }
          // Not `persistQuitState`: that marks the live turns interrupted.
          void persistLiveTranscripts(sessionsRef.current);
          void hideCurrentWindow();
          return;
        }
        void (async () => {
          if (!(await flushPersistence())) return;
          try {
            await persistQuitState(
              sessionsRef.current,
              tabsRef.current,
              activeTabIdRef.current,
              projectCwdRef.current,
              readProjectReturnMemory(),
              "quit",
              projectTerminalsRef.current,
              lastDockSideRef.current ?? undefined,
              keepWorkspaceTab,
            );
          } catch {
            await message(
              "VibeGrid could not save your latest changes. Closing was cancelled; please try again.",
              { title: "VibeGrid", kind: "error" },
            );
            return;
          }
          await (toTray ? hideCurrentWindow() : closeCurrentWindow());
        })();
      })
      .then((fn) => {
        unlistenClose = fn;
      });
    return () => {
      releaseQuit();
      unlistenClose?.();
    };
  }, [
    flushHarnessEvents,
    flushPersistence,
    keepWorkspaceTab,
    readProjectReturnMemory,
  ]);

  const loadProjectHistory = useCallback(async (cwd: string) => {
    if (!cwd || cwd === "~") return;
    // `history` holds every visited project's rows and the sidebar filters it
    // by cwd, so a project loaded once paints from cache on the way back and
    // revalidates quietly underneath the cards already on screen. Whether the
    // first load is still pending is derived from `loadedProjects`, not
    // tracked here — a status set from this effect lands a render too late to
    // suppress the empty state.
    const key = normalizeProjectPath(cwd);
    if (historyLoadsInFlightRef.current.has(key)) return;
    historyLoadsInFlightRef.current.add(key);
    setHistoryErrors((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    try {
      const rows = await listSessionsByProject(cwd);
      setHistory((current) => replaceProjectHistory(current, cwd, rows));
      setLoadedProjects((prev) =>
        prev.has(key) ? prev : new Set(prev).add(key),
      );
    } catch {
      // Cached rows stay on screen; the error rides alongside them.
      setHistoryErrors((prev) => new Set(prev).add(key));
    } finally {
      historyLoadsInFlightRef.current.delete(key);
    }
  }, []);

  // General chats live in per-session folders, so they cannot be loaded by
  // querying the currently selected project.
  const [generalHistoryError, setGeneralHistoryError] = useState(false);
  const [generalHistoryAttempt, setGeneralHistoryAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setGeneralHistoryError(false);
    void listGeneralSessions().then((rows) => {
      if (cancelled) return;
      setHistory((current) => {
        const byId = new Map(rows.map((row) => [row.id, row]));
        for (const row of current) byId.set(row.id, row);
        return [...byId.values()];
      });
    }).catch(() => { if (!cancelled) setGeneralHistoryError(true); });
    return () => { cancelled = true; };
  }, [generalHistoryAttempt]);

  const refreshHistory = useCallback(
    async (cwd: string) => loadProjectHistory(cwd),
    [loadProjectHistory],
  );

  useEffect(() => {
    void refreshHistory(sidebarCwd);
  }, [sidebarCwd, refreshHistory]);

  useEffect(() => {
    if (!inboxViewOpen) return;
    let cancelled = false;
    void listLinkedSessions()
      .then((rows) => {
        if (!cancelled) setStoredLinkedSessions(rows);
      })
      .catch(() => {
        // Already-loaded and live sessions still provide a useful fallback.
      });
    return () => {
      cancelled = true;
    };
  }, [inboxViewOpen]);

  useEffect(() => {
    prefetchProjectFiles(gitCwd);
  }, [gitCwd]);

  useEffect(() => {
    let timer: number | undefined;
    const observe = () => {
      const sessions = sessionState.snapshot();
      const liveIds = new Set(sessions.map((session) => session.id));
      const visibleIds = openSessionIds(tabsRef.current);
      for (const session of sessions) {
        if (
          removingSessionIds.current.has(session.id) ||
          switchingWorktrees.current.has(session.id)
        )
          continue;
        const previouslyObserved = observedSessions.current.get(session.id);
        if (previouslyObserved === session) continue;
        observedSessions.current.set(session.id, session);
        const queueChanged =
          previouslyObserved?.queuedMessages !== session.queuedMessages ||
          previouslyObserved?.queueStatus !== session.queueStatus;
        const parked = !visibleIds.has(session.id);
        const newlyBound =
          !!session.providerSessionId &&
          lastBoundProvider.current.get(session.id) !==
            session.providerSessionId;
        const lastUserId = lastUserBlockId(session);
        const newUserTurn =
          !!lastUserId &&
          lastPersistedUserBlock.current.get(session.id) !== lastUserId;
        if (newlyBound && session.providerSessionId) {
          lastBoundProvider.current.set(session.id, session.providerSessionId);
        }
        if (newUserTurn && lastUserId) {
          lastPersistedUserBlock.current.set(session.id, lastUserId);
        }
        if (
          (newlyBound || newUserTurn || queueChanged) &&
          shouldPersistSession(session)
        ) {
          persistSession(session);
        }
        if (
          shouldPersistSession(session) &&
          (!session.busy ||
            parked ||
            newlyBound ||
            newUserTurn ||
            !lastPersisted.current.has(session.id))
        ) {
          pendingPersist.current.set(session.id, session);
        }
      }
      for (const sessionId of observedSessions.current.keys()) {
        if (liveIds.has(sessionId)) continue;
        observedSessions.current.delete(sessionId);
        pendingPersist.current.delete(sessionId);
      }
      if (pendingPersist.current.size === 0) return;

      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        enqueuePendingSessions();
      }, 650);
    };
    observe();
    const unsubscribe = sessionState.observe(observe);
    return () => {
      unsubscribe();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [enqueuePendingSessions, persistSession, sessionState]);

  useEffect(() => {
    const refs = inFlightRefs(sessions, tabs);
    if (refs.length > 0) sawInFlight.current = true;
    const key = inFlightSnapshotKey(refs);
    if (
      !shouldWriteInFlightSnapshot(
        key,
        refs,
        inFlightSyncKey.current,
        sawInFlight.current,
      )
    ) {
      return;
    }
    persistenceQueue.enqueue("in-flight", async () => {
      await replaceInFlightSessions(refs);
      inFlightSyncKey.current = key;
    });
  }, [persistenceQueue, sessions, tabs]);

  useEffect(() => {
    if (windowTransfer) return;
    const snapshot = collectWorkspaceSnapshot(
      tabs,
      sessions,
      activeTabId,
      projectCwd,
      reconcileProjectReturn({
        memory: projectReturnRef.current,
        tabs,
        sessions,
        activeTabId,
      }),
      projectTerminals,
      lastDockSide ?? undefined,
      keepWorkspaceTab,
    );
    const key = workspaceSnapshotKey(snapshot);
    if (workspaceSyncKey.current === key) return;
    persistenceQueue.enqueue(
      "workspace",
      async () => {
        await saveWorkspaceSnapshot(snapshot);
        workspaceSyncKey.current = key;
      },
      250,
    );
  }, [
    persistenceQueue,
    tabs,
    sessions,
    activeTabId,
    projectCwd,
    projectTerminals,
    lastDockSide,
    windowTransfer,
    keepWorkspaceTab,
    projectWorktree?.path,
    workspaceNavigation.revision,
  ]);

  // A chat that belongs to no project runs in its own folder under app data, not
  // in the user's home, so nothing the agent writes lands in $HOME. The default
  // project above wins when there is one; the guard keeps a real cwd untouched.
  useEffect(() => {
    const projectless = sessions.filter((session) =>
      needsChatWorkspace(session.cwd),
    );
    if (projectless.length === 0) return;
    for (const session of projectless) {
      adoptChatWorkspace(session.id, (id, cwd) =>
        setSessions((prev) =>
          prev.map((entry) =>
            entry.id === id && needsChatWorkspace(entry.cwd)
              ? { ...entry, cwd }
              : entry,
          ),
        ),
      );
    }
  }, [sessions]);

  useEffect(() => {
    if (lastProjectPath()) return;
    void invoke<string>("default_cwd")
      .then((cwd) => {
        if (!looksLikeProject(cwd)) return;
        setProjectCwd(cwd);
        setRecents((prev) => (prev.length > 0 ? prev : rememberProject(cwd)));
        setSessions((prev) =>
          prev.map((s) => (s.cwd === "~" ? { ...s, cwd } : s)),
        );
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setTabs((prev) => {
      let changed = false;
      const next = prev.map((tab) => {
        const isolated = isolateTerminalPanes(tab);
        if (isolated !== tab) changed = true;
        return isolated;
      });
      return changed ? next : prev;
    });
  }, [tabs]);

  // Tabs are views. Hidden idle sessions drop their child. A visible session
  // keeps its child for a few minutes after a turn so follow-ups stay instant,
  // then parks it and resumes on the next prompt.
  useIdleSessionDetach({
    sessions,
    sessionsRef,
    tabs,
    tabsRef,
    orchestrationRuns,
    liveAgentsEnabled,
    unseenFinishedIds,
    openingSessionIds,
    loadedSessionCache,
    skipForgetSessionIds,
    persistSession,
    setSessions,
  });

  const activateTab = useCallback(
    (
      id: string,
      paneId?: string,
      reason: "session" | "workspace" = "session",
    ) => {
      sessionNavigationEpoch.current += 1;
      if (id !== activeTabIdRef.current) beginTabSwitch(id);
      closeMonoView();
      const tab = tabsRef.current.find((entry) => entry.id === id);
      const nextFocusedId =
        tab &&
        paneId &&
        (leafIds(tab.layout).includes(paneId) ||
          tab.editorPanes.some((entry) => entry.id === paneId) ||
          (tab.terminalPanes ?? []).some((entry) => entry.id === paneId))
          ? paneId
          : tab?.focusedId;

      if (reason === "workspace") setActiveTabIdState(id);
      else setActiveTabId(id);
      if (tab && nextFocusedId && nextFocusedId !== tab.focusedId) {
        setTabs((prev) =>
          prev.map((entry) =>
            entry.id === id
              ? { ...entry, focusedId: nextFocusedId, diffFocused: false }
              : entry,
          ),
        );
      }

      if (tab) {
        const focusedTab = nextFocusedId
          ? { ...tab, focusedId: nextFocusedId }
          : tab;
        const cwd = focusedWorkspaceTabCwd(focusedTab, sessionsRef.current);
        if (cwd && looksLikeProject(cwd)) {
          const normalized = normalizeProjectPath(cwd);
          if (!sameProjectPath(normalized, projectCwdRef.current)) {
            setProjectCwd(normalized);
            setRecents(rememberProject(normalized));
          }
        }
      }
      setComposerFocused(
        !!nextFocusedId &&
          sessionsRef.current.some((session) => session.id === nextFocusedId),
      );
    },
    [],
  );

  const commitTabVisit = useCallback((history: TabVisitHistory) => {
    tabVisitRef.current = history;
    const canBack = canTabVisitBack(history);
    const canForward = canTabVisitForward(history);
    setTabVisitNav((prev) =>
      prev.canBack === canBack && prev.canForward === canForward
        ? prev
        : { canBack, canForward },
    );
  }, []);

  useEffect(() => {
    const openIds = new Set(tabs.map((tab) => tab.id));
    let next = pruneTabVisitHistory(tabVisitRef.current, openIds, activeTabId);
    if (tabVisitFromHistoryRef.current) {
      tabVisitFromHistoryRef.current = false;
    } else if (next.current !== activeTabId) {
      next = recordTabVisit(next, activeTabId);
    }
    commitTabVisit(pruneTabVisitHistory(next, openIds, activeTabId));
  }, [activeTabId, commitTabVisit, tabs]);

  /** `cwd` scopes group inheritance: a tab from another project starts alone. */
  const insertBeside = useCallback(
    (
      prev: WorkspaceTab[],
      tab: WorkspaceTab,
      anchorId: string | undefined,
      cwd?: string,
    ) =>
      insertTabBesideActive(prev, tab, anchorId, (id) =>
        id === tab.id ? (cwd ? projectName(cwd) : undefined) : projectOfTab(id),
      ),
    [projectOfTab],
  );

  const insertBesideActive = useCallback(
    (prev: WorkspaceTab[], tab: WorkspaceTab, cwd?: string) =>
      insertBeside(prev, tab, activeTabIdRef.current, cwd),
    [insertBeside],
  );
  return { projectCwd, setProjectCwd, recents, setRecents, sessions, setSessions, sessionsRef, sessionState, sessionRemovalDialog, setSessionRemovalDialog, coldResumePrompt, setColdResumePrompt, composerDraftResetTokens, setComposerDraftResetTokens, switchingWorktrees, removingWorktreePaths, removalConfirmationPending, tabs, setTabs, projectTerminals, setProjectTerminals, setLastDockSide, lastDockSideRef, projectTerminalFocused, setProjectTerminalFocused, activeTabId, setActiveTabIdState, monoViewId, setMonoViewId, monoOverviewOpen, setMonoOverviewOpen, monoOverviewTab, setMonoOverviewTab, monoSettingsFor, setMonoSettingsFor, monoOverviewDocument, setMonoOverviewDocument, setMonoShownSession, onOpenMonoArtifact, monoChangesRequest, setMonoChangesRequest, monoActivity, setMonoActivity, monoShownSessionFocused, setMonoShownSessionFocused, shownMonoSessionId, shownMonoSessionIdRef, onShowMonoActivity, monoViewIdRef, monoViewRequest, closeMonoView, composerFocused, setComposerFocused, composerFocusToken, setComposerFocusToken, tabProjectsRef, projectOfTab, projectRailOpen, setProjectRailOpen, tourOpen, setTourOpen, onboardingOpen, finishOnboarding, startTourFromOnboarding, sessionSidebarOpen, setSessionSidebarOpen, sessionSidebarMaximized, setSessionSidebarMaximized, environmentOpen, setEnvironmentOpen, tabCloseScope, currentProjectDock, dockVisible, filesSearchOpen, setFilesSearchOpen, searchFocusToken, setSearchFocusToken, hubsViewOpen, setHubsViewOpen, searchViewOpen, setSearchViewOpen, searchViewFocusToken, setSearchViewFocusToken, searchReturnFocus, inboxViewOpen, setInboxViewOpen, linkedWorkItemPanels, setLinkedWorkItemPanels, linkedWorkItemPanelRequest, closeLinkedWorkItemPanel, inboxAskPortal, setInboxAskPortal, openingInboxSessions, notesViewOpen, setNotesViewOpen, canvasViewOpen, setCanvasViewOpen, libraryOpen, setLibraryOpen, tasksViewOpen, setTasksViewOpen, boardViewOpen, setBoardViewOpen, todos, automationsViewOpen, setAutomationsViewOpen, agentsViewOpen, setAgentsViewOpen, pluginsViewOpen, setPluginsViewOpen, usageViewOpen, setUsageViewOpen, importDialogOpen, setImportDialogOpen, activeAppView, inspectedWorkerId, setInspectedWorkerId, workerDetailRequest, setWorkerDetailRequest, subagentBesideRequest, orchestrationRuns, notesEnabled, canvasEnabled, collapsedProjectRailMode, setCollapsedProjectRailMode, sessionPanelHost, setSessionPanelHost, settingsOpen, setSettingsOpen, browserOverlayVisible, settingsReturnViewRef, updateNotice, setUpdateNotice, whatsNewVersion, setWhatsNewVersion, announcementVersion, feedbackContext, setFeedbackContext, monosEnabled, monosSnap, leaveCoveringMono, providerSignInRequest, setProviderSignInRequest, settingsSection, setSettingsSection, settingsAnchor, setSettingsAnchor, notificationProjectPath, setNotificationProjectPath, notificationSettingsRequest, setNotificationSettingsRequest, editorNavigation, setEditorNavigation, editorNavigationToken, filePickerOpen, setFilePickerOpen, filePickerInitialQuery, setFilePickerInitialQuery, filePickerResetToken, setFilePickerResetToken, dirtyFiles, setDirtyFiles, fileErrorCounts, setFileErrorCounts, history, setHistory, storedLinkedSessions, setStoredLinkedSessions, btwRequestsRef, loadedProjects, setLoadedProjects, historyErrors, linkedSessionUpdatesRef, linkedWorkItemActivityFetches, queueDispatchingRef, queueDispatchVersion, setQueueDispatchVersion, usageResumingRef, usageResetLookups, tabsRef, dirtyFilesRef, projectTerminalsRef, projectTerminalFocusedRef, activeTabIdRef, projectWorktree, workspacePins, tabWorkspace, tabWorktreeOf, navigationHandlers, workspaceNavigation, sessionNavigationEpoch, setActiveTabId, projectCwdRef, hubsViewOpenRef, searchViewOpenRef, inboxViewOpenRef, notesViewOpenRef, canvasViewOpenRef, tasksViewOpenRef, boardViewOpenRef, automationsViewOpenRef, agentsViewOpenRef, pluginsViewOpenRef, usageViewOpenRef, settingsOpenRef, sessionNavigationIdsRef, filePickerOpenRef, whatsNewVersionRef, readProjectReturnMemory, tabVisitRef, tabVisitFromHistoryRef, tabVisitNav, turnGen, editedResends, persistenceQueue, persistence, lastPersisted, lastBoundProvider, lastPersistedUserBlock, sawInFlight, pendingPersist, removingSessionIds, loadedSessionCache, sessionLoads, sessionLoadEpochs, openingSessionIds, activeSessionPrefetch, transcriptPool, projectLocationSyncs, submitAfterProjectSyncRef, flushHarnessEvents, stopSessionForRemoval, sidebarCwdRef, persistSession, enqueueHarnessEvent, activeTab, active, monoViewSession, monoCovers, activeLinkedWorkItemPanel, sessionDefaults, sidebarCwd, setSidebarTabSelection, sidebarTab, setSidebarTab, historyFailed, historyPending, gitCwd, terminalCwd, explorerRootLabel, filesCwd, gitCwdRef, projectBranches, busySessionIds, approvalSessionIds, activeSessionId, activeSessionIdRef, activeSessionRecord, promptableSessions, unseenFinishedIds, hubSummaries, monoReplies, liveAgents, hiddenApprovalToasts, reminderNoticesHeight, setReminderNoticesHeight, harnessUpdateHeight, setHarnessUpdateHeight, loadProjectHistory, generalHistoryError, setGeneralHistoryAttempt, refreshHistory, activateTab, commitTabVisit, insertBeside, insertBesideActive };
}

export type useWorkspaceCoreOutput = ReturnType<typeof useWorkspaceCore>;
