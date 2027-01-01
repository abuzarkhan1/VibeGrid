import { ThemeHost } from "../features/themes/ThemeLibrary";
import { RemoteNotice } from "../features/remote-notice/RemoteNotice";
import { LiquidGlassWallpaper } from "./shell/LiquidGlassWallpaper";
import { PersistenceStatus } from "../shared/ui/PersistenceStatus";
import { SessionStateContext } from "../features/sessions/model/sessionStateStore";
import { FleetLaunchCover } from "../features/fleet/ui/FleetLaunchCover";
import {
  OrchestrationActions,
  OrchestrationWorkers,
} from "../features/orchestration/ui/OrchestrationActions";
import { message } from "@tauri-apps/plugin-dialog";
import { Suspense, useEffect } from "react";
import { AppUpdateDialog } from "./shell/AppUpdateDialog";
import { QuitChatsDialog } from "./shell/QuitChatsDialog";
import { ApprovalToasts } from "../features/sessions/ui/ApprovalToasts";
import { ResourcePressureNotice } from "../features/notifications/ui/ResourcePressureNotice";
import { HarnessUpdateNotice } from "../features/providers/ui/HarnessUpdateNotice";
import { WhatsNewDialog } from "./shell/WhatsNewDialog";
import { WhatsNewAnnouncement } from "./announcements/WhatsNewAnnouncement";
import { FeatureTour } from "./onboarding/FeatureTour";
import { OnboardingDialog } from "./onboarding/OnboardingDialog";
import { resetTourSeen } from "./onboarding/model/featureTour";
import { FeedbackInboxNotice } from "../features/feedback/ui/FeedbackInboxNotice";
import { ProviderSignInDialog } from "../features/sessions/ui/ProviderSignInDialog";
import { AppViewSurface } from "../features/workspace/ui/AppViewSurface";
import { MenuBar } from "./shell/MenuBar";
import { FilePicker } from "../features/files/ui/FilePicker";
import { SessionRemovalDialog } from "../features/sessions/ui/SessionRemovalDialog";
import { ColdResumeDialog } from "../features/sessions/ui/ColdResumeDialog";
import { IS_MAC } from "../platform/tauri/platform";
import { appsnapOpenPermissionSettings } from "../platform/tauri/appsnap";
import { AppSnapWindowPicker } from "../features/appsnap/ui/WindowPicker";
import { AppSnapPermissionDialog } from "../features/appsnap/ui/PermissionDialog";
import {
  applyUiScale,
  loadUiScale,
  saveUiScale,
  UI_SCALE_DEFAULT,
  zoomInUiScale,
  zoomOutUiScale,
} from "../features/settings/model/uiScale";
import type { WindowTransferPayload } from "./model/windowTransfer";
import { registerBuiltinHarnesses } from "../integrations/harness";
import { sameProjectPath } from "../features/projects/model/recents";
import type { SessionSummary } from "../features/sessions/data/sessionStore";
import { TranscriptPoolOutlet } from "../features/sessions/ui/TranscriptPool";
import { ReminderNotices } from "../features/sessions/ui/ReminderNotices";
import { isVibeSession } from "../features/vibes/model/vibe";
import { PaneTree } from "../features/workspace/ui/PaneTree";
import { SessionPane } from "../features/sessions/ui/SessionPane";
import { SessionSurface } from "../features/sessions/ui/SessionSurface";
import { ProjectTerminalDock } from "../features/terminal/ui/ProjectTerminalDock";
import { Modal } from "../shared/ui/Modal";
import { LibraryPanel } from "../features/library";
import { requestTranscriptJump } from "../features/sessions/model/transcriptJump";
import { AddRemoteProjectDialog } from "../features/connections/ui/AddRemoteProjectDialog";
import type { InstalledUpdate } from "./model/updateNotice";
import type { ResumedWorkspace } from "./model/appLifecycle";
import { useWorkspaceCore } from "./hooks/useWorkspaceCore";
import { useWorkspaceTabs } from "./hooks/useWorkspaceTabs";
import { useWorkspaceFiles } from "./hooks/useWorkspaceFiles";
import { useWorkspaceSessions } from "./hooks/useWorkspaceSessions";
import { useWorkspaceTurns } from "./hooks/useWorkspaceTurns";
import { useWorkspaceAutomation } from "./hooks/useWorkspaceAutomation";
import { useWorkspaceLifecycle } from "./hooks/useWorkspaceLifecycle";
import { isLocalProject } from "../features/projects/model/recents";
import { useWorkspaceActions } from "./hooks/useWorkspaceActions";
import { useWorkspaceChrome } from "./hooks/useWorkspaceChrome";
import {
  SearchView,
  SettingsView,
  InboxView,
  LinkedWorkItemPanel,
  NotesView,
  CanvasView,
  CanvasRuntime,
  AutomationsView,
  AgentsView,
  TasksView,
  BoardView,
  UsageView,
  PluginsView,
  HubView,
  ImportDialog,
  FeedbackDialog,
  TeammatesPage,
} from "./workspaceSurfaces";
import type { WorkspacePropsInput } from "./model/workspaceTypes";

registerBuiltinHarnesses();

type AppProps = {
  windowTransfer?: WindowTransferPayload | null;
  resumed?: ResumedWorkspace | null;
  installedUpdate?: InstalledUpdate | null;
  history?: SessionSummary[];
  historyCwd?: string | null;
};

import { TeammateDialogsHost } from "../features/teammates/ui/TeammateDialogsHost";
import { PhoneRequests } from "../features/mobile/ConfirmPhone";
import { useMobileBridge } from "../features/mobile/useMobileBridge";
import { useTeammateWorkspaceBridge } from "./hooks/useTeammateWorkspaceBridge";

const CREW_PRELOAD_DELAY_MS = 2_500;

export default function App(props: AppProps) {
  useEffect(() => {
    const timer = window.setTimeout(
      () => void TeammatesPage.preload().catch(() => undefined),
      CREW_PRELOAD_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <Suspense fallback={null}>
      <Workspace {...props} />
    </Suspense>
  );
}

function Workspace({
  windowTransfer = null,
  resumed = null,
  installedUpdate = null,
  history: bootHistory = [],
  historyCwd: bootHistoryCwd = null,
}: AppProps) {
  const workspaceProps: WorkspacePropsInput = {
    windowTransfer,
    resumed,
    installedUpdate,
    bootHistory,
    bootHistoryCwd,
  };
  const part1 = useWorkspaceCore(workspaceProps);
  const state1 = { ...workspaceProps, ...part1 };
  const part2 = useWorkspaceTabs(state1);
  const state2 = { ...state1, ...part2 };
  const part3 = useWorkspaceFiles(state2);
  const state3 = { ...state2, ...part3 };
  const part4 = useWorkspaceSessions(state3);
  const state4 = { ...state3, ...part4 };
  const part5 = useWorkspaceTurns(state4);
  const state5 = { ...state4, ...part5 };
  const part6 = useWorkspaceAutomation(state5);
  const state6 = { ...state5, ...part6 };
  const part7 = useWorkspaceLifecycle(state6);
  const state7 = { ...state6, ...part7 };
  const part8 = useWorkspaceActions(state7);
  const state8 = { ...state7, ...part8 };
  const part9 = useWorkspaceChrome(state8);
  const state9 = { ...state8, ...part9 };
  useMobileBridge(state9);
  useTeammateWorkspaceBridge({
    sessionsRef: state9.sessionsRef,
    setSessions: state9.setSessions,
    projectCwdRef: state9.projectCwdRef,
    sessions: state9.sessions,
    ensureOpenSession: state9.ensureOpenSession,
    onSubmit: state9.onSubmit,
    onStop: state9.onStop,
    onApproval: state9.onApproval,
    onQuestionReply: state9.onQuestionReply,
    openTeammatesView: state9.openTeammatesView,
    closeTeammatesView: state9.closeTeammatesView,
    teammatesOpen: state9.teammatesOpen,
    activeTeammateId: state9.activeTeammateId,
    activeSessionId: state9.activeSessionId,
    activeTaskId: state9.activeTeammateTaskId,
    excludedSessions: state9.monoSessionIds,
    chatVisible: !state9.activeAppView && !state9.searchViewOpen && !state9.settingsOpen && !state9.libraryOpen && !state9.monoViewSession,
    openChat: (id) => {
      state9.closeTeammatesView();
      state9.setSettingsOpen(false);
      state9.setLibraryOpen(false);
      state9.onSelectLiveAgent(id);
    },
  });
  const {
    sessionState,
    orchestrationActions,
    orchestrationWorkers,
    titleBarSpansWindow,
    workspaceTitleBar,
    sessionSidebarMaximized,
    sessionSidebar,
    hubsViewOpen,
    teammatesOpen,
    settingsOpen,
    inboxViewOpen,
    notesViewOpen,
    canvasViewOpen,
    tasksViewOpen,
    boardViewOpen,
    automationsViewOpen,
    agentsViewOpen,
    pluginsViewOpen,
    usageViewOpen,
    onNewSession,
    onNewTerminal,
    onToggleProjectTerminal,
    onGoToFile,
    onToggleSidebar,
    onToggleSessionSidebarShortcut,
    onToggleChanges,
    activeTabId,
    onCloseOtherTabs,
    onCloseAllTabs,
    pickProject,
    setImportDialogOpen,
    onFindInProject,
    onOpenInbox,
    notesEnabled,
    onOpenNotes,
    onOpenLibrary,
    titleBarInBody,
    dockGridRef,
    projectTerminals,
    monoCovers,
    projectCwd,
    projectTerminalFocused,
    focusProjectTerminal,
    onHideProjectTerminal,
    onProjectTerminalSide,
    paintDockSize,
    commitDockSize,
    onOpenAgents,
    onRelaunchLastFleet,
    lastFleetLaunch,
    onSelectProjectTerminal,
    onCloseProjectTerminal,
    onCloseOtherProjectTerminals,
    onReorderProjectTerminals,
    onTerminalMetaChange,
    getTerminalInitialInput,
    onTerminalInputSent,
    tabs,
    terminalFleetsByTab,
    preparingTerminalFleets,
    sessionPaneProps,
    filesSearchOpen,
    sessionRemovalDialog,
    remoteProjectDialogOpen,
    browserOverlayVisible,
    sessions,
    onCloseBrowserPane,
    onCloseCanvasPane,
    onBrowserTabChange,
    onAddBrowserTab,
    onCloseBrowserTab,
    onActivateBrowserTab,
    dirtyFiles,
    fileErrorCounts,
    monoViewId,
    active,
    composerFocused,
    composerFocusToken,
    onSelectFileSurface,
    onCloseFile,
    onCloseOtherFiles,
    onPinFile,
    onReorderFiles,
    onFileDirtyChange,
    onFileErrorCountChange,
    transcriptPool,
    onRatio,
    editorNavigation,
    onUpdatePlan,
    onMovePane,
    onDetachPane,
    monoShownSessionActive,
    onShowMonoActivity,
    onOpenMonoArtifact,
    onOpenMonoDiff,
    onCommitMonoChanges,
    monoActivityShownTurnId,
    onOpenMonoSession,
    monoLaunchedSessions,
    shownMonoSessionId,
    linkedWorkItemPanels,
    repairSessions,
    onRepairChecks,
    closeLinkedWorkItemPanel,
    onOpenInboxSession,
    recents,
    activeLinkedWorkItemPanel,
    monoOverviewPanel,
    monoSettingsDialog,
    hubSummaries,
    onSelectProject,
    onSelectHistorySession,
    searchViewOpen,
    gitCwd,
    history,
    searchViewFocusToken,
    onLeaveSearch,
    onNewGeneralSession,
    setHubsViewOpen,
    setSettingsOpen,
    setInboxViewOpen,
    setNotesViewOpen,
    setCanvasViewOpen,
    setAutomationsViewOpen,
    setAgentsViewOpen,
    setTasksViewOpen,
    setBoardViewOpen,
    setPluginsViewOpen,
    setUsageViewOpen,
    onOpenFile,
    inboxAskPortal,
    sidebarCwd,
    projectRailOpen,
    compactProjectRail,
    compactRailActive,
    onLeaveInbox,
    onStartInboxItem,
    onAskInboxItem,
    onRestartInboxAsk,
    setInboxAskPortal,
    inboxRelatedSessions,
    onOpenInboxIntegrations,
    onLeaveNotes,
    onLeaveCanvas,
    onLeaveAutomations,
    launchAutomation,
    onOpenAutomationSession,
    onLeaveAgents,
    onLaunchFleet,
    onLeaveTasks,
    taskThreadStates,
    taskSessionOptions,
    onOpenTaskSession,
    onDelegateTask,
    onLeaveBoard,
    onOpenBoardSession,
    onOpenBoardTodo,
    onLeavePlugins,
    onLeaveUsage,
    persistence,
    persistenceQueue,
    settingsSection,
    settingsAnchor,
    notificationProjectPath,
    notificationSettingsRequest,
    sidebarHistory,
    onRemoveWorktree,
    onCheckWorktreeRemoval,
    onDeleteWorktreeSessions,
    onCloseSettings,
    onSelectSettingsSection,
    onOpenArchivedSession,
    onArchiveHistorySession,
    onDeleteHistorySession,
    onRestoreProject,
    onRemoveProject,
    onOpenWhatsNew,
    onOpenFeedback,
    setTourOpen,
    collapsedProjectRailMode,
    setCollapsedProjectRailMode,
    setSessionPanelHost,
    filePickerOpen,
    filePickerResetToken,
    filesCwd,
    openFilePaths,
    filePickerInitialQuery,
    actions,
    setFilePickerOpen,
    setSessionRemovalDialog,
    coldResumePrompt,
    onColdResumeChoice,
    importDialogOpen,
    libraryOpen,
    setLibraryOpen,
    reminderNoticesHeight,
    setHarnessUpdateHeight,
    sessionsRef,
    onStop,
    hiddenApprovalToasts,
    harnessUpdateHeight,
    onOpenApprovalSession,
    onApproval,
    sessionReminders,
    openSettings,
    setReminderNoticesHeight,
    whatsNewVersion,
    setWhatsNewVersion,
    announcementVersion,
    onboardingOpen,
    startTourFromOnboarding,
    finishOnboarding,
    tourOpen,
    feedbackContext,
    setFeedbackContext,
    quitDialogRequest,
    appSnap,
    setRemoteProjectDialogOpen,
    providerSignInRequest,
    setProviderSignInRequest,
  } = state9;

  return (
    <SessionStateContext.Provider value={sessionState}>
      <OrchestrationActions.Provider value={orchestrationActions}>
        <OrchestrationWorkers.Provider value={orchestrationWorkers}>
          <div className="workspace-background relative isolate flex h-full flex-col bg-background-base text-content">
            <LiquidGlassWallpaper />
            <CanvasRuntime />
            {titleBarSpansWindow ? workspaceTitleBar : null}
            <RemoteNotice />
            <FeedbackInboxNotice />
            <div className="relative z-[1] flex min-h-0 min-w-0 flex-1">
              <div className={sessionSidebarMaximized ? "hidden" : "contents"}>
                {sessionSidebar}
              </div>

              <div className="contents">
                <div className="chat-layout relative flex min-w-0 flex-1">
                  <div
                    data-workspace-surface
                    className={
                      sessionSidebarMaximized
                        ? "hidden"
                        : "flex min-h-0 min-w-0 flex-1 flex-col body-surface"
                    }
                  >
                    <div
                      data-workspace-home
                      className={
                        sessionSidebarMaximized ||
                        hubsViewOpen ||
                        teammatesOpen ||
                        settingsOpen ||
                        inboxViewOpen ||
                        notesViewOpen ||
                        canvasViewOpen ||
                        tasksViewOpen ||
                        boardViewOpen ||
                        automationsViewOpen ||
                        agentsViewOpen ||
                        pluginsViewOpen ||
                        usageViewOpen
                          ? "hidden"
                          : "flex min-h-0 min-w-0 flex-1 flex-col"
                      }
                      aria-hidden={
                        sessionSidebarMaximized ||
                        hubsViewOpen ||
                        teammatesOpen ||
                        settingsOpen ||
                        inboxViewOpen ||
                        notesViewOpen ||
                        canvasViewOpen ||
                        tasksViewOpen ||
                        boardViewOpen ||
                        automationsViewOpen ||
                        agentsViewOpen ||
                        pluginsViewOpen ||
                        usageViewOpen
                      }
                      inert={
                        sessionSidebarMaximized ||
                        hubsViewOpen ||
                        teammatesOpen ||
                        settingsOpen ||
                        inboxViewOpen ||
                        notesViewOpen ||
                        canvasViewOpen ||
                        tasksViewOpen ||
                        boardViewOpen ||
                        automationsViewOpen ||
                        agentsViewOpen ||
                        pluginsViewOpen ||
                        usageViewOpen ||
                        undefined
                      }
                    >
                      {!IS_MAC ? (
                        <MenuBar
                          localProject={isLocalProject(projectCwd)}
                          onNew={() => actions.current.onNewFocused()}
                          onNewTerminalTab={() => actions.current.onNewTerminalTab()}
                          onCommandPalette={() => actions.current.onOpenCommandPalette()}
                          onSplit={(direction) => actions.current.onSplit(direction)}
                          onFocus={(direction) => actions.current.onFocusDir(direction)}
                          onNewSession={onNewSession}
                          onNewTerminal={onNewTerminal}
                          onToggleTerminal={onToggleProjectTerminal}
                          onGoToFile={onGoToFile}
                          onToggleSidebar={onToggleSidebar}
                          onToggleSessionSidebar={
                            onToggleSessionSidebarShortcut
                          }
                          onShowSourceControl={onToggleChanges}
                          onCloseCurrentTab={() => actions.current.onCloseFocused()}
                          onCloseOtherTabs={onCloseOtherTabs}
                          onCloseAllTabs={onCloseAllTabs}
                          onPickProject={pickProject}
                          onImportConversations={() =>
                            setImportDialogOpen(true)
                          }
                          onFindInProject={onFindInProject}
                          onSearch={() => actions.current.onSearchCommand()}
                          onOpenInbox={onOpenInbox}
                          onOpenNotes={notesEnabled ? onOpenNotes : undefined}
                          onOpenLibrary={onOpenLibrary}
                          onZoomIn={() => {
                            const next = saveUiScale(
                              zoomInUiScale(loadUiScale()),
                            );
                            void applyUiScale(next);
                          }}
                          onZoomOut={() => {
                            const next = saveUiScale(
                              zoomOutUiScale(loadUiScale()),
                            );
                            void applyUiScale(next);
                          }}
                          onZoomReset={() => {
                            saveUiScale(UI_SCALE_DEFAULT);
                            void applyUiScale(UI_SCALE_DEFAULT);
                          }}
                        />
                      ) : null}
                      <div className="flex min-h-0 min-w-0 flex-1">
                        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                          {titleBarInBody ? workspaceTitleBar : null}

                          <main className="relative flex min-h-0 min-w-0 flex-1">
                            <div
                              ref={dockGridRef}
                              className="grid h-full min-h-0 min-w-0 flex-1"
                            >
                              {projectTerminals.map((dock) => {
                                const show =
                                  dock.open &&
                                  !monoCovers &&
                                  !teammatesOpen &&
                                  sameProjectPath(dock.projectPath, projectCwd);
                                return (
                                  <div
                                    key={dock.projectPath}
                                    className={
                                      show
                                        ? "h-full min-h-0 min-w-0 w-full overflow-hidden"
                                        : "hidden"
                                    }
                                    style={
                                      show ? { gridArea: "dock" } : undefined
                                    }
                                    aria-hidden={!show}
                                    data-dock-shown={show ? "" : undefined}
                                  >
                                    <ProjectTerminalDock
                                      dock={dock}
                                      focused={show && projectTerminalFocused}
                                      onFocus={focusProjectTerminal}
                                      onHide={onHideProjectTerminal}
                                      onSideChange={onProjectTerminalSide}
                                      onSizePaint={paintDockSize}
                                      onSizeCommit={commitDockSize}
                                      onAddTerminal={onNewTerminal}
                                      onOpenAgents={onOpenAgents}
                                      onRelaunchLastFleet={onRelaunchLastFleet}
                                      relaunchAvailable={!!lastFleetLaunch}
                                      onSelectTerminal={onSelectProjectTerminal}
                                      onCloseTerminal={onCloseProjectTerminal}
                                      onCloseOtherTerminals={
                                        onCloseOtherProjectTerminals
                                      }
                                      onReorderTerminals={
                                        onReorderProjectTerminals
                                      }
                                      onTerminalMetaChange={
                                        onTerminalMetaChange
                                      }
                                      terminalInitialInput={
                                        getTerminalInitialInput
                                      }
                                      onTerminalStart={onTerminalInputSent}
                                    />
                                  </div>
                                );
                              })}
                              <div
                                className="relative flex min-h-0 min-w-0 flex-row"
                                style={{ gridArea: "main" }}
                              >
                                <div className="relative min-h-0 min-w-0 flex-1">
                                  {tabs.map((tab) => {
                                    const terminalFleet =
                                      terminalFleetsByTab.get(tab.id);
                                    const preparing =
                                      terminalFleet &&
                                      preparingTerminalFleets.has(
                                        terminalFleet.config.launchGroupId,
                                      );
                                    return (
                                      <div
                                        key={tab.id}
                                        data-workspace-tab={tab.id}
                                        aria-hidden={
                                          tab.id !== activeTabId || monoCovers
                                        }
                                        className={
                                          tab.id === activeTabId && !monoCovers
                                            ? "absolute inset-0 flex h-full min-h-0 flex-col"
                                            : "hidden"
                                        }
                                      >
                                        {!preparing ? (
                                          <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
                                            <PaneTree
                                              {...sessionPaneProps}
                                              visible={
                                                tab.id === activeTabId &&
                                                // EXTERNAL(Tauri): Tauri native child webviews
                                                // render in an OS layer above the DOM and
                                                // ignore CSS z-index, so HTML overlays must
                                                // explicitly hide them.
                                                !hubsViewOpen && !teammatesOpen &&
                                                !inboxViewOpen &&
                                                !monoCovers &&
                                                !settingsOpen &&
                                                !filesSearchOpen &&
                                                !sessionRemovalDialog &&
                                                !remoteProjectDialogOpen &&
                                                !browserOverlayVisible
                                              }
                                              layout={tab.layout}
                                              sessions={sessions}
                                              editorPanes={[
                                                ...tab.editorPanes,
                                                ...(tab.terminalPanes ?? []),
                                              ]}
                                              browserPanes={tab.browserPanes}
                                              onCloseBrowserPane={
                                                onCloseBrowserPane
                                              }
                                              canvasPanes={tab.canvasPanes}
                                              onCloseCanvasPane={
                                                onCloseCanvasPane
                                              }
                                              onBrowserTabChange={
                                                onBrowserTabChange
                                              }
                                              onAddBrowserTab={onAddBrowserTab}
                                              onCloseBrowserTab={
                                                onCloseBrowserTab
                                              }
                                              onActivateBrowserTab={
                                                onActivateBrowserTab
                                              }
                                              dirtyFileIds={dirtyFiles}
                                              fileErrorCounts={fileErrorCounts}
                                              focusedId={
                                                tab.id === activeTabId &&
                                                !monoViewId &&
                                                !hubsViewOpen && !teammatesOpen &&
                                                !inboxViewOpen &&
                                                !tab.diffFocused &&
                                                !projectTerminalFocused
                                                  ? tab.focusedId
                                                  : ""
                                              }
                                              addToChatSessionId={
                                                tab.id === activeTabId
                                                  ? active?.id
                                                  : undefined
                                              }
                                              composerFocused={
                                                composerFocused &&
                                                !projectTerminalFocused &&
                                                !monoViewId &&
                                                !hubsViewOpen &&
                                                !teammatesOpen
                                              }
                                              composerFocusToken={
                                                composerFocusToken
                                              }
                                              onSelectFile={onSelectFileSurface}
                                              onCloseFile={onCloseFile}
                                              onCloseOtherFiles={
                                                onCloseOtherFiles
                                              }
                                              onPinFile={onPinFile}
                                              onReorderFiles={onReorderFiles}
                                              onFileDirtyChange={
                                                onFileDirtyChange
                                              }
                                              onFileErrorCountChange={
                                                onFileErrorCountChange
                                              }
                                              transcriptPool={transcriptPool}
                                              onRatio={(
                                                splitId,
                                                index,
                                                ratio,
                                              ) =>
                                                onRatio(
                                                  tab.id,
                                                  splitId,
                                                  index,
                                                  ratio,
                                                )
                                              }
                                              editorNavigation={
                                                editorNavigation
                                              }
                                              onUpdatePlan={onUpdatePlan}
                                              onMovePane={onMovePane}
                                              onDetachPane={onDetachPane}
                                              onTerminalMetaChange={
                                                onTerminalMetaChange
                                              }
                                            />
                                          </div>
                                        ) : null}
                                        {terminalFleet ? (
                                          <FleetLaunchCover
                                            key={
                                              terminalFleet.config.launchGroupId
                                            }
                                            fleet={terminalFleet}
                                          />
                                        ) : null}
                                      </div>
                                    );
                                  })}
                                  {sessions
                                    .filter((session) =>
                                      isVibeSession(session.id),
                                    )
                                    .map((session) => {
                                      const visible = monoViewId === session.id;
                                      return (
                                        <div
                                          key={session.id}
                                          data-mono-view={session.id}
                                          aria-hidden={!visible}
                                          inert={!visible || undefined}
                                          className={
                                            visible
                                              ? "absolute inset-0 flex h-full min-h-0 flex-col"
                                              : "hidden"
                                          }
                                        >
                                          <SessionPane
                                            {...sessionPaneProps}
                                            session={session}
                                            visible={visible}
                                            focused={
                                              visible &&
                                              !projectTerminalFocused &&
                                              !monoShownSessionActive
                                            }
                                            inSplit={false}
                                            addToChatTarget={visible}
                                            composerFocused={
                                              visible &&
                                              composerFocused &&
                                              !projectTerminalFocused &&
                                              !monoShownSessionActive
                                            }
                                            composerFocusToken={
                                              composerFocusToken
                                            }
                                            onShowMonoActivity={
                                              onShowMonoActivity
                                            }
                                            onOpenArtifact={onOpenMonoArtifact}
                                            onOpenDiff={onOpenMonoDiff}
                                            onCommitChanges={
                                              onCommitMonoChanges
                                            }
                                            monoActivityTurnId={
                                              monoActivityShownTurnId
                                            }
                                            onOpenMonoSession={
                                              onOpenMonoSession
                                            }
                                            monoLaunchedSessions={
                                              visible
                                                ? monoLaunchedSessions
                                                : undefined
                                            }
                                            openMonoSessionId={
                                              shownMonoSessionId
                                            }
                                            monoComposerUsage
                                          />
                                        </div>
                                      );
                                    })}
                                </div>
                              </div>
                            </div>
                            {[...linkedWorkItemPanels.values()].map((panel) => (
                              <LinkedWorkItemPanel
                                repairSessions={repairSessions}
                                onRepairChecks={onRepairChecks}
                                onOpenSession={(sessionId) => {
                                  closeLinkedWorkItemPanel(panel.sessionId);
                                  onOpenInboxSession(sessionId);
                                }}
                                key={panel.sessionId}
                                target={panel.item}
                                cwd={panel.cwd}
                                recents={recents}
                                visible={
                                  !hubsViewOpen && !teammatesOpen &&
                                  !settingsOpen &&
                                  !inboxViewOpen &&
                                  !notesViewOpen &&
                                  !canvasViewOpen &&
                                  !tasksViewOpen &&
                                  !boardViewOpen &&
                                  !automationsViewOpen &&
                                  !agentsViewOpen &&
                                  !pluginsViewOpen &&
                                  !usageViewOpen &&
                                  !monoViewId &&
                                  activeLinkedWorkItemPanel?.sessionId ===
                                    panel.sessionId
                                }
                                onClose={() =>
                                  closeLinkedWorkItemPanel(panel.sessionId)
                                }
                              />
                            ))}
                          </main>
                        </div>
                        {monoCovers ? monoOverviewPanel : null}
                        {monoSettingsDialog}
                      </div>
                    </div>
                    {teammatesOpen ? (
                      <AppViewSurface active={teammatesOpen}>
                        <TeammatesPage
                          activeTeammateId={state9.activeTeammateId}
                          activeTaskId={state9.activeTeammateTaskId}
                          onTaskChange={(taskId) => state9.setActiveTeammateTaskId(taskId)}
                          sessions={sessions}
                          sessionPaneProps={{ ...sessionPaneProps, composerFocused }}
                          onOpenInWorkspace={(sessionId) => {
                            void state9.ensureOpenSession(sessionId).then((loaded) => {
                              if (!loaded) return;
                              state9.closeTeammatesView();
                              state9.setProjectRailMode("Chat");
                              onSelectHistorySession(sessionId);
                            });
                          }}
                          onStop={onStop}
                          onApproval={onApproval}
                          onQuestionReply={state9.onQuestionReply}
                          onModelChange={state9.onModelChange}
                          onModelSettingsChange={state9.onModelSettingsChange}
                          onSubmit={state9.onSubmit}
                          onDeleteQueuedMessage={state9.onDeleteQueuedMessage}
                          onEditQueuedMessage={state9.onEditQueuedMessage}
                          onResumeQueue={state9.onResumeQueue}
                          onOpenFile={onOpenFile}
                          onOpenArtifact={onOpenMonoArtifact}
                        />
                      </AppViewSurface>
                    ) : null}
                    {hubsViewOpen ? (
                      <AppViewSurface active={hubsViewOpen}>
                        <HubView
                          summaries={hubSummaries}
                          onOpenProject={onSelectProject}
                          onOpenSession={onSelectHistorySession}
                        />
                      </AppViewSurface>
                    ) : null}
                    {searchViewOpen ? (
                      <SearchView
                        cwd={gitCwd}
                        recents={recents}
                        history={history}
                        sessions={sessions.filter(
                          (session) => !session.inboxAsk,
                        )}
                        focusToken={searchViewFocusToken}
                        onClose={onLeaveSearch}
                        onNewSession={onNewGeneralSession}
                        onPickProject={pickProject}
                        onOpenFile={(path, navigation, options) => {
                          setHubsViewOpen(false);
                          setSettingsOpen(false);
                          setInboxViewOpen(false);
                          setNotesViewOpen(false);
                          setCanvasViewOpen(false);
                          setAutomationsViewOpen(false);
                          setAgentsViewOpen(false);
                          setTasksViewOpen(false);
                          setBoardViewOpen(false);
                          setPluginsViewOpen(false);
                          setUsageViewOpen(false);
                          onOpenFile(path, navigation, options);
                        }}
                        onOpenSession={(sessionId, blockId, query) => {
                          if (blockId)
                            requestTranscriptJump(sessionId, blockId, query);
                          void onSelectHistorySession(sessionId);
                        }}
                        onOpenProject={onSelectProject}
                      />
                    ) : null}
                    <div className="hidden" aria-hidden>
                      {sessions
                        .filter((session) => session.inboxAsk)
                        .map((session) => {
                          const visible =
                            inboxViewOpen &&
                            inboxAskPortal?.sessionId === session.id;
                          return (
                            <SessionSurface
                              key={session.id}
                              host={visible ? inboxAskPortal.host : undefined}
                            >
                              <SessionPane
                                {...sessionPaneProps}
                                session={session}
                                visible={visible}
                                focused={visible}
                                inSplit={false}
                                composerFocused={composerFocused}
                                composerFocusToken={composerFocusToken}
                              />
                            </SessionSurface>
                          );
                        })}
                    </div>
                    {inboxViewOpen ? (
                      <AppViewSurface active={inboxViewOpen}>
                        <InboxView
                          tabbed={false}
                          active={inboxViewOpen}
                          cwd={sidebarCwd}
                          recents={recents}
                          besideRail={projectRailOpen || compactProjectRail}
                          compactRail={compactRailActive}
                          onClose={onLeaveInbox}
                          onToggleSidebar={onToggleSidebar}
                          onStart={onStartInboxItem}
                          onAsk={onAskInboxItem}
                          onAskRestart={onRestartInboxAsk}
                          onAskMount={setInboxAskPortal}
                          sessions={inboxRelatedSessions}
                          repairSessions={repairSessions}
                          onRepairChecks={onRepairChecks}
                          onOpenSession={onOpenInboxSession}
                          onOpenIntegrations={onOpenInboxIntegrations}
                        />
                      </AppViewSurface>
                    ) : null}
                    {notesViewOpen ? (
                      <AppViewSurface active={notesViewOpen}>
                        <NotesView
                          tabbed={false}
                          active={notesViewOpen}
                          besideRail={projectRailOpen || compactProjectRail}
                          compactRail={compactRailActive}
                          cwd={projectCwd}
                          recents={recents}
                          onClose={onLeaveNotes}
                          onToggleSidebar={onToggleSidebar}
                        />
                      </AppViewSurface>
                    ) : null}
                    {canvasViewOpen ? (
                      <AppViewSurface active={canvasViewOpen}>
                        <CanvasView
                          tabbed={false}
                          active={canvasViewOpen}
                          besideRail={projectRailOpen || compactProjectRail}
                          compactRail={compactRailActive}
                          cwd={projectCwd}
                          onClose={onLeaveCanvas}
                          onToggleSidebar={onToggleSidebar}
                        />
                      </AppViewSurface>
                    ) : null}
                    {automationsViewOpen ? (
                      <AppViewSurface active={automationsViewOpen}>
                        <AutomationsView
                          tabbed={false}
                          besideRail={projectRailOpen || compactProjectRail}
                          compactRail={compactRailActive}
                          cwd={projectCwd}
                          recents={recents}
                          onClose={onLeaveAutomations}
                          onToggleSidebar={onToggleSidebar}
                          onLaunch={(automation, run) =>
                            launchAutomation(automation, run, true)
                          }
                          onOpenSession={onOpenAutomationSession}
                        />
                      </AppViewSurface>
                    ) : null}
                    {agentsViewOpen ? (
                      <AppViewSurface active={agentsViewOpen}>
                        <AgentsView
                          tabbed={false}
                          besideRail={projectRailOpen || compactProjectRail}
                          compactRail={compactRailActive}
                          cwd={projectCwd}
                          onClose={onLeaveAgents}
                          onToggleSidebar={onToggleSidebar}
                          onLaunchFleet={onLaunchFleet}
                        />
                      </AppViewSurface>
                    ) : null}
                    {tasksViewOpen ? (
                      <AppViewSurface active={tasksViewOpen}>
                        <TasksView
                          tabbed={false}
                          besideRail={projectRailOpen || compactProjectRail}
                          compactRail={compactRailActive}
                          cwd={projectCwd}
                          onBoard={state9.onOpenBoard}
                          onClose={onLeaveTasks}
                          onToggleSidebar={onToggleSidebar}
                          threadStates={taskThreadStates}
                          recentSessions={taskSessionOptions}
                          onOpenSession={onOpenTaskSession}
                          onDelegate={onDelegateTask}
                        />
                      </AppViewSurface>
                    ) : null}
                    {boardViewOpen ? (
                      <AppViewSurface active={boardViewOpen}>
                        <BoardView
                          tabbed={false}
                          besideRail={projectRailOpen || compactProjectRail}
                          compactRail={compactRailActive}
                          cwd={projectCwd}
                          key={projectCwd}
                          sessions={sessions}
                          threads={taskThreadStates}
                          onRun={onDelegateTask}
                          onStop={onStop}
                          onApproval={onApproval}
                          onReply={state9.onQuestionReply}
                          onRemoveTree={onRemoveWorktree}
                          onClose={onLeaveBoard}
                          onToggleSidebar={onToggleSidebar}
                          onOpenSession={onOpenBoardSession}
                          onOpenList={onOpenBoardTodo}
                        />
                      </AppViewSurface>
                    ) : null}
                    {pluginsViewOpen ? (
                      <AppViewSurface active={pluginsViewOpen}>
                        <PluginsView
                          besideRail={projectRailOpen || compactProjectRail}
                          compactRail={compactRailActive}
                          onClose={onLeavePlugins}
                          onToggleSidebar={onToggleSidebar}
                        />
                      </AppViewSurface>
                    ) : null}
                    {usageViewOpen ? (
                      <AppViewSurface active={usageViewOpen}>
                        <UsageView
                          tabbed={false}
                          besideRail={projectRailOpen || compactProjectRail}
                          compactRail={compactRailActive}
                          onClose={onLeaveUsage}
                          onToggleSidebar={onToggleSidebar}
                        />
                      </AppViewSurface>
                    ) : null}
                    {settingsOpen ? (
                      <SettingsView
                        saveStatus={
                          persistence.status === "saved" ? null : (
                            <PersistenceStatus
                              inline
                              status={persistence.status}
                              pending={persistence.pending}
                              onRetry={() => persistenceQueue.retry()}
                            />
                          )
                        }
                        section={settingsSection}
                        anchor={settingsAnchor}
                        notificationProjectPath={notificationProjectPath}
                        notificationSettingsRequest={
                          notificationSettingsRequest
                        }
                        recents={recents}
                        cwd={sidebarCwd}
                        sessions={sidebarHistory}
                        liveSessions={sessions}
                        onRemoveWorktree={onRemoveWorktree}
                        onCheckWorktreeRemoval={onCheckWorktreeRemoval}
                        onDeleteWorktreeSessions={onDeleteWorktreeSessions}
                        besideRail
                        onClose={onCloseSettings}
                        onSelectSection={onSelectSettingsSection}
                        onOpenSession={onOpenArchivedSession}
                        onArchiveSession={onArchiveHistorySession}
                        onDeleteSession={onDeleteHistorySession}
                        onRestoreProject={onRestoreProject}
                        onDeleteProject={(path) =>
                          onRemoveProject(path, { purgeData: true })
                        }
                        onOpenWhatsNew={onOpenWhatsNew}
                        onOpenFeedback={onOpenFeedback}
                        onReplayTour={() => {
                          resetTourSeen();
                          onCloseSettings();
                          setTourOpen(true);
                        }}
                        collapsedProjectRailMode={collapsedProjectRailMode}
                        onCollapsedProjectRailModeChange={
                          setCollapsedProjectRailMode
                        }
                      />
                    ) : null}
                  </div>
                  <div
                    data-panel-host={
                      sessionSidebarMaximized ? "maximized" : "docked"
                    }
                    ref={setSessionPanelHost}
                    className={
                      sessionSidebarMaximized
                        ? "flex h-full min-w-0 flex-1"
                        : "flex h-full shrink-0"
                    }
                  />
                </div>
              </div>
            </div>

            {filePickerOpen ? (
              <FilePicker
                key={filePickerResetToken}
                open
                cwd={filesCwd}
                openPaths={openFilePaths}
                commands={{
                  newSession: { label: "New Session", description: "Start a conversation in the current workspace.", run: onNewSession },
                  project: { label: "Open Project", description: "Choose a project folder on this computer.", run: () => void pickProject() },
                  terminal: { label: "Toggle Project Terminal", description: "Show or hide the project terminal.", run: onToggleProjectTerminal },
                  appearance: { label: "Appearance", description: "Change the theme, background and typography.", run: () => openSettings("appearance") },
                  providers: { label: "Model Providers", description: "Connect and manage your AI providers.", run: () => openSettings("providers") },
                  shortcuts: { label: "Keyboard Shortcuts", description: "View and customize keyboard shortcuts.", run: () => openSettings("keybindings") },
                }}
                initialQuery={filePickerInitialQuery}
                onOpenFile={onOpenFile}
                onRunAction={(id) => {
                  if (id === "reload") actions.current.onReload();
                }}
                onClose={() => setFilePickerOpen(false)}
              />
            ) : null}

            {sessionRemovalDialog && (
              <SessionRemovalDialog
                mode={sessionRemovalDialog.mode}
                title={sessionRemovalDialog.title}
                unusedWorktree={sessionRemovalDialog.unusedWorktree}
                onClose={(choice) => {
                  sessionRemovalDialog.resolve(choice);
                  setSessionRemovalDialog(undefined);
                }}
              />
            )}
            <TeammateDialogsHost recents={recents} />
            {coldResumePrompt && (
              <ColdResumeDialog
                idleMs={coldResumePrompt.idleMs}
                contextTokens={coldResumePrompt.contextTokens}
                onClose={onColdResumeChoice}
              />
            )}
            {importDialogOpen && (
              <ImportDialog
                onClose={() => setImportDialogOpen(false)}
                onImported={(sessionId) =>
                  void onSelectHistorySession(sessionId)
                }
              />
            )}
            {libraryOpen ? (
              <Modal
                title="Library"
                size="lg"
                fitViewport
                className="h-[min(640px,calc(100dvh-80px))]"
                onClose={() => setLibraryOpen(false)}
              >
                <LibraryPanel cwd={sidebarCwd} />
              </Modal>
            ) : null}
            <HarnessUpdateNotice
              topOffset={
                12 + (reminderNoticesHeight ? reminderNoticesHeight + 8 : 0)
              }
              onHeightChange={setHarnessUpdateHeight}
            />
            <ResourcePressureNotice
              sessions={sessionsRef}
              onStopAgent={(id) => onStop(id, true)}
              onStopSession={onStop}
              onPressureChange={transcriptPool.setResourcePressure}
              chipHost={null}
            />
            <ApprovalToasts
              notices={hiddenApprovalToasts}
              topOffset={
                12 +
                (reminderNoticesHeight ? reminderNoticesHeight + 8 : 0) +
                (harnessUpdateHeight ? harnessUpdateHeight + 8 : 0)
              }
              onFocusSession={onOpenApprovalSession}
              onApproval={onApproval}
            />
            {!settingsOpen && (
              <PersistenceStatus
                status={persistence.status}
                pending={persistence.pending}
                onRetry={() => persistenceQueue.retry()}
              />
            )}
            <ReminderNotices
              reminders={sessionReminders.due}
              error={sessionReminders.error}
              onOpen={sessionReminders.open}
              onSnooze={sessionReminders.schedule}
              onDismiss={sessionReminders.cancel}
              onRetry={sessionReminders.refresh}
              onOpenSettings={() => openSettings("general", "notifications")}
              onHeightChange={setReminderNoticesHeight}
            />
            {whatsNewVersion ? (
              <WhatsNewDialog
                version={whatsNewVersion}
                onClose={() => setWhatsNewVersion(null)}
              />
            ) : null}
            <PhoneRequests />
            <WhatsNewAnnouncement version={announcementVersion} />
            {onboardingOpen ? (
              <OnboardingDialog
                suspended={settingsOpen}
                onProviders={() => openSettings("providers")}
                projectCount={recents.length}
                onAddProject={() => void pickProject()}
                onStartTour={startTourFromOnboarding}
                onClose={finishOnboarding}
              />
            ) : null}
            {tourOpen ? (
              <FeatureTour onClose={() => setTourOpen(false)} />
            ) : null}
            {feedbackContext ? (
              <FeedbackDialog
                open
                context={feedbackContext}
                onClose={() => setFeedbackContext(null)}
              />
            ) : null}
            <ThemeHost />
            <AppUpdateDialog />
            {quitDialogRequest ? (
              <QuitChatsDialog request={quitDialogRequest} />
            ) : null}
            {appSnap.picker ? (
              <AppSnapWindowPicker
                windows={appSnap.picker}
                busy={appSnap.busy}
                onChoose={(id) => void appSnap.chooseWindow(id)}
                onClose={appSnap.dismissPicker}
              />
            ) : null}
            {appSnap.permission ? (
              <AppSnapPermissionDialog
                onOpenSettings={() => {
                  void appsnapOpenPermissionSettings("screen-recording").catch(
                    (error) =>
                      void message(String(error), {
                        title: "VibeGrid",
                        kind: "error",
                      }),
                  );
                }}
                onRetry={() => void appSnap.retry()}
                onClose={appSnap.dismissPermission}
              />
            ) : null}
            {remoteProjectDialogOpen ? (
              <AddRemoteProjectDialog
                onCancel={() => setRemoteProjectDialogOpen(false)}
                onOpen={(key) => {
                  setRemoteProjectDialogOpen(false);
                  onSelectProject(key);
                }}
              />
            ) : null}
            {providerSignInRequest ? (
              <ProviderSignInDialog
                key={providerSignInRequest.key}
                harness={providerSignInRequest.harness}
                onClose={() => setProviderSignInRequest(null)}
              />
            ) : null}
          </div>
          <TranscriptPoolOutlet pool={transcriptPool} />
        </OrchestrationWorkers.Provider>
      </OrchestrationActions.Provider>
    </SessionStateContext.Provider>
  );
}
