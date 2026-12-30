import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useStableValue } from "../../shared/hooks/useStableValue";
import { Sidebar } from "../shell/Sidebar";
import { TitleBar } from "../shell/TitleBar";
import { WindowControls } from "../shell/WindowControls";
import { VibeOverview } from "../../features/vibes/ui/VibeOverview";
import { VibeSettingsDialog } from "../../features/vibes/ui/VibeSettingsDialog";
import { VibeActivityView } from "../../features/vibes/ui/VibeActivityView";
import { launchedSessionState, vibeSpawnedSessions, type LaunchedSessionState, type LaunchedSessionView } from "../../features/vibes/model/vibeSpawnedSessions";
import { resolveVibeActivity } from "../../features/vibes/model/vibeActivity";
import { IS_MAC } from "../../platform/tauri/platform";
import { unlistenQuietly } from "../../platform/tauri/events";
import { applyUiScale, loadUiScale, saveUiScale, UI_SCALE_DEFAULT, zoomInUiScale, zoomOutUiScale } from "../../features/settings/model/uiScale";
import { resolveZoomKeybinding } from "../../features/settings/model/zoomKeybinding";
import { isCanvasEditorFocused, resolveAppShortcut } from "../../features/settings/model/appShortcuts";
import { runUpdateFlow } from "../model/updater";
import { homeDir } from "../../platform/tauri/fs";
import { applyBrowserShortcut } from "../../features/workspace/model/browserShortcut";
import { subscribeBrowserShortcut } from "../../platform/tauri/browser";
import { createDockMotion } from "../../features/projects/model/dockMotion";
import { applyDockGridStyle, findProjectTerminal } from "../../features/projects/model/projectTerminal";
import { SIGNATURE_ID } from "../../features/themes/signature/definition";
import { pickTextHarness } from "../../integrations/harness";
import { sessionEditPaths } from "../../features/sessions/model/checkpointEdits";
import { useSessionChangeTotals } from "../../features/sessions/ui/SessionReview";
import { newDefaultSession, sessionDisplayTitle, sessionWorkCwd } from "../../features/sessions/model/session";
import { getSession } from "../../features/sessions/data/sessionStore";
import { NOTIFICATION_CLICK_EVENT } from "../../features/notifications/model/notifications";
import { routeTeammateNotificationClick } from "../../features/teammates/model/teammateNotifications";
import {
  openNewTeammateDialog,
  openTeammateUi,
} from "../../features/teammates/model/teammateUiBus";
import { getTeammatesState } from "../../features/teammates/model/teammatesStore";
import { shouldHandleListNavigation, tabCommand, tabCommandForKeybinding, tabCommandKeybinding } from "../../features/workspace/model/tabKeys";
import { createVibe, findVibe, listVibes, vibeForSession, vibeLook, vibeState, type VibeState } from "../../features/vibes/model/vibe";
import { useFloatingMono } from "../hooks/useFloatingVibe";
import { ensureVibeSession } from "../../features/vibes/model/vibeWorkspace";
import { artifactCards } from "../../features/artifacts/artifacts";
import { SessionPane } from "../../features/sessions/ui/SessionPane";
import { remoteSessionState } from "../../features/connections/model/remoteSessionState";
import { remotePath, remoteProjectFor, rememberRemoteProject } from "../../features/connections/model/remoteProjects";
import { asEnvironmentId, type HostSession } from "../../features/connections/model/protocol";
import {
  TEAMMATE_REMOTE_SESSION_EVENT,
  type TeammateRemoteSessionDetail,
} from "../../features/teammates/model/teammateUiBus";
import { keybindingPressed, loadCanvasEnabled, matchCustomKeybinding, saveAutosave } from "../../features/settings/model/settings";
import { handleEditorFindKey, openFindInActiveEditor } from "../../features/files/editor/editorFind";
import { selectedChangePath, selectedChangeKind, selectedCommitSha } from "../workspaceHelpers";
import type { WorkspacePropsInput } from "../model/workspaceTypes";
import { NO_TITLE_TABS } from "../workspaceSurfaces";
import type { useWorkspaceCoreOutput } from "./useWorkspaceCore";
import type { useWorkspaceTabsOutput } from "./useWorkspaceTabs";
import type { useWorkspaceFilesOutput } from "./useWorkspaceFiles";
import type { useWorkspaceSessionsOutput } from "./useWorkspaceSessions";
import type { useWorkspaceTurnsOutput } from "./useWorkspaceTurns";
import type { useWorkspaceAutomationOutput } from "./useWorkspaceAutomation";
import type { useWorkspaceLifecycleOutput } from "./useWorkspaceLifecycle";
import type { useWorkspaceActionsOutput } from "./useWorkspaceActions";

export function useWorkspaceChrome(input: WorkspacePropsInput & useWorkspaceCoreOutput & useWorkspaceTabsOutput & useWorkspaceFilesOutput & useWorkspaceSessionsOutput & useWorkspaceTurnsOutput & useWorkspaceAutomationOutput & useWorkspaceLifecycleOutput & useWorkspaceActionsOutput) {
  const { actions, hubsViewOpenRef, searchViewOpenRef, inboxViewOpenRef, notesViewOpenRef, canvasViewOpenRef, tasksViewOpenRef, boardViewOpenRef, automationsViewOpenRef, agentsViewOpenRef, pluginsViewOpenRef, usageViewOpenRef, settingsOpenRef, filePickerOpenRef, whatsNewVersionRef, run, sessionsRef, projectTerminalsRef, projectCwdRef, monoViewIdRef, onProjectTerminalSize, monoCovers, currentProjectDock, dockVisible, projectCwd, setSessions, openSettings, sessions, monosSnap, monosEnabled, ensureOpenSession, onSubmit, onStop, onApproval, onQuestionReply, onQuestionInteraction, onOpenMono, onOpenMonoArtifact, onOpenFile, onUsageLimitResume, workspaceNavigation, active, composerDraftResetTokens, recents, environmentOpen, onRunProjectAction, onFocusPane, onClosePane, onCwdChange, pickProject, onNewGeneralSession, onBranchChange, onComposerWorktreeChange, onWorkspaceModeChange, onWorktreeBaseChange, onModelChange, onModelSettingsChange, onRuntimeModeChange, onSaveDraft, onRemoveDraft, onCompactContext, onExportHistorySession, onPlaceSessionInFolder, onDeleteQueuedMessage, onEditQueuedMessage, onQueuedMessageEditingChange, onSteerQueuedMessage, onResumeQueue, onMoveQueuedMessage, onResumeTurn, onUsageLimitResumeAtReset, onUsageLimitDismiss, onUsageLimitAccountChange, onInboxCardDismiss, onLinkedWorkItemUpdateCardDismiss, onNoteCardDismiss, onHandoffCardDismiss, onOpenLinkedWorkItem, onArchiveHistorySession, onDeleteHistorySession, onOpenDiff, onOpenPlan, onBuildPlan, onSecondOpinion, onHandoff, onForkFromTurn, onBtwSubmit, onBtwRetry, onBtwDelete, onBtwStop, onBtwModelChange, onNewTerminalInSession, getTerminalInitialInput, onTerminalInputSent, onFleetTerminalExit, monoViewId, monoActivity, monoViewSession, monoOverviewOpen, monoOverviewTab, shownMonoSessionId, monoShownSessionFocused, onOpenMonoDiff, projectTerminalFocused, composerFocused, composerFocusToken, history, monoChangesRequest, setMonoOverviewTab, showMonoLaunchedSession, setMonoShownSession, setMonoShownSessionFocused, onOpenMonoLaunchedSession, setMonoOverviewDocument, monoOverviewDocument, setMonoOverviewOpen, monoSettingsFor, onResetMono, setMonoSettingsFor, monoReplies, promptableSessions, onDeleteMono, onCreateMono, setUpdateNotice, hubsViewOpen, settingsOpen, inboxViewOpen, notesViewOpen, canvasViewOpen, tasksViewOpen, boardViewOpen, automationsViewOpen, agentsViewOpen, pluginsViewOpen, usageViewOpen, collapsedProjectRailMode, projectRailOpen, projectRailMode, setProjectRailMode, teammatesOpen, activeTeammateId, openTeammatesView, closeTeammatesView, titleTabs, activeTabId, sidebarCwd, settingsSection, sessionSidebarOpen, sessionSidebarMaximized, onToggleEnvironment, tabVisitNav, onRailBack, onRailForward, onToggleSidebar, onToggleSessionSidebar, onSelectTitleTab, onNewTerminal, onOpenSettings, onOpenInbox, notesEnabled, canvasEnabled, onOpenNotes, onOpenCanvas, onCloseTitleTab, onCloseTabs, onCloseEveryTab, onArchiveTitleTab, onDeleteTitleTab, onKillFleet, onReorderTabs, onPlaceTabOnPane, onPinFile, onSelectProject, activeAppView, onSplit, gitCwd, worktreeTabStats, onSelectWorkspace, explorerRootLabel, sidebarTab, setSidebarTab, filesSearchOpen, setFilesSearchOpen, onFindInProject, searchFocusToken, sidebarHistory, loadedProjects, historyErrors, loadProjectHistory, busySessionIds, approvalSessionIds, needsYou, onOpenNeedsYouItem, activeSessionId, activeSessionRecord, terminalAgentSessions, activeTerminalAgentSessionId, selectTerminalAgentSession, onEndTerminalAgentSession, historyFailed, historyPending, onSelectHistorySession, onSelectRemoteSession, onRemoteSessionDeleted, onPrefetchHistorySession, onSessionNavigationOrder, onPlaceSessionOnPane, onRenameHistorySession, onArchiveHistorySessions, onPinHistorySession, onPinHistorySessions, onSetHistorySessionLinkedWorkItem, sessionReminders, onDeleteHistorySessions, onOpenTerminal, onFileMoved, onFileDeleted, searchViewOpen, onOpenWorkingTreeDiff, onOpenAllChanges, onOpenCommit, activeTab, liveAgents, onSelectLiveAgent, onRemoveProject, onProjectRelocated, generalSessionRows, recentSessionRows, generalHistoryError, setGeneralHistoryAttempt, openProjectSessions, onOpenHubs, onOpenSearch, onOpenTasks, onOpenBoard, onOpenAutomations, onOpenAgents, onOpenPlugins, onOpenUsage, onGoToFile, sessionPanelHost, onToggleSessionSidebarMaximized, onToggleProjectRail, unseenFinishedIds, inboxUnseen, linkedSessionUpdateIds, onOpenNotificationSettings, onSelectSettingsSection, onCloseSettings, updateNotice, onOpenWhatsNew } = input;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        document.activeElement?.getAttribute(
          "data-shortcut-recorder-active",
        ) === "true"
      )
        return;
      if (e.isComposing) return;
      if (isCanvasEditorFocused(e.target, document.activeElement)) return;
      const customCommand = matchCustomKeybinding(e);
      if (
        !customCommand && IS_MAC &&
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        !e.altKey &&
        (e.key === "s" || e.key === "S")
      ) {
        e.preventDefault();
        e.stopPropagation();
        actions.current.onCaptureScreenshot();
        return;
      }
      const pressed = (command: string, defaultMatch: boolean) =>
        keybindingPressed(command, e, defaultMatch);
      const zoom = resolveZoomKeybinding(e);
      if (zoom && document.querySelector("[data-image-zoom]")) return;
      if (zoom) {
        e.preventDefault();
        e.stopPropagation();
        if (zoom === "zoom-in") {
          const next = saveUiScale(zoomInUiScale(loadUiScale()));
          void applyUiScale(next);
        } else if (zoom === "zoom-out") {
          const next = saveUiScale(zoomOutUiScale(loadUiScale()));
          void applyUiScale(next);
        } else {
          saveUiScale(UI_SCALE_DEFAULT);
          void applyUiScale(UI_SCALE_DEFAULT);
        }
        return;
      }
      const cmd = customCommand
        ? tabCommandForKeybinding(customCommand, e)
        : tabCommand(e);
      if (cmd && pressed(tabCommandKeybinding(cmd), !customCommand)) {
        if (cmd === "archive-session") {
          if (e.repeat) return;
          actions.current.onArchiveFocusedSession(e);
          return;
        }
        const target = e.target instanceof Element ? e.target : null;
        const browserPaneId = target?.closest<HTMLElement>(
          "[data-browser-pane]",
        )?.dataset.browserPane;
        if (
          browserPaneId &&
          (cmd === "new" ||
            cmd === "close" ||
            (typeof cmd === "object" && "activate" in cmd))
        ) {
          e.preventDefault();
          e.stopPropagation();
          const a = actions.current;
          if (cmd === "new") a.onBrowserNewTab(browserPaneId);
          else if (cmd === "close") a.onBrowserCloseActiveTab(browserPaneId);
          else a.onBrowserActivateTabIndex(browserPaneId, cmd.activate);
          return;
        }
        const listNavigation =
          cmd === "prev-session" ||
          cmd === "next-session" ||
          cmd === "prev-session-in-tab" ||
          cmd === "next-session-in-tab" ||
          cmd === "prev-project" ||
          cmd === "next-project";
        if (listNavigation) {
          const blockedTarget = Boolean(
            target?.closest(
              'input, textarea, select, [contenteditable="true"], .cm-editor, .vibegrid-terminal, [role="dialog"], [data-model-picker], [data-file-picker], [data-branch-picker], [data-skill-picker], [data-mention-picker], [data-app-search]',
            ),
          );
          const emptyComposerTarget = Boolean(
            target?.matches('textarea[data-composer-empty="true"]'),
          );
          const surfaceOpen =
            hubsViewOpenRef.current ||
            searchViewOpenRef.current ||
            inboxViewOpenRef.current ||
            notesViewOpenRef.current ||
            canvasViewOpenRef.current ||
            tasksViewOpenRef.current ||
            boardViewOpenRef.current ||
            automationsViewOpenRef.current ||
            agentsViewOpenRef.current ||
            pluginsViewOpenRef.current ||
            usageViewOpenRef.current ||
            settingsOpenRef.current ||
            filePickerOpenRef.current ||
            Boolean(whatsNewVersionRef.current);
          if (
            !shouldHandleListNavigation({
              blockedTarget,
              emptyComposerTarget,
              surfaceOpen,
            })
          ) {
            return;
          }
        }
        if (
          target?.closest(".vibegrid-terminal") &&
          e.ctrlKey &&
          !e.metaKey &&
          (cmd === "back" ||
            cmd === "forward" ||
            /Mac|iPhone|iPad/.test(navigator.platform))
        ) {
          return;
        }
        if (
          (cmd === "split-right" || cmd === "split-down") &&
          target?.closest(".cm-editor")
        ) {
          return;
        }
        const inPicker =
          target &&
          target.closest(
            "[data-model-picker], [data-file-picker], [data-branch-picker], [data-skill-picker], [data-mention-picker], [data-app-search]",
          );
        if (inPicker && typeof cmd === "object" && "activate" in cmd) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const a = actions.current;
        if (cmd === "new-session") run("new-session", a.onNewSession);
        else if (cmd === "new") run("new", a.onNewFocused);
        else if (cmd === "close-others")
          run("close-others", a.onCloseOtherTabs);
        else if (cmd === "close-all") run("close-all", a.onCloseAllTabs);
        else if (cmd === "close") run("close", a.onCloseFocused);
        else if (cmd === "next") run("next", a.onNext);
        else if (cmd === "prev") run("prev", a.onPrev);
        else if (cmd === "cycle-next") run("next", a.onNext);
        else if (cmd === "cycle-prev") run("prev", a.onPrev);
        else if (cmd === "back") run("back", a.onVisitBack);
        else if (cmd === "forward") run("forward", a.onVisitForward);
        else if (cmd === "split-right")
          run("split-right", () => a.onSplit("right"));
        else if (cmd === "split-down")
          run("split-down", () => a.onSplit("down"));
        else if (cmd === "new-terminal") run("new-terminal", a.onNewTerminal);
        else if (cmd === "new-terminal-tab")
          run("new-terminal-tab", a.onNewTerminalTab);
        else if (cmd === "toggle-terminal")
          run("toggle-terminal", a.onToggleProjectTerminal);
        else if (cmd === "prev-session")
          run("prev-session", () => a.onNavigateSessionList(-1));
        else if (cmd === "next-session")
          run("next-session", () => a.onNavigateSessionList(1));
        else if (cmd === "prev-session-in-tab")
          run("prev-session-in-tab", () => a.onNavigateSessionList(-1, true));
        else if (cmd === "next-session-in-tab")
          run("next-session-in-tab", () => a.onNavigateSessionList(1, true));
        else if (cmd === "prev-project")
          run("prev-project", () => a.onNavigateProjectList(-1));
        else if (cmd === "next-project")
          run("next-project", () => a.onNavigateProjectList(1));
        else if (typeof cmd === "object" && "focus" in cmd)
          run(`focus-${cmd.focus}`, () => a.onFocusDir(cmd.focus));
        else if (typeof cmd === "object" && "activate" in cmd)
          run(`activate-${cmd.activate}`, () => a.onActivate(cmd.activate));
        return;
      }
      if (
        !hubsViewOpenRef.current &&
        !searchViewOpenRef.current &&
        !inboxViewOpenRef.current &&
        !notesViewOpenRef.current &&
        !canvasViewOpenRef.current &&
        !automationsViewOpenRef.current &&
        !agentsViewOpenRef.current &&
        !pluginsViewOpenRef.current &&
        !usageViewOpenRef.current &&
        !(
          e.target instanceof Element &&
          e.target.closest("[data-session-drop], [data-agent-tab]")
        ) &&
        handleEditorFindKey(e)
      ) {
        e.stopPropagation();
        return;
      }
      const shortcut = resolveAppShortcut(e);
      if (shortcut) {
        if (
          shortcut === "App: Search" &&
          e.target instanceof Element &&
          e.target.closest(".vibegrid-terminal") &&
          e.ctrlKey &&
          !e.metaKey
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const a = actions.current;
        if (shortcut === "App: New Window")
          run("new_window", () => void invoke("open_new_window"));
        else if (shortcut === "App: Open Project")
          run("open_project", () => void a.pickProject());
        else if (shortcut === "App: Toggle Sidebar")
          run("toggle_sidebar", a.onToggleSidebar);
        else if (shortcut === "App: Toggle Session Sidebar")
          run("toggle_session_sidebar", a.onToggleSessionSidebar);
        else if (shortcut === "App: Toggle Mono")
          run("toggle_mono", a.onToggleMono);
        else if (shortcut === "App: Go to File")
          run("go_to_file", a.onGoToFile);
        else if (shortcut === "App: Command Palette")
          run("open_command_palette", a.onOpenCommandPalette);
        else if (shortcut === "View: Reload") run("reload", a.onReload);
        else if (shortcut === "App: Search") {
          run("open_search", () => a.onSearchCommand(e.target instanceof Element ? e.target : null));
        }
        else if (shortcut === "App: Settings")
          run("open_settings", () => a.openSettings());
        else if (shortcut === "App: Find in Files")
          run("find_in_project", a.onFindInProject);
        else if (shortcut === "App: Inbox") run("open_inbox", a.onOpenInbox);
        else if (shortcut === "App: Notes") run("open_notes", a.onOpenNotes);
        else if (shortcut === "App: Canvas")
          run("toggle_canvas", () => {
            if (canvasViewOpenRef.current) a.onLeaveCanvas();
            else if (loadCanvasEnabled()) a.onOpenCanvas();
          });
        return;
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [run]);

  // EXTERNAL(macOS AppKit): When a native webview page holds keyboard focus on macOS, AppKit
  // intercepts tab key chords before the DOM keydown listener can see them, so the host must
  // forward them via subscribeBrowserShortcut.
  useEffect(() => {
    return subscribeBrowserShortcut((event) => {
      applyBrowserShortcut(event, {
        onNewTab: (pane) => actions.current.onBrowserNewTab(pane),
        onCloseTab: (pane) => actions.current.onBrowserCloseActiveTab(pane),
        onActivateTab: (pane, index) =>
          actions.current.onBrowserActivateTabIndex(pane, index),
      });
    });
  }, []);

  useEffect(() => {
    if (typeof onSelectRemoteSession !== "function") return;
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<TeammateRemoteSessionDetail>).detail;
      if (
        !detail ||
        typeof detail.environmentId !== "string" ||
        !detail.environmentId ||
        typeof detail.remoteSessionId !== "string" ||
        !detail.remoteSessionId ||
        !detail.project ||
        typeof detail.project.cwd !== "string" ||
        !detail.project.cwd ||
        !detail.project.id
      )
        return;
      rememberRemoteProject(asEnvironmentId(detail.environmentId), detail.project);
      setProjectRailMode("Chat");
      closeTeammatesView();
      onSelectRemoteSession(
        remotePath(detail.environmentId, detail.project.cwd),
        detail.remoteSessionId,
      );
    };
    window.addEventListener(TEAMMATE_REMOTE_SESSION_EVENT, handler);
    return () => window.removeEventListener(TEAMMATE_REMOTE_SESSION_EVENT, handler);
  }, [onSelectRemoteSession, closeTeammatesView, setProjectRailMode]);

  useEffect(() => {
    const unlisten: Array<Promise<() => void>> = [
      listen("new_session", () =>
        run("new-session", actions.current.onNewSession),
      ),
      listen("new_tab", () => run("new", actions.current.onNewFocused)),
      listen("close_other_tabs", () =>
        run("close-others", actions.current.onCloseOtherTabs),
      ),
      listen("close_all_tabs", () =>
        run("close-all", actions.current.onCloseAllTabs),
      ),
      listen("close_tab", () => run("close", actions.current.onCloseFocused)),
      listen<boolean>("toggle_autosave", ({ payload }) => {
        const saved = saveAutosave(payload);
        if (saved !== payload && IS_MAC) {
          void invoke("autosave_set_enabled", { enabled: saved });
        }
      }),
      listen("next_tab", () => run("next", actions.current.onNext)),
      listen("prev_tab", () => run("prev", actions.current.onPrev)),
      listen("back_tab", () => run("back", actions.current.onVisitBack)),
      listen("forward_tab", () =>
        run("forward", actions.current.onVisitForward),
      ),
      listen("split_right", () =>
        run("split-right", () => actions.current.onSplit("right")),
      ),
      listen("split_down", () =>
        run("split-down", () => actions.current.onSplit("down")),
      ),
      listen("new_terminal", () =>
        run("new-terminal", actions.current.onNewTerminal),
      ),
      listen("new_terminal_tab", () =>
        run("new-terminal-tab", actions.current.onNewTerminalTab),
      ),
      listen("toggle_terminal", () =>
        run("toggle-terminal", actions.current.onToggleProjectTerminal),
      ),
      listen("focus_left", () =>
        run("focus-left", () => actions.current.onFocusDir("left")),
      ),
      listen("focus_right", () =>
        run("focus-right", () => actions.current.onFocusDir("right")),
      ),
      listen("focus_up", () =>
        run("focus-up", () => actions.current.onFocusDir("up")),
      ),
      listen("focus_down", () =>
        run("focus-down", () => actions.current.onFocusDir("down")),
      ),
      listen("toggle_sidebar", () =>
        run("toggle_sidebar", actions.current.onToggleSidebar),
      ),
      listen("toggle_session_sidebar", () =>
        run("toggle_session_sidebar", actions.current.onToggleSessionSidebar),
      ),
      listen("open_project", () => {
        void actions.current.pickProject();
      }),
      listen("go_to_file", () => run("go_to_file", actions.current.onGoToFile)),
      listen("open_command_palette", () =>
        run("open_command_palette", actions.current.onOpenCommandPalette),
      ),
      listen("reload", () => run("reload", actions.current.onReload)),
      listen("open_search", () => run("open_search", actions.current.onSearchCommand)),
      listen("open_library", () => actions.current.onOpenLibrary()),
      listen("import_conversations", () => actions.current.onImportConversations()),
      listen("open_inbox", () => actions.current.onOpenInbox()),
      listen("open_notes", () => actions.current.onOpenNotes()),
      listen("open_settings", () => actions.current.openSettings()),
      listen("check_for_updates", () => {
        void runUpdateFlow(true);
      }),
      listen("sidebar_opacity", () => {
        actions.current.openSettings("appearance");
      }),
      listen("find_in_project", () => actions.current.onFindInProject()),
      listen("find", () => {
        openFindInActiveEditor();
      }),
      listen("open_model_picker", () => {
        window.dispatchEvent(new Event("open_model_picker"));
      }),
      listen<string>(NOTIFICATION_CLICK_EVENT, ({ payload: sessionId }) => {
        const focusWindow = () => {
          const win = getCurrentWindow();
          // EXTERNAL(Windows): On Windows, focusing a minimized window does not restore it, so
          // unminimize() must be called explicitly alongside focus.
          void win
            .unminimize()
            .then(() => win.setFocus())
            .catch(() => {});
        };
        if (
          routeTeammateNotificationClick(sessionId, (teammateId, taskId) => {
            focusWindow();
            openTeammateUi(teammateId, taskId ?? null);
          })
        ) {
          return;
        }
        if (!sessionsRef.current.some((s) => s.id === sessionId)) return;
        focusWindow();
        actions.current.onOpenApprovalSession(sessionId);
      }),
      listen("zoom_in", () => {
        const next = zoomInUiScale(loadUiScale());
        saveUiScale(next);
        void applyUiScale(next);
      }),
      listen("zoom_out", () => {
        const next = zoomOutUiScale(loadUiScale());
        saveUiScale(next);
        void applyUiScale(next);
      }),
      listen("zoom_reset", () => {
        saveUiScale(UI_SCALE_DEFAULT);
        void applyUiScale(UI_SCALE_DEFAULT);
      }),
    ];
    return () => {
      void Promise.all(unlisten).then((fns) => fns.forEach(unlistenQuietly));
    };
  }, [run]);

  const dockGridRef = useRef<HTMLDivElement>(null);
  const dockDragSize = useRef<number | null>(null);
  const [dockMotion] = useState(createDockMotion);
  const paintDockSize = useCallback((size: number) => {
    const dock = findProjectTerminal(
      projectTerminalsRef.current,
      projectCwdRef.current,
    );
    const el = dockGridRef.current;
    if (!dock || !el || monoViewIdRef.current) return;
    dockDragSize.current = size;
    applyDockGridStyle(el, dock.side, size);
  }, []);
  const commitDockSize = useCallback(
    (size: number) => {
      dockDragSize.current = null;
      onProjectTerminalSize(size);
    },
    [onProjectTerminalSize],
  );
  useLayoutEffect(() => {
    if (monoCovers) dockDragSize.current = null;
    if (dockDragSize.current != null) return;
    const el = dockGridRef.current;
    if (!el) return;
    const dock = currentProjectDock;
    const open = dockVisible && !monoCovers && !!dock;
    dockMotion.sync(
      el,
      { key: `${projectCwd}|${monoCovers}`, dock: open ? dock : null },
      document.documentElement.dataset.design === SIGNATURE_ID,
    );
  }, [currentProjectDock, dockMotion, dockVisible, monoCovers, projectCwd]);
  useEffect(() => () => dockMotion.stop(), [dockMotion]);

  const lastRemoteSnapshot = useRef(new Map<string, HostSession>());
  const onRemoteSnapshot = useCallback(
    (shellId: string, snapshot?: HostSession) => {
      if (!snapshot) {
        lastRemoteSnapshot.current.delete(shellId);
        setSessions((current) =>
          current.map((entry) =>
            entry.id === shellId
              ? {
                  ...entry,
                  title: "New remote session",
                  blocks: [],
                  busy: false,
                }
              : entry,
          ),
        );
        return;
      }
      if (lastRemoteSnapshot.current.get(shellId) === snapshot) return;
      lastRemoteSnapshot.current.set(shellId, snapshot);
      setSessions((current) => {
        const shell = current.find((entry) => entry.id === shellId);
        if (!shell) return current;
        const project = remoteProjectFor(shell.cwd);
        if (!project) return current;
        return current.map((entry) =>
          entry.id === shellId
            ? remoteSessionState(entry, snapshot, project)
            : entry,
        );
      });
    },
    [],
  );

  const onManageWorktrees = useCallback(
    () => openSettings("worktrees"),
    [openSettings],
  );

  useFloatingMono(sessions, monosSnap, monosEnabled, {
    open: (monoId) =>
      ensureVibeSession(monoId, {
        home: homeDir,
        load: ensureOpenSession,
        create: newDefaultSession,
        add: (created) => {
          sessionsRef.current = [...sessionsRef.current, created];
          setSessions(sessionsRef.current);
        },
      }),
    openCrew: async (profile) => {
      const existing = sessionsRef.current.find((s) => s.id === profile.sessionId);
      if (existing) return existing;
      const loaded = await ensureOpenSession(profile.sessionId);
      if (loaded && !sessionsRef.current.some((s) => s.id === loaded.id)) {
        sessionsRef.current = [...sessionsRef.current, loaded];
        setSessions(sessionsRef.current);
      }
      return loaded ?? undefined;
    },
    revealCrew: async (profile) => {
      openTeammatesView(profile.id, null);
    },
    newTeammate: () => {
      openNewTeammateDialog();
    },
    submit: onSubmit,
    stop: onStop,
    approval: onApproval,
    question: onQuestionReply,
    questionInteraction: onQuestionInteraction,
    reveal: onOpenMono,
    openArtifact: async (monoId, id) => {
      const crew = getTeammatesState().profiles.find((p) => p.id === monoId);
      if (crew) {
        openTeammatesView(crew.id, null);
        onOpenMonoArtifact(crew.sessionId, id);
        return;
      }
      await onOpenMono(monoId);
      const sessionId = findVibe(monoId)?.sessionId;
      if (sessionId) onOpenMonoArtifact(sessionId, id);
    },
    openFile: onOpenFile,
    resume: onUsageLimitResume,
    create: () => createVibe().id,
  });

  const sessionPaneProps = {
    workspaceSwitchingSessionId: workspaceNavigation.pending
      ? active?.id
      : undefined,
    composerDraftResetTokens,
    recents,
    hideProjectPicker: true,
    environmentOpen,
    onRunProjectAction,
    onFocus: onFocusPane,
    onClose: onClosePane,
    onCwdChange,
    onOpenLandingProject: pickProject,
    onGeneralChat: onNewGeneralSession,
    onBranchChange,
    onWorktreeChange: onComposerWorktreeChange,
    onRemoteSnapshot,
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
    onExportSession: onExportHistorySession,
    onOpenStatuslineSettings: () => openSettings("appearance", "custom-statusline"),
    onPlaceSessionInFolder,
    onDeleteQueuedMessage,
    onEditQueuedMessage,
    onQueuedMessageEditingChange,
    onSteerQueuedMessage,
    onResumeQueue,
    onMoveQueuedMessage,
    onResume: onResumeTurn,
    onUsageLimitResume,
    onUsageLimitResumeAtReset,
    onUsageLimitDismiss,
    onUsageLimitAccountChange,
    onInboxCardDismiss,
    onLinkedWorkItemUpdateCardDismiss,
    onNoteCardDismiss,
    onHandoffCardDismiss,
    onOpenLinkedWorkItem,
    onArchiveSession: onArchiveHistorySession,
    onDeleteSession: onDeleteHistorySession,
    onApproval,
    onQuestionReply,
    onQuestionInteraction,
    onOpenFile,
    onOpenDiff,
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
    onNewTerminal: onNewTerminalInSession,
    terminalInitialInput: getTerminalInitialInput,
    onTerminalStart: onTerminalInputSent,
    onTerminalExit: onFleetTerminalExit,
  };

  const monoViewMono = monoViewId ? vibeForSession(monoViewId) : undefined;
  const selectedMonoActivity = resolveVibeActivity(
    monoActivity,
    monoViewSession,
  );
  const monoActivityShownTurnId =
    monoOverviewOpen && monoOverviewTab === "activity"
      ? selectedMonoActivity?.turnId
      : undefined;
  const monoViewBlocks = monoViewSession?.blocks;
  const monoViewBusy = !!monoViewSession?.busy;
  const monoViewCwd = monoViewSession ? sessionWorkCwd(monoViewSession) : "";
  const monoEditedPaths = useMemo(
    () =>
      monoViewBlocks && !monoViewBusy
        ? sessionEditPaths(monoViewBlocks)
        : undefined,
    [monoViewBlocks, monoViewBusy],
  );
  const monoChangeTotals = useSessionChangeTotals(
    monoViewSession?.id ?? "",
    monoViewCwd,
    {
      enabled: !monoViewSession?.worktreeRemoved,
      busy: monoViewBusy,
      editedPaths: monoEditedPaths,
    },
  );
  const monoLaunches = useMemo(
    () => (monoViewBlocks ? vibeSpawnedSessions(monoViewBlocks) : []),
    [monoViewBlocks],
  );
  const monoDocuments = useMemo(
    () => (monoViewBlocks ? artifactCards(monoViewBlocks) : []),
    [monoViewBlocks],
  );
  const monoActivityView =
    monoViewSession && selectedMonoActivity ? (
      <VibeActivityView
        key={selectedMonoActivity.turnId}
        blocks={selectedMonoActivity.blocks}
        live={selectedMonoActivity.live}
        cwd={sessionWorkCwd(monoViewSession)}
        onApproval={
          monoViewSession.worktreeRemoved
            ? undefined
            : (requestId, decision) =>
                onApproval(monoViewSession.id, requestId, decision)
        }
        onOpenFile={onOpenFile}
        onOpenDiff={onOpenDiff}
      />
    ) : null;
  const [storedLaunchTitles, setStoredLaunchTitles] = useState<
    ReadonlyMap<string, string>
  >(() => new Map());
  const unopenedLaunchesKey = JSON.stringify(
    monoLaunches.flatMap((launch) =>
      storedLaunchTitles.has(launch.sessionId) ||
      sessions.some((entry) => entry.id === launch.sessionId)
        ? []
        : [launch.sessionId],
    ),
  );
  useEffect(() => {
    const ids: string[] = JSON.parse(unopenedLaunchesKey);
    if (ids.length === 0) return;
    let current = true;
    void Promise.all(ids.map((id) => getSession(id).catch(() => null))).then(
      (stored) => {
        if (!current) return;
        setStoredLaunchTitles((previous) => {
          const next = new Map(previous);
          stored.forEach((session, index) =>
            next.set(ids[index], session?.title ?? ""),
          );
          return next;
        });
      },
    );
    return () => {
      current = false;
    };
  }, [unopenedLaunchesKey]);
  const monoLaunchesKey = JSON.stringify(
    monoLaunches.map((launch) => {
      const live = sessions.find((entry) => entry.id === launch.sessionId);
      return live
        ? [launch.sessionId, launchedSessionState(live), live.title]
        : [
            launch.sessionId,
            "done",
            storedLaunchTitles.get(launch.sessionId) || launch.title,
          ];
    }),
  );
  const monoLaunchedSessions = useMemo(
    () =>
      new Map<string, LaunchedSessionView>(
        (
          JSON.parse(monoLaunchesKey) as [
            string,
            LaunchedSessionState,
            string,
          ][]
        ).map(([id, state, title]) => [id, { state, title }]),
      ),
    [monoLaunchesKey],
  );
  const monoShownSessionPane = shownMonoSessionId
    ? sessions.find((session) => session.id === shownMonoSessionId)
    : undefined;
  const monoShownSessionActive =
    !!monoShownSessionPane && monoShownSessionFocused;
  const monoShownSessionView = monoShownSessionPane
    ? {
        sessionId: monoShownSessionPane.id,
        title: sessionDisplayTitle(
          monoShownSessionPane.title,
          monoShownSessionPane.harness,
        ),
        pane: (
          <SessionPane
            {...sessionPaneProps}
            session={monoShownSessionPane}
            onOpenDiff={onOpenMonoDiff}
            onSecondOpinion={undefined}
            onHandoff={undefined}
            onForkFromTurn={undefined}
            visible={monoCovers}
            focused={monoShownSessionActive && !projectTerminalFocused}
            inSplit={false}
            addToChatTarget={false}
            composerFocused={
              monoShownSessionActive &&
              composerFocused &&
              !projectTerminalFocused
            }
            composerFocusToken={composerFocusToken}
          />
        ),
      }
    : undefined;
  const monoOverviewPanel =
    monoViewMono && monoViewSession ? (
      <VibeOverview
        key={monoViewMono.id}
        open={monoOverviewOpen}
        monoId={monoViewMono.id}
        cwd={monoViewSession.cwd}
        agent={vibeLook(monoViewMono)}
        state={vibeState(monoViewSession)}
        launches={monoLaunches}
        sessions={sessions}
        history={history}
        documents={monoDocuments}
        activity={monoActivityView}
        changes={{
          sessionId: monoViewSession.id,
          cwd: monoViewCwd,
          totals: monoChangeTotals,
          request: monoChangesRequest,
          textHarness: monoViewSession.harness,
          projects: monoViewMono.projects,
        }}
        tab={monoOverviewTab}
        onTabChange={setMonoOverviewTab}
        onOpenSession={(sessionId) =>
          showMonoLaunchedSession(monoViewSession.id, sessionId)
        }
        shownSession={monoShownSessionView}
        onBackFromSession={() => {
          setMonoShownSession(null);
          setMonoShownSessionFocused(false);
        }}
        onOpenSessionInWorkspace={onOpenMonoLaunchedSession}
        onOpenDocument={(id) => {
          setMonoShownSession(null);
          setMonoOverviewDocument(id);
        }}
        shownDocumentId={monoOverviewDocument ?? undefined}
        onBackFromDocument={() => setMonoOverviewDocument(null)}
        onOpenFile={onOpenFile}
        onClose={() => setMonoOverviewOpen(false)}
        windowControls={monoCovers && !IS_MAC ? <WindowControls /> : undefined}
      />
    ) : null;
  const monoSettingsDialog =
    monoCovers &&
    monoViewMono &&
    monoViewSession &&
    monoSettingsFor === monoViewMono.id ? (
      <VibeSettingsDialog
        key={monoViewMono.id}
        monoId={monoViewMono.id}
        agent={vibeLook(monoViewMono)}
        status={vibeState(monoViewSession).status}
        cwd={monoViewSession.cwd}
        harness={monoViewSession.harness}
        model={monoViewSession.model}
        modelSettings={monoViewSession.modelSettings}
        runtimeMode={monoViewSession.runtimeMode}
        busy={!!monoViewSession.busy}
        onModelChange={(harness, model) =>
          onModelChange(monoViewSession.id, harness, model)
        }
        onModelSettingsChange={(settings) =>
          onModelSettingsChange(monoViewSession.id, settings)
        }
        onRuntimeModeChange={(mode) =>
          onRuntimeModeChange(monoViewSession.id, mode)
        }
        onReset={() => onResetMono(monoViewSession.id)}
        onClose={() => setMonoSettingsFor(null)}
      />
    ) : null;
  const monoRailState = useMemo(() => {
    const states = new Map<string, VibeState>();
    const unseen = new Map<string, number>();
    for (const mono of listVibes()) {
      const session = mono.sessionId
        ? sessions.find((entry) => entry.id === mono.sessionId)
        : undefined;
      if (session) states.set(mono.id, vibeState(session));
      const count = mono.sessionId
        ? monoReplies.counts.get(mono.sessionId)
        : undefined;
      if (count) unseen.set(mono.id, count);
    }
    return { states, unseen };
  }, [monosSnap, sessions, monoReplies.counts]);
  const monoRail = useStableValue(monoRailState);
  const busyProjectPaths = useStableValue(
    promptableSessions.flatMap((session) =>
      session.busy && session.cwd ? [session.cwd] : [],
    ),
  );
  const onOpenRailMono = useCallback(
    (monoId: string) => void onOpenMono(monoId),
    [onOpenMono],
  );
  const onDeleteRailMono = useCallback(
    (monoId: string) => void onDeleteMono(monoId),
    [onDeleteMono],
  );
  const sidebarMonos = useMemo(
    () =>
      monosEnabled
        ? {
            activeId: monoViewMono?.id,
            states: monoRail.states,
            unseenCounts: monoRail.unseen,
            onOpen: onOpenRailMono,
            onCreate: onCreateMono,
            onDelete: onDeleteRailMono,
          }
        : undefined,
    [
      monosEnabled,
      monoViewMono?.id,
      monoRail,
      onOpenRailMono,
      onCreateMono,
      onDeleteRailMono,
    ],
  );
  const onDismissUpdate = useCallback(() => setUpdateNotice(null), []);

  const chromeSurfaceOpen =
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
    usageViewOpen;
  const compactProjectRail = collapsedProjectRailMode === "compact";
  const compactRailActive = compactProjectRail && !projectRailOpen;
  const compactTitleNavigation =
    IS_MAC && compactRailActive && !chromeSurfaceOpen;
  const compactTitleBar = compactTitleNavigation && !monoCovers;
  const titleBarSpansWindow = compactTitleBar;
  const titleBarInBody = !compactTitleBar;
  const onToggleMonoOverview = () => setMonoOverviewOpen(!monoOverviewOpen);
  const onOpenMonoViewSettings = monoViewMono
    ? () => setMonoSettingsFor(monoViewMono.id)
    : undefined;
  const workspaceTitleBar = (
    <TitleBar
      tabs={monoCovers ? NO_TITLE_TABS : titleTabs}
      mono={
        monoCovers && monoViewMono && monoViewSession
          ? { look: vibeLook(monoViewMono), state: vibeState(monoViewSession) }
          : undefined
      }
      onToggleMonoOverview={monoCovers ? onToggleMonoOverview : undefined}
      monoOverviewOpen={monoOverviewOpen}
      onOpenMonoSettings={monoCovers ? onOpenMonoViewSettings : undefined}
      hideWindowControls={monoCovers && monoOverviewOpen && !!monoOverviewPanel}
      activeId={monoViewSession ? "" : activeTabId}
      cwd={sidebarCwd}
      settingsSection={settingsOpen ? settingsSection : undefined}
      projectRailOpen={projectRailOpen}
      sessionSidebarOpen={sessionSidebarOpen}
      environmentOpen={environmentOpen}
      onToggleEnvironment={
        sessionSidebarMaximized ? undefined : onToggleEnvironment
      }
      canGoBack={!!monoViewId || tabVisitNav.canBack}
      canGoForward={tabVisitNav.canForward}
      onGoBack={onRailBack}
      onGoForward={onRailForward}
      onToggleSidebar={onToggleSidebar}
      onToggleSessionSidebar={onToggleSessionSidebar}
      onSelect={onSelectTitleTab}
      onNewTerminal={onNewTerminal}
      onOpenSettings={onOpenSettings}
      onOpenInbox={onOpenInbox}
      onOpenNotes={notesEnabled ? onOpenNotes : undefined}
      onClose={onCloseTitleTab}
      onCloseMany={onCloseTabs}
      onCloseAll={onCloseEveryTab}
      onArchiveTab={onArchiveTitleTab}
      onDeleteTab={onDeleteTitleTab}
      onKillFleet={onKillFleet}
      onReorder={onReorderTabs}
      onPlaceOnPane={onPlaceTabOnPane}
      onPinFile={onPinFile}
      recents={recents}
      onSelectProject={onSelectProject}
      onSplit={!monoCovers && !activeAppView ? onSplit : undefined}
    />
  );

  const sessionSidebar = (
    <Sidebar
      cwd={sidebarCwd}
      gitCwd={gitCwd}
      worktreeTabStats={worktreeTabStats}
      onSelectWorkspace={onSelectWorkspace}
      workspaceSwitchPending={
        workspaceNavigation.pending?.project === sidebarCwd
      }
      workspaceSwitchError={
        workspaceNavigation.error?.project === sidebarCwd
          ? workspaceNavigation.error.message
          : undefined
      }
      explorerRootLabel={explorerRootLabel}
      open={sessionSidebarOpen}
      tab={sidebarTab}
      onTabChange={setSidebarTab}
      filesSearchOpen={filesSearchOpen}
      onFilesSearchOpenChange={setFilesSearchOpen}
      onOpenFilesSearch={onFindInProject}
      searchFocusToken={searchFocusToken}
      sessions={sidebarHistory}
      history={history}
      loadedProjects={loadedProjects}
      historyErrors={historyErrors}
      onEnsureProjectHistory={loadProjectHistory}
      busySessionIds={busySessionIds}
      approvalSessionIds={approvalSessionIds}
      needsYou={needsYou}
      onOpenNeedsYou={onOpenNeedsYouItem}
      activeSessionId={activeSessionId}
      activeSession={activeSessionRecord}
      terminalAgentSessions={terminalAgentSessions}
      activeTerminalAgentSessionId={activeTerminalAgentSessionId}
      onSelectTerminalAgentSession={selectTerminalAgentSession}
      onEndTerminalAgentSession={onEndTerminalAgentSession}
      status={historyFailed ? "error" : "idle"}
      pending={historyPending}
      onSelectSession={onSelectHistorySession}
      onOpenAnySession={onSelectHistorySession}
      onSelectRemoteSession={onSelectRemoteSession}
      onRemoteSessionDeleted={onRemoteSessionDeleted}
      onPrefetchSession={onPrefetchHistorySession}
      onSessionNavigationOrder={onSessionNavigationOrder}
      onPlaceSessionOnPane={onPlaceSessionOnPane}
      onRenameSession={onRenameHistorySession}
      onArchiveSession={onArchiveHistorySession}
      onArchiveSessions={onArchiveHistorySessions}
      onPinSession={onPinHistorySession}
      onPinSessions={onPinHistorySessions}
      onSetSessionLinkedWorkItem={onSetHistorySessionLinkedWorkItem}
      reminders={sessionReminders.reminders}
      onSetReminders={sessionReminders.schedule}
      onCancelReminders={sessionReminders.cancel}
      onDeleteSession={onDeleteHistorySession}
      onDeleteSessions={onDeleteHistorySessions}
      onExportSession={onExportHistorySession}
      onOpenFile={onOpenFile}
      onOpenTerminal={onOpenTerminal}
      onFileMoved={onFileMoved}
      onFileDeleted={onFileDeleted}
      canGoBack={
        !!monoViewId ||
        tabVisitNav.canBack ||
        hubsViewOpen ||
        searchViewOpen ||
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
      canGoForward={tabVisitNav.canForward}
      onGoBack={onRailBack}
      onGoForward={onRailForward}
      onOpenDiff={onOpenWorkingTreeDiff}
      onOpenAllChanges={onOpenAllChanges}
      onOpenCommit={onOpenCommit}
      selectedDiffPath={
        activeTab ? selectedChangePath(activeTab, gitCwd) : undefined
      }
      selectedDiffKind={activeTab ? selectedChangeKind(activeTab) : undefined}
      selectedCommitSha={activeTab ? selectedCommitSha(activeTab) : undefined}
      textHarness={pickTextHarness(active?.harness)}
      recents={recents}
      busyProjectPaths={busyProjectPaths}
      liveAgents={liveAgents}
      onSelectAgent={onSelectLiveAgent}
      onSelectProject={onSelectProject}
      onOpenProject={pickProject}
      onRemoveProject={onRemoveProject}
      onProjectRelocated={onProjectRelocated}
      monos={sidebarMonos}
      crew={{
        mode: projectRailMode,
        onModeChange: (next) => {
          if (next === "Crew") openTeammatesView();
          else {
            setProjectRailMode("Chat");
            closeTeammatesView();
          }
        },
        activeTeammateId,
        sessions,
        onStopSession: onStop,
        onOpenSettingsSection: (section) => openSettings(section),
      }}
      monoViewActive={monoCovers}
      onNew={actions.current.onNewSession}
      onNewGeneralSession={onNewGeneralSession}
      generalSessions={generalSessionRows}
      recentSessions={recentSessionRows}
      generalHistoryError={generalHistoryError}
      onRetryGeneralHistory={() => setGeneralHistoryAttempt((attempt) => attempt + 1)}
      openSessions={openProjectSessions}
      onNewTerminal={onNewTerminal}
      onOpenHubs={onOpenHubs}
      hubsActive={hubsViewOpen}
      onSearch={onOpenSearch}
      onOpenInbox={onOpenInbox}
      onOpenInboxItem={onOpenLinkedWorkItem}
      onOpenNotes={notesEnabled ? onOpenNotes : undefined}
      onOpenCanvas={canvasEnabled ? onOpenCanvas : undefined}
      onOpenTasks={onOpenTasks}
      onOpenBoard={onOpenBoard}
      onOpenAutomations={onOpenAutomations}
      onOpenAgents={onOpenAgents}
      agentsActive={agentsViewOpen}
      onOpenPlugins={onOpenPlugins}
      pluginsActive={pluginsViewOpen}
      onOpenUsage={onOpenUsage}
      usageActive={usageViewOpen}
      onGoToFile={onGoToFile}
      searchActive={searchViewOpen}
      inboxActive={inboxViewOpen}
      notesActive={notesViewOpen}
      canvasActive={canvasViewOpen}
      tasksActive={tasksViewOpen}
      boardActive={boardViewOpen}
      automationsActive={automationsViewOpen}
      notesEnabled={notesEnabled}
      projectRailOpen={projectRailOpen}
      compactProjectRail={compactProjectRail}
      titleBarAbove={compactTitleBar}
      panelHost={sessionPanelHost}
      maximized={sessionSidebarMaximized}
      onToggleMaximized={onToggleSessionSidebarMaximized}
      onToggleProjectRail={onToggleProjectRail}
      onToggleSessionSidebar={onToggleSessionSidebar}
      unseenFinishedIds={unseenFinishedIds}
      inboxUnseen={inboxUnseen}
      linkedSessionUpdateIds={linkedSessionUpdateIds}
      settingsOpen={settingsOpen}
      settingsSection={settingsSection}
      onOpenSettings={onOpenSettings}
      onOpenNotificationSettings={onOpenNotificationSettings}
      onSelectSettingsSection={onSelectSettingsSection}
      onCloseSettings={onCloseSettings}
      updateNotice={updateNotice}
      onOpenWhatsNew={onOpenWhatsNew}
      onDismissUpdate={onDismissUpdate}
    />
  );
  return { dockGridRef, paintDockSize, commitDockSize, sessionPaneProps, monoActivityShownTurnId, monoLaunchedSessions, monoShownSessionActive, monoOverviewPanel, monoSettingsDialog, compactProjectRail, compactRailActive, titleBarSpansWindow, titleBarInBody, workspaceTitleBar, sessionSidebar };
}

export type useWorkspaceChromeOutput = ReturnType<typeof useWorkspaceChrome>;
