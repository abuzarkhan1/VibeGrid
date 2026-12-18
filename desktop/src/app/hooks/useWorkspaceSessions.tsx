import { trackFeature, trackFeatureAction } from "../../features/telemetry/telemetry";
import { subscribeCanvasPaneRequest } from "../../features/canvas/model/canvasEvents";
import { resumeVibeUsageLimit } from "../../features/vibes/model/vibeUsageLimit";
import { enqueueVibeMessage } from "../../features/vibes/model/vibeMessaging";
import { rebaseCiRepairs } from "../../features/inbox/model/ciRepairTracking";
import { orchestrator, type ControlOutcome } from "../../features/orchestration/model/orchestration";
import { flushSync } from "react-dom";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect } from "react";
import type { WorktreeFocus } from "../../features/source-control/model/worktreeFocus";
import { listWorktrees, sessionInWorktree, type Worktree } from "../../features/source-control/model/worktrees";
import { loadProjectSidebarTab } from "../../features/settings/model/projectSidebarTab";
import { notifyGitChanged, pickFolders } from "../../platform/tauri/fs";
import { invalidateProjectFiles, rememberOpenedFile, resolveFileOpenRequest } from "../../features/files/model/fileIndex";
import { findSurfacePane, isFilesystemTab, leafIds, neighborLeafId, newEditorWorkspaceTab, newFileTab, newPlanTab, newTab, openEditorTab, pinEditorFile, openWorkspaceFile, setSplitRatio, surfacePanes, addBrowserTab, activateBrowserTab, closeBrowserPane, closeBrowserTab, closeCanvasPane, openCanvasPane, updateBrowserTab, withSurfacePanes, type BrowserPane, type BrowserTabPatch, type FocusDir } from "../../features/workspace/model/layout";
import { removeTabFromGroup, tabGroupProject } from "../../features/workspace/model/tabGroups";
import { cancelHarnessTurn, forgetHarnessSession } from "../../integrations/harness";
import { isPreparingHandoff, planComposerSwitch, sessionChildHarnesses } from "../../features/sessions/model/handoff";
import { flushSessionCheckpoint, keepSessionChanges, notifyReviewChanged } from "../../features/sessions/model/checkpoint";
import { notifyDirsChanged } from "../../features/files/model/fileTree";
import type { OpenFileFn } from "../../features/search/model/search";
import { preferredModelSettings, resolveModel, saveLastModelSettings, loadModelForProvider, saveModelForProvider, saveRecentModelChoice } from "../../features/sessions/model/models";
import { planTitle } from "../../features/sessions/model/plan";
import { isEqualOrInside, pathKey, projectName, rebasePath } from "../../shared/lib/paths";
import { rebaseProjectData, removeProjectData } from "../../features/projects/model/projectData";
import { forgetProjectLocation } from "../../features/projects/model/projectLocation";
import { archiveProject, forgetProject, loadRecents, isRemoteProjectPath, looksLikeProject, normalizeProjectPath, rememberProject, replaceProjectPath, sameProjectPath } from "../../features/projects/model/recents";
import { filterTabsForProject } from "../../features/workspace/model/workspaceTabGroups";
import { HARNESS_LABEL, canReplaceSessionTitle, newDefaultSession, newSession, retargetSessionToProject, removeSessionDraft, sessionDraftBlock, sessionWorkCwd, titleFromPrompt, type Attachment, type HarnessId, type LinkedWorkItem, type QueuedMessage, type RuntimeMode, type WorkspaceMode } from "../../features/sessions/model/session";
import { resumeUsageLimitedSession } from "../../features/sessions/model/usageLimit";
import { discardDraftSessionRecord, rebaseProjectSessions, setSessionLinkedWorkItem, setSessionPinned, shouldPersistSession, upsertSession } from "../../features/sessions/data/sessionStore";
import { rememberLoadedSession } from "../../features/sessions/data/sessionCache";
import { removeRemoteProject } from "../../features/projects/model/remoteProjectRemoval";
import { archiveFocusedSession } from "../../features/sessions/model/archiveShortcut";
import { goalBudgetExhausted, goalTurnDecision, noteGoalContinuation, sessionGoalContinuation } from "../../features/sessions/model/sessionGoal";
import { loadSessionGoal, setSessionGoalPaused } from "../../features/sessions/model/sessionGoalStore";
import { findVibe, isVibeSession, vibeForSession, vibeLook, removeVibe } from "../../features/vibes/model/vibe";
import { isHabitRun } from "../../features/vibes/model/vibeHabits";
import { loadSessionFolders, placeSessionInFolder, saveSessionFolders, type SessionFolderTarget } from "../../features/sessions/model/sessionFolders";
import { rememberRemotePendingWorktree, rememberRemoteSession, remotePendingWorktree, remoteSessionFor } from "../../features/connections/model/connections";
import { remoteSessionActions } from "../../features/connections/model/remoteSessionActions";
import { remoteProjectFor } from "../../features/connections/model/remoteProjects";
import { loadCanvasEnabled, loadFileTabMode } from "../../features/settings/model/settings";
import { mergeProjectHistorySummary, summaryFromSession } from "../../features/sessions/data/sessionHistory";
import { isBlankSession } from "../../features/projects/model/projectReturn";
import { planProjectOpenRun, type ProjectOpenStep } from "../../features/projects/model/projectOpenRun";
import { withHarnessChoice, currentWorkspace, dropOpenFiles } from "../workspaceHelpers";
import type { WorkspacePropsInput } from "../model/workspaceTypes";
import type { useWorkspaceCoreOutput } from "./useWorkspaceCore";
import type { useWorkspaceTabsOutput } from "./useWorkspaceTabs";
import type { useWorkspaceFilesOutput } from "./useWorkspaceFiles";

export function useWorkspaceSessions(input: WorkspacePropsInput & useWorkspaceCoreOutput & useWorkspaceTabsOutput & useWorkspaceFilesOutput) {
  const { activeTabIdRef, tabsRef, sessionsRef, projectTerminalFocusedRef, monoViewIdRef, hubsViewOpenRef, searchViewOpenRef, inboxViewOpenRef, notesViewOpenRef, canvasViewOpenRef, tasksViewOpenRef, boardViewOpenRef, automationsViewOpenRef, agentsViewOpenRef, pluginsViewOpenRef, usageViewOpenRef, settingsOpenRef, filePickerOpenRef, whatsNewVersionRef, onArchiveHistorySession, setHistory, history, invalidateLoadedSession, loadedSessionCache, setSessions, setStoredLinkedSessions, setLinkedWorkItemPanels, refreshHistory, sidebarCwd, onRemoveHistorySession, closeMonoView, lastMonoIdRef, activeTab, onFocusPane, setTabs, setProjectCwd, setRecents, appendTab, setActiveTabId, setComposerFocused, projectOfTab, persistSession, removingSessionIds, switchingWorktrees, removingWorktreePaths, pendingPersist, workspacePins, navigationHandlers, activateTab, setActiveTabIdState, createWorkspaceTab, sidebarCwdRef, workspaceNavigation, readProjectReturnMemory, setHubsViewOpen, setSearchViewOpen, setInboxViewOpen, setNotesViewOpen, setCanvasViewOpen, setAutomationsViewOpen, setAgentsViewOpen, setTasksViewOpen, setBoardViewOpen, setPluginsViewOpen, setUsageViewOpen, insertBeside, projectCwdRef, setSidebarTabSelection, sessionLoads, turnGen, lastPersisted, activeTabId, setDirtyFiles, setProjectTerminals, setLoadedProjects, projectTerminalsRef, gitCwdRef, openSurfaceTabFromFleet, setProjectTerminalFocused, editorNavigationToken, setEditorNavigation, insertBesideActive, setFileErrorCounts, lastPersistedUserBlock } = input;


  const onArchiveFocusedSession = useCallback(
    (event: KeyboardEvent) => {
      archiveFocusedSession(
        event,
        {
          activeTabId: activeTabIdRef.current,
          tabs: tabsRef.current,
          sessions: sessionsRef.current,
          projectTerminalFocused: projectTerminalFocusedRef.current,
          surfaceOpen: Boolean(
            monoViewIdRef.current ||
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
            whatsNewVersionRef.current,
          ),
        },
        (sessionId) => {
          void onArchiveHistorySession(sessionId, true);
        },
      );
    },
    [onArchiveHistorySession],
  );

  const onPinHistorySession = useCallback(
    async (sessionId: string, pinned: boolean) => {
      const open = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      if (open && shouldPersistSession(open)) {
        await upsertSession(open).catch(() => undefined);
      }
      await setSessionPinned(sessionId, pinned).catch(() => undefined);
      setHistory((current) => {
        const existing = current.find((entry) => entry.id === sessionId);
        if (existing) {
          return mergeProjectHistorySummary(current, { ...existing, pinned });
        }
        if (!open) return current;
        return mergeProjectHistorySummary(current, {
          ...summaryFromSession(open),
          pinned,
        });
      });
    },
    [],
  );

  const onSetHistorySessionLinkedWorkItem = useCallback(
    (sessionId: string, linkedWorkItem: LinkedWorkItem | undefined) => {
      const previousLinkedWorkItem =
        sessionsRef.current.find((session) => session.id === sessionId)
          ?.linkedWorkItem ??
        history.find((session) => session.id === sessionId)?.linkedWorkItem;
      invalidateLoadedSession(sessionId);
      loadedSessionCache.current.delete(sessionId);

      const nextSessions = sessionsRef.current.map((session) =>
        session.id === sessionId ? { ...session, linkedWorkItem } : session,
      );
      sessionsRef.current = nextSessions;
      setSessions(nextSessions);
      setHistory((current) =>
        current.map((session) =>
          session.id === sessionId ? { ...session, linkedWorkItem } : session,
        ),
      );
      setStoredLinkedSessions((current) =>
        linkedWorkItem
          ? current.map((session) =>
              session.id === sessionId
                ? { ...session, linkedWorkItem }
                : session,
            )
          : current.filter((session) => session.id !== sessionId),
      );
      setLinkedWorkItemPanels((current) => {
        if (!current.has(sessionId)) return current;
        const next = new Map(current);
        next.delete(sessionId);
        return next;
      });

      void setSessionLinkedWorkItem(sessionId, linkedWorkItem).catch(
        (error) => {
          const rolledBackSessions = sessionsRef.current.map((session) =>
            session.id === sessionId &&
            session.linkedWorkItem === linkedWorkItem
              ? { ...session, linkedWorkItem: previousLinkedWorkItem }
              : session,
          );
          sessionsRef.current = rolledBackSessions;
          setSessions(rolledBackSessions);
          setHistory((current) =>
            current.map((session) =>
              session.id === sessionId &&
              session.linkedWorkItem === linkedWorkItem
                ? { ...session, linkedWorkItem: previousLinkedWorkItem }
                : session,
            ),
          );
          setStoredLinkedSessions((current) =>
            previousLinkedWorkItem
              ? current.map((session) =>
                  session.id === sessionId
                    ? {
                        ...session,
                        linkedWorkItem: previousLinkedWorkItem,
                      }
                    : session,
                )
              : current.filter((session) => session.id !== sessionId),
          );
          void refreshHistory(sidebarCwd);
          void message(
            `Could not update this conversation's GitHub link.\n\n${String(error)}`,
            { title: "VibeGrid", kind: "error" },
          );
        },
      );
    },
    [history, invalidateLoadedSession, refreshHistory, sidebarCwd],
  );

  const onArchiveHistorySessions = useCallback(
    async (sessionIds: readonly string[], archived: boolean) => {
      for (const sessionId of sessionIds) {
        if (!(await onArchiveHistorySession(sessionId, archived))) break;
      }
    },
    [onArchiveHistorySession],
  );

  const onPinHistorySessions = useCallback(
    async (sessionIds: readonly string[], pinned: boolean) => {
      await Promise.all(
        sessionIds.map((sessionId) => onPinHistorySession(sessionId, pinned)),
      );
    },
    [onPinHistorySession],
  );

  const onDeleteWorktreeSessions = useCallback(
    async (sessionIds: readonly string[]): Promise<boolean> => {
      for (const sessionId of sessionIds) {
        if (!(await onRemoveHistorySession(sessionId, "delete", true))) {
          return false;
        }
      }
      return true;
    },
    [onRemoveHistorySession],
  );

  const onDeleteHistorySession = useCallback(
    (sessionId: string) => onRemoveHistorySession(sessionId, "delete"),
    [onRemoveHistorySession],
  );

  /** Deletes the Vibe's conversation, then the Mono. Its files stay on disk. */
  const onDeleteMono = useCallback(
    async (monoId: string) => {
      const mono = findVibe(monoId);
      if (!mono) return;
      const { name } = vibeLook(mono);
      const confirmed = await ask(
        `Delete ${name}? Its conversation will be deleted and its habits stop. This can’t be undone.`,
        { title: "VibeGrid", kind: "warning" },
      );
      if (!confirmed) return;
      if (mono.sessionId) {
        if (monoViewIdRef.current === mono.sessionId) closeMonoView();
        if (
          sessionsRef.current.some(
            (session) => session.id === mono.sessionId,
          ) ||
          history.some((entry) => entry.id === mono.sessionId)
        ) {
          const removed = await onRemoveHistorySession(
            mono.sessionId,
            "delete",
            true,
          );
          if (!removed) return;
        }
      }
      removeVibe(monoId);
      if (lastMonoIdRef.current === monoId) lastMonoIdRef.current = undefined;
    },
    [closeMonoView, history, onRemoveHistorySession],
  );

  const onDeleteHistorySessions = useCallback(
    async (sessionIds: readonly string[]) => {
      if (sessionIds.length === 0) return;
      if (
        !window.confirm(
          `Delete ${sessionIds.length} selected conversations? This can’t be undone.`,
        )
      )
        return;
      for (const sessionId of sessionIds) {
        if (!(await onRemoveHistorySession(sessionId, "delete", true))) break;
      }
    },
    [onRemoveHistorySession],
  );

  const sessionIdsInTitleTab = useCallback((tabId: string): string[] => {
    const tab = tabsRef.current.find((entry) => entry.id === tabId);
    if (!tab) return [];
    const openSessionIds = new Set(
      sessionsRef.current.map((session) => session.id),
    );
    return leafIds(tab.layout).filter((id) => openSessionIds.has(id));
  }, []);

  const onArchiveTitleTab = useCallback(
    (tabId: string) => {
      const sessionIds = sessionIdsInTitleTab(tabId);
      void onArchiveHistorySessions(sessionIds, true);
    },
    [onArchiveHistorySessions, sessionIdsInTitleTab],
  );

  const onDeleteTitleTab = useCallback(
    (tabId: string) => {
      const sessionIds = sessionIdsInTitleTab(tabId);
      if (sessionIds.length === 1) {
        void onDeleteHistorySession(sessionIds[0]);
      } else if (sessionIds.length > 1) {
        void onDeleteHistorySessions(sessionIds);
      }
    },
    [onDeleteHistorySession, onDeleteHistorySessions, sessionIdsInTitleTab],
  );

  const onFocusDir = useCallback(
    (dir: FocusDir) => {
      if (!activeTab) return;
      const next = neighborLeafId(activeTab.layout, activeTab.focusedId, dir);
      if (next) onFocusPane(next);
    },
    [activeTab, onFocusPane],
  );

  const onRatio = useCallback(
    (tabId: string, splitId: string, index: number, ratio: number) => {
      setTabs((prev) =>
        prev.map((t) =>
          t.id === tabId
            ? { ...t, layout: setSplitRatio(t.layout, splitId, index, ratio) }
            : t,
        ),
      );
    },
    [],
  );

  const onCwdChange = useCallback(
    (sessionId: string, cwd: string) => {
      const normalized = normalizeProjectPath(cwd);
      const current = sessionsRef.current.find((s) => s.id === sessionId);
      const previous = current?.cwd;
      // Threads stay bound to their project. Switching from the composer opens a
      // new tab instead of retargeting the conversation.
      if (
        current &&
        previous &&
        looksLikeProject(previous) &&
        !sameProjectPath(previous, normalized) &&
        !isBlankSession(current)
      ) {
        setProjectCwd(normalized);
        setRecents(rememberProject(normalized));
        const session = newSession(
          current.harness,
          normalized,
          current.model,
          current.runtimeMode,
          current.modelSettings,
        );
        const tab = newTab(session.id);
        setSessions((prev) => [...prev, session]);
        appendTab(tab, normalized);
        setActiveTabId(tab.id);
        setComposerFocused(true);
        return;
      }
      if (previous && !sameProjectPath(previous, normalized)) {
        // Clear bindings left by older versions before reusing a local shell.
        if (remoteSessionFor(sessionId)) rememberRemoteSession(sessionId);
        if (remotePendingWorktree(sessionId))
          rememberRemotePendingWorktree(sessionId);
      }
      if (
        previous &&
        !sameProjectPath(previous, normalized) &&
        previous !== "~"
      ) {
        void keepSessionChanges(sessionId, previous).catch(() => undefined);
      }
      setProjectCwd(normalized);
      setRecents(rememberProject(normalized));
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          // A blank session moving into a project adopts its provider defaults;
          // a conversation keeps its own provider.
          const base = isBlankSession(s)
            ? retargetSessionToProject(s, normalized)
            : s;
          return {
            ...base,
            cwd: normalized,
            branch: undefined,
            worktreeCwd: undefined,
            worktreeRemoved: undefined,
            workspaceMode: undefined,
            worktreeBase: undefined,
          };
        }),
      );
      // The session's project just moved in place; a group only holds tabs that
      // share one project, so drop this tab out if it no longer matches.
      setTabs((prev) => {
        const tab = prev.find((t) => leafIds(t.layout).includes(sessionId));
        // The tab's visible project follows its focused pane; a background
        // pane changing project doesn't change what the group check should see.
        if (!tab?.groupId || tab.focusedId !== sessionId) return prev;
        const newProject = projectName(normalized);
        const othersProject = tabGroupProject(
          prev.filter((t) => t.id !== tab.id),
          tab.groupId,
          projectOfTab,
        );
        if (othersProject && newProject && othersProject !== newProject) {
          return removeTabFromGroup(prev, tab.id);
        }
        return prev;
      });
      notifyReviewChanged(sessionId);
    },
    [appendTab, projectOfTab],
  );

  const onBranchChange = useCallback(
    (sessionId: string) => {
      notifyGitChanged();
      const current = sessionsRef.current.find((s) => s.id === sessionId);
      if (!current) return;
      void forgetHarnessSession(current.harness, sessionId).catch(
        () => undefined,
      );
      const next = {
        ...current,
        branch: undefined,
        providerSessionId: undefined,
        context: undefined,
      };
      sessionsRef.current = sessionsRef.current.map((s) =>
        s.id === sessionId ? next : s,
      );
      setSessions((prev) => prev.map((s) => (s.id === sessionId ? next : s)));
      persistSession(next);
      notifyReviewChanged(sessionId);
    },
    [persistSession],
  );

  const onWorkspaceModeChange = useCallback(
    (sessionId: string, mode: WorkspaceMode, base?: string) => {
      setSessions((prev) =>
        prev.map((session) => {
          if (
            session.id !== sessionId ||
            (!isBlankSession(session) &&
              !(session.workspaceMode && !session.worktreeCwd && !session.busy))
          ) {
            return session;
          }
          return mode === "worktree"
            ? base || session.worktreeBase
              ? {
                  ...session,
                  workspaceMode: "worktree",
                  worktreeBase: base || session.worktreeBase,
                }
              : session
            : {
                ...session,
                workspaceMode: undefined,
                worktreeBase: undefined,
              };
        }),
      );
    },
    [],
  );

  const onWorktreeBaseChange = useCallback(
    (sessionId: string, base: string) => {
      setSessions((prev) =>
        prev.map((session) =>
          session.id === sessionId &&
          (isBlankSession(session) ||
            (!!session.workspaceMode &&
              !session.worktreeCwd &&
              !session.busy)) &&
          session.workspaceMode === "worktree"
            ? { ...session, worktreeBase: base }
            : session,
        ),
      );
    },
    [],
  );

  const onWorktreeChange = useCallback(
    async (
      sessionId: string,
      tree: Worktree,
      fromComposer = false,
      isCurrent: () => boolean = () => true,
    ) => {
      if (!isCurrent()) return;
      const current = sessionsRef.current.find((s) => s.id === sessionId);
      if (
        !current ||
        current.busy ||
        removingSessionIds.current.has(sessionId) ||
        switchingWorktrees.current.has(sessionId)
      ) {
        throw new Error(
          "Wait for this session to finish before changing working copies.",
        );
      }
      if (
        !current.worktreeRemoved &&
        pathKey(sessionWorkCwd(current)) === pathKey(tree.path)
      )
        return;
      if (
        [...removingWorktreePaths.current].some((path) =>
          isEqualOrInside(tree.path, path),
        )
      ) {
        throw new Error(
          "This worktree is being deleted. Select another working copy.",
        );
      }
      if (!current.worktreeRemoved && current.queuedMessages?.length) {
        throw new Error(
          "Clear queued messages before changing working copies.",
        );
      }
      const run = orchestrator.forSession(sessionId);
      if (run && ["active", "paused"].includes(run.status)) {
        throw new Error(
          "Stop this orchestration run before changing working copies.",
        );
      }
      switchingWorktrees.current.set(sessionId, tree.path);
      pendingPersist.current.delete(sessionId);
      try {
        const listed = await listWorktrees(current.cwd);
        if (!isCurrent()) return;
        const target = listed.worktrees.find(
          (entry) =>
            pathKey(entry.path) === pathKey(tree.path) && !entry.missing,
        );
        if (!target) {
          throw new Error(
            "This worktree is no longer available. Refresh the picker.",
          );
        }
        const source = sessionsRef.current.find((s) => s.id === sessionId);
        if (
          !source ||
          source.busy ||
          source.cwd !== current.cwd ||
          sessionWorkCwd(source) !== sessionWorkCwd(current)
        ) {
          throw new Error(
            "The session changed. Try selecting the working copy again.",
          );
        }
        const selected = sessionInWorktree(source, target);
        if (selected.id !== sessionId) {
          // Leave the original conversation, checkpoints, and live provider
          // context attached to the files they describe.
          const tab = newTab(selected.id);
          if (fromComposer)
            workspacePins.current.set(
              selected.id,
              currentWorkspace(source.cwd),
            );
          sessionsRef.current = [...sessionsRef.current, selected];
          setSessions(sessionsRef.current);
          appendTab(tab, selected.cwd);
          setActiveTabId(tab.id);
          setComposerFocused(true);
          return;
        }
        await flushSessionCheckpoint(sessionId);
        if (!isCurrent()) return;
        for (const harness of sessionChildHarnesses(source)) {
          await forgetHarnessSession(harness, sessionId).catch(() => undefined);
          if (!isCurrent()) return;
        }
        const latest = sessionsRef.current.find((s) => s.id === sessionId);
        if (
          !latest ||
          (!latest.worktreeRemoved && !isBlankSession(latest)) ||
          latest.cwd !== current.cwd ||
          sessionWorkCwd(latest) !== sessionWorkCwd(current)
        ) {
          throw new Error(
            "The session changed. Try selecting the working copy again.",
          );
        }
        const next = sessionInWorktree(latest, target);
        if (fromComposer)
          workspacePins.current.set(sessionId, currentWorkspace(latest.cwd));
        else workspacePins.current.delete(sessionId);
        if (latest.worktreeRemoved)
          await keepSessionChanges(sessionId, target.path);
        pendingPersist.current.delete(sessionId);
        if (shouldPersistSession(next)) await upsertSession(next);
        if (!isCurrent()) return;
        invalidateLoadedSession(sessionId);
        sessionsRef.current = sessionsRef.current.map((s) =>
          s.id === sessionId ? next : s,
        );
        setSessions(sessionsRef.current);
        notifyGitChanged();
        notifyReviewChanged(sessionId);
        void refreshHistory(next.cwd);
      } finally {
        switchingWorktrees.current.delete(sessionId);
      }
    },
    [appendTab, invalidateLoadedSession, refreshHistory],
  );
  // The navigation hook is created before these handlers exist; it reads them
  // from this ref when a request actually runs.
  navigationHandlers.current = {
    moveSession: (id, tree, isCurrent) =>
      onWorktreeChange(id, tree, false, isCurrent),
    activateTab: (id) => {
      if (tabsRef.current.some((tab) => tab.id === id)) {
        activateTab(id, undefined, "workspace");
      } else {
        // A newly created tab has not rendered into tabsRef yet.
        closeMonoView();
        setActiveTabIdState(id);
        setComposerFocused(true);
      }
    },
    createTab: (project, focus) => createWorkspaceTab(project, focus),
  };

  const onComposerWorktreeChange = useCallback(
    (sessionId: string, tree: Worktree) =>
      onWorktreeChange(sessionId, tree, true),
    [onWorktreeChange],
  );

  const onSelectWorkspace = useCallback(
    (focus?: WorktreeFocus) => {
      closeMonoView();
      setProjectCwd(sidebarCwdRef.current);
      workspaceNavigation.selectWorkspace(sidebarCwdRef.current, focus);
    },
    [workspaceNavigation.selectWorkspace, closeMonoView],
  );

  /**
   * Open a run of folders from one snapshot, committed in a single transition.
   *
   * Planning per folder from refs would read state React has not rendered yet,
   * so the whole run is planned first and applied here in selection order.
   */
  const openProjects = useCallback(
    (paths: readonly string[]) => {
      const steps = planProjectOpenRun({
        memory: readProjectReturnMemory(),
        tabs: tabsRef.current,
        sessions: sessionsRef.current,
        activeTabId: activeTabIdRef.current,
        paths,
      });
      const last = steps[steps.length - 1];
      if (!last) return;

      // After the early return, not before it. `pickFolders` hands back an
      // empty list when the picker is dismissed, and every path failing
      // `looksLikeProject` comes out the same way — so closing these first
      // meant cancelling a folder picker shut whatever the user had open.
      // Nothing below opens a project without also leaving one of these views.
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setInboxViewOpen(false);
      setNotesViewOpen(false);
      setCanvasViewOpen(false);
      setAutomationsViewOpen(false);
      setAgentsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);

      // At most one folder can take the blank session, and it keeps the
      // retargeting rules `onCwdChange` already owns.
      const blank = steps.find(
        (step): step is Extract<ProjectOpenStep, { action: "reuse-blank" }> =>
          step.action === "reuse-blank",
      );
      if (blank) onCwdChange(blank.sessionId, blank.path);

      const created = steps.filter(
        (step): step is Extract<ProjectOpenStep, { action: "create" }> =>
          step.action === "create",
      );
      if (created.length > 0) {
        setSessions((prev) => [
          ...prev,
          ...created.map((step) => step.session),
        ]);
        // Each tab sits beside the one before it in the run, so the folders keep
        // their selection order.
        setTabs((prev) =>
          created.reduce(
            (tabs, step) =>
              insertBeside(tabs, step.tab, step.besideTabId, step.path),
            prev,
          ),
        );
      }

      // The folder chosen last ends up focused.
      switch (last.action) {
        case "create":
          setProjectCwd(last.path);
          setActiveTabId(last.tab.id);
          setComposerFocused(true);
          break;
        case "activate":
          setProjectCwd(last.path);
          activateTab(last.tabId, last.paneId);
          break;
        case "keep":
          setProjectCwd(last.path);
          break;
        case "reuse-blank":
          // `onCwdChange` already moved to it.
          break;
      }
      // Every project opened is remembered, the one chosen last most recently.
      for (const step of steps) setRecents(rememberProject(step.path));
    },
    [activateTab, insertBeside, onCwdChange, readProjectReturnMemory],
  );

  const onSelectProject = useCallback(
    (path: string) => {
      closeMonoView();
      workspaceNavigation.cancel();
      openProjects([path]);
      workspaceNavigation.selectProject(path);
    },
    [
      openProjects,
      closeMonoView,
      workspaceNavigation.cancel,
      workspaceNavigation.selectProject,
    ],
  );

  const pickProject = useCallback(async () => {
    // Several folders can be taken at once; each opens as its own project, and
    // the last one selected ends up focused.
    openProjects(await pickFolders());
  }, [openProjects]);

  const onPlaceSessionInFolder = useCallback(
    (sessionId: string, target: SessionFolderTarget) => {
      const source = history.find((session) => session.id === sessionId);
      if (!source || !looksLikeProject(source.cwd)) return;
      const folders = loadSessionFolders(source.cwd);
      if (
        target.kind === "existing" &&
        !folders.some((folder) => folder.id === target.folderId)
      ) {
        return;
      }
      saveSessionFolders(
        source.cwd,
        placeSessionInFolder(
          folders,
          isRemoteProjectPath(source.cwd)
            ? (remoteSessionFor(sessionId) ?? sessionId)
            : sessionId,
          target,
        ),
      );
    },
    [history],
  );

  const onRemoveProject = useCallback(
    (
      path: string,
      options: { purgeData: boolean; hostAlreadyRemoved?: boolean },
    ) => {
      const normalized = normalizeProjectPath(path);
      const wasCurrent = sameProjectPath(projectCwdRef.current, normalized);
      const remaining = options.purgeData
        ? forgetProject(normalized)
        : archiveProject(normalized);
      if (options.purgeData) {
        forgetProjectLocation(normalized);
        setSidebarTabSelection((current) =>
          sameProjectPath(current.project, normalized)
            ? { project: "~", tab: loadProjectSidebarTab("~") }
            : current,
        );
      }
      setRecents(remaining);

      const tabs = tabsRef.current;
      const sessions = sessionsRef.current;
      const projectTabs = filterTabsForProject(tabs, sessions, normalized);
      const projectTabIds = new Set(projectTabs.map((tab) => tab.id));
      const projectSessions = sessions.filter((session) =>
        sameProjectPath(session.cwd, normalized),
      );
      const projectSessionIds = new Set(
        projectSessions.map((session) => session.id),
      );

      if (options.purgeData) {
        const cachedOrLoading = new Set([
          ...loadedSessionCache.current.keys(),
          ...sessionLoads.current.keys(),
        ]);
        for (const sessionId of cachedOrLoading) {
          invalidateLoadedSession(sessionId);
        }
        for (const session of projectSessions) {
          pendingPersist.current.delete(session.id);
          if (session.busy) {
            turnGen.current.set(
              session.id,
              (turnGen.current.get(session.id) ?? 0) + 1,
            );
            for (const id of sessionChildHarnesses(session)) {
              void cancelHarnessTurn(id, session.id).catch(() => undefined);
            }
          }
          for (const id of sessionChildHarnesses(session)) {
            void forgetHarnessSession(id, session.id).catch(() => undefined);
          }
          lastPersisted.current.delete(session.id);
        }
        // A remote project also lives in the host's own project list, so the
        // purge removes it there too or it returns on the next list refresh.
        // The purge deleted the host's conversations first; a refusal is
        // reported rather than swallowed, since this desktop's copy is gone.
        const purged = removeProjectData(normalized);
        // The remote dialog already asked that computer, so asking again would
        // report its "no such project" as a failure the user never caused.
        if (isRemoteProjectPath(normalized) && !options.hostAlreadyRemoved) {
          void purged.then(() =>
            removeRemoteProject(normalized).then((outcome) => {
              if (!outcome.removed && outcome.reason) {
                console.warn(
                  `Removed this project here, but its host kept it: ${outcome.reason}`,
                );
              }
            }),
          );
        } else {
          void purged;
        }
      } else {
        for (const session of projectSessions) {
          if (session.busy) continue;
          if (shouldPersistSession(session)) {
            rememberLoadedSession(loadedSessionCache.current, session);
          }
          persistSession(session);
          pendingPersist.current.delete(session.id);
          for (const id of sessionChildHarnesses(session)) {
            void forgetHarnessSession(id, session.id).catch(() => undefined);
          }
        }
      }

      let nextTabs = tabs.filter((tab) => !projectTabIds.has(tab.id));
      let nextSessions = sessions.filter((session) => {
        if (!projectSessionIds.has(session.id)) return true;
        return !options.purgeData && session.busy;
      });
      let nextActiveTabId = activeTabIdRef.current;

      if (nextTabs.length === 0) {
        const fallback = nextSessions[0];
        const session = newDefaultSession("~", fallback?.runtimeMode);
        const tab = newTab(session.id);
        nextSessions = [...nextSessions, session];
        nextTabs = [tab];
        nextActiveTabId = tab.id;
      } else if (projectTabIds.has(nextActiveTabId)) {
        nextActiveTabId = nextTabs[0]?.id ?? nextActiveTabId;
      }

      sessionsRef.current = nextSessions;
      tabsRef.current = nextTabs;
      activeTabIdRef.current = nextActiveTabId;
      setSessions(nextSessions);
      setTabs(nextTabs);
      if (nextActiveTabId !== activeTabId) {
        setActiveTabId(nextActiveTabId);
      }
      setDirtyFiles((prev) => {
        const updated = new Set(prev);
        for (const tab of projectTabs) {
          for (const file of [
            ...tab.editorPanes.flatMap((pane) => pane.files),
            ...(tab.terminalPanes ?? []).flatMap((pane) => pane.files),
          ]) {
            updated.delete(file.id);
          }
        }
        return updated;
      });
      setProjectTerminals((prev) =>
        prev.filter((dock) => !sameProjectPath(dock.projectPath, normalized)),
      );

      if (wasCurrent) {
        const next = remaining.find((item) => looksLikeProject(item.path));
        if (next) {
          onSelectProject(next.path);
          setProjectCwd(next.path);
        } else {
          setProjectCwd("~");
          setComposerFocused(true);
        }
      }
    },
    [activeTabId, invalidateLoadedSession, onSelectProject, persistSession],
  );

  const onRestoreProject = useCallback(
    (path: string) => {
      setRecents(rememberProject(path));
      onSelectProject(path);
    },
    [onSelectProject],
  );

  const onFileMoved = useCallback((from: string, to: string) => {
    invalidateProjectFiles();
    setTabs((prev) =>
      prev.map((tab) => {
        return {
          ...tab,
          editorPanes: tab.editorPanes.map((pane) => ({
            ...pane,
            files: pane.files.map((file) =>
              isFilesystemTab(file)
                ? { ...file, path: rebasePath(file.path, from, to) }
                : file,
            ),
          })),
        };
      }),
    );
  }, []);

  const applyProjectLocationInMemory = useCallback(
    (from: string, to: string) => {
      rebaseCiRepairs(from, to);

      const nextSessions = sessionsRef.current.map((session) =>
        sameProjectPath(session.cwd, from) ? { ...session, cwd: to } : session,
      );
      sessionsRef.current = nextSessions;
      setSessions(nextSessions);
      for (const [id, session] of loadedSessionCache.current) {
        if (sameProjectPath(session.cwd, from)) {
          loadedSessionCache.current.set(id, { ...session, cwd: to });
        }
      }
      for (const [id, session] of pendingPersist.current) {
        if (sameProjectPath(session.cwd, from)) {
          pendingPersist.current.set(id, { ...session, cwd: to });
        }
      }
      setHistory((current) =>
        current.map((session) =>
          sameProjectPath(session.cwd, from)
            ? { ...session, cwd: to }
            : session,
        ),
      );
      setStoredLinkedSessions((current) =>
        current.map((session) =>
          sameProjectPath(session.cwd, from)
            ? { ...session, cwd: to }
            : session,
        ),
      );
      setLoadedProjects((current) => {
        const next = new Set(current);
        next.delete(normalizeProjectPath(from));
        next.add(normalizeProjectPath(to));
        return next;
      });

      if (sameProjectPath(projectCwdRef.current, from)) {
        projectCwdRef.current = to;
        setProjectCwd(to);
      }
      const nextDocks = projectTerminalsRef.current.map((dock) =>
        sameProjectPath(dock.projectPath, from)
          ? { ...dock, projectPath: to }
          : dock,
      );
      projectTerminalsRef.current = nextDocks;
      setProjectTerminals(nextDocks);
      rebaseProjectData(from, to);
      setSidebarTabSelection((current) =>
        sameProjectPath(current.project, from)
          ? { ...current, project: pathKey(to) }
          : current,
      );
      onFileMoved(from, to);
      notifyDirsChanged();
    },
    [onFileMoved],
  );

  const applyProjectLocationChange = useCallback(
    async (from: string, to: string) => {
      await rebaseProjectSessions(from, to);
      applyProjectLocationInMemory(from, to);
      setRecents(replaceProjectPath(from, to));
    },
    [applyProjectLocationInMemory],
  );

  // The relocate dialog already ran the host rebase and rewrote the stored
  // project lists through the relocation model.
  const onProjectRelocated = useCallback(
    (from: string, to: string) => {
      applyProjectLocationInMemory(from, to);
      setRecents(loadRecents());
    },
    [applyProjectLocationInMemory],
  );

  const onFileDeleted = useCallback((path: string) => {
    invalidateProjectFiles();
    const dropped = new Set<string>();
    for (const tab of tabsRef.current) {
      for (const pane of tab.editorPanes) {
        for (const file of pane.files) {
          if (isFilesystemTab(file) && isEqualOrInside(file.path, path)) {
            dropped.add(file.id);
          }
        }
      }
    }
    setTabs((prev) =>
      prev.map((tab) =>
        dropOpenFiles(tab, (filePath) => isEqualOrInside(filePath, path)),
      ),
    );
    if (dropped.size === 0) return;
    setDirtyFiles((prev) => {
      const next = new Set(prev);
      for (const id of dropped) next.delete(id);
      return next;
    });
  }, []);

  const onOpenFile = useCallback<OpenFileFn>(
    (path, navigation, options) => {
      const sourceTabId = activeTabIdRef.current;
      closeMonoView();
      void (async () => {
        const fileCwd = gitCwdRef.current;
        const fileProjectCwd = sidebarCwdRef.current;
        const resolved = await resolveFileOpenRequest(fileCwd, path, options);
        rememberOpenedFile(fileCwd, resolved);
        const tab = tabsRef.current.find((entry) => entry.id === sourceTabId);
        if (!tab) return;
        const file = newFileTab(
          resolved,
          fileCwd,
          false,
          undefined,
          fileProjectCwd,
        );
        const pin = !!options?.pin;
        if (
          openSurfaceTabFromFleet(
            () =>
              newEditorWorkspaceTab(pin ? file : { ...file, preview: true }),
            fileProjectCwd,
            sourceTabId,
          )
        ) {
          setProjectTerminalFocused(false);
          if (navigation) {
            editorNavigationToken.current += 1;
            setEditorNavigation({
              path: resolved,
              ...navigation,
              token: editorNavigationToken.current,
            });
          }
          return;
        }
        if (loadFileTabMode() === "workspace") {
          // Built once: the updater may run twice in StrictMode.
          const created = newEditorWorkspaceTab(
            pin ? file : { ...file, preview: true },
          );
          let target: { tabId: string; paneId?: string } | undefined;
          // Select inside the updater, not from `tabsRef`: two opens resuming
          // before a render would otherwise both miss the preview and append
          // twice. flushSync runs the updater now so `target` is set below.
          flushSync(() => {
            setTabs((prev) => {
              const result = openWorkspaceFile(
                prev,
                file,
                created,
                (tabs, tab) => insertBesideActive(tabs, tab, fileProjectCwd),
                pin,
              );
              target = result;
              return result.tabs;
            });
          });
          if (target?.paneId) activateTab(target.tabId, target.paneId);
          else if (target) setActiveTabId(target.tabId);
          setProjectTerminalFocused(false);
          setComposerFocused(false);
          if (navigation) {
            editorNavigationToken.current += 1;
            setEditorNavigation({
              path: resolved,
              ...navigation,
              token: editorNavigationToken.current,
            });
          }
          return;
        }
        setTabs((prev) =>
          prev.map((entry) => {
            if (entry.id !== tab.id) return entry;
            const focusedSession = sessionsRef.current.find(
              (session) => session.id === entry.focusedId,
            );
            return openEditorTab(entry, file, {
              split: focusedSession?.blocks.length === 0 ? "left" : "right",
              pin,
            });
          }),
        );
        if (navigation) {
          editorNavigationToken.current += 1;
          setEditorNavigation({
            path: resolved,
            ...navigation,
            token: editorNavigationToken.current,
          });
        }
        setComposerFocused(false);
      })();
    },
    [activateTab, closeMonoView, insertBesideActive, openSurfaceTabFromFleet],
  );

  const onOpenPlan = useCallback(
    (sessionId: string, blockId: string) => {
      const tab = tabsRef.current.find((entry) => entry.id === activeTabId);
      const session = sessionsRef.current.find(
        (entry) => entry.id === sessionId,
      );
      const block = session?.blocks.find((entry) => entry.id === blockId);
      if (!tab || !session || !block) return;
      const file = {
        ...newPlanTab(
          session.id,
          block.id,
          planTitle(block.text),
          sessionWorkCwd(session),
        ),
        ...(session.worktreeCwd ? { projectCwd: session.cwd } : {}),
      };
      if (
        openSurfaceTabFromFleet(
          () => newEditorWorkspaceTab(file),
          session.cwd,
          tab.id,
        )
      )
        return;
      setTabs((prev) =>
        prev.map((entry) =>
          entry.id === tab.id ? openEditorTab(entry, file) : entry,
        ),
      );
      setComposerFocused(false);
    },
    [activeTabId, openSurfaceTabFromFleet],
  );

  const onPinFile = useCallback((fileId: string) => {
    setTabs((prev) => {
      const next = prev.map((tab) => pinEditorFile(tab, fileId));
      return next.some((tab, index) => tab !== prev[index]) ? next : prev;
    });
  }, []);

  const onFileDirtyChange = useCallback(
    (fileId: string, dirty: boolean) => {
      // An edited preview must not be replaced by the next click.
      if (dirty) onPinFile(fileId);
      setDirtyFiles((prev) => {
        if (prev.has(fileId) === dirty) return prev;
        const next = new Set(prev);
        if (dirty) next.add(fileId);
        else next.delete(fileId);
        return next;
      });
    },
    [onPinFile],
  );

  /** The editor reports 0 as it unmounts, so closed tabs drop out on their own. */
  const onFileErrorCountChange = useCallback(
    (fileId: string, count: number) => {
      setFileErrorCounts((prev) => {
        if ((prev.get(fileId) ?? 0) === count) return prev;
        const next = new Map(prev);
        if (count > 0) next.set(fileId, count);
        else next.delete(fileId);
        return next;
      });
    },
    [],
  );

  const onCloseBrowserPane = useCallback((paneId: string) => {
    setTabs((prev) =>
      prev.flatMap((tab) => {
        if (!(tab.browserPanes ?? []).some((pane) => pane.id === paneId)) {
          return [tab];
        }
        const next = closeBrowserPane(tab, paneId);
        return next ? [next] : [];
      }),
    );
  }, []);

  const onCloseCanvasPane = useCallback((paneId: string) => {
    setTabs((prev) =>
      prev.flatMap((tab) => {
        if (!(tab.canvasPanes ?? []).some((pane) => pane.id === paneId)) {
          return [tab];
        }
        const next = closeCanvasPane(tab, paneId);
        return next ? [next] : [];
      }),
    );
  }, []);

  // Agent writes ask for a canvas pane beside the chat. An existing pane for
  // the same work is focused (and moved to the requested page) instead of
  // opening a duplicate.
  const onOpenCanvasPane = useCallback(
    (request: { workId: string; pageId?: string; threadId?: string }) => {
      if (!request.workId || !loadCanvasEnabled()) return;
      setTabs((prev) => {
        const tabId = activeTabIdRef.current;
        const tab = prev.find((entry) => entry.id === tabId) ?? prev[0];
        if (!tab) return prev;
        const existing = (tab.canvasPanes ?? []).find(
          (pane) => pane.workId === request.workId,
        );
        let next: typeof tab;
        if (existing) {
          next = {
            ...tab,
            focusedId: existing.id,
            canvasPanes: (tab.canvasPanes ?? []).map((pane) =>
              pane.id === existing.id
                ? {
                    ...pane,
                    pageId: request.pageId ?? pane.pageId,
                    activeThreadId: request.threadId ?? pane.activeThreadId,
                  }
                : pane,
            ),
          };
        } else {
          const pane = {
            id: `canvas-${crypto.randomUUID()}`,
            workId: request.workId,
            pageId: request.pageId,
            activeThreadId: request.threadId,
          };
          next = openCanvasPane(tab, pane);
        }
        return prev.some((entry) => entry.id === tab.id)
          ? prev.map((entry) => (entry.id === tab.id ? next : entry))
          : [...prev, next];
      });
    },
    [activeTabIdRef],
  );

  useEffect(
    () => subscribeCanvasPaneRequest((request) => onOpenCanvasPane(request)),
    [onOpenCanvasPane],
  );

  /**
   * Apply one change to a single browser pane, wherever it lives. Null from
   * the updater means the pane has nothing left (its last tab closed), so its
   * leaf is removed with it.
   */
  const updateBrowserPaneById = useCallback(
    (paneId: string, update: (pane: BrowserPane) => BrowserPane | null) => {
      setTabs((prev) =>
        prev.flatMap((tab) => {
          const pane = (tab.browserPanes ?? []).find(
            (entry) => entry.id === paneId,
          );
          if (!pane) return [tab];
          const nextPane = update(pane);
          if (nextPane) {
            return [
              {
                ...tab,
                browserPanes: (tab.browserPanes ?? []).map((entry) =>
                  entry.id === paneId ? nextPane : entry,
                ),
              },
            ];
          }
          const next = closeBrowserPane(tab, paneId);
          return next ? [next] : [];
        }),
      );
    },
    [],
  );

  const onBrowserTabChange = useCallback(
    (paneId: string, tabId: string, patch: BrowserTabPatch) => {
      updateBrowserPaneById(paneId, (pane) =>
        updateBrowserTab(pane, tabId, patch),
      );
    },
    [updateBrowserPaneById],
  );

  const onAddBrowserTab = useCallback(
    (paneId: string) => {
      updateBrowserPaneById(paneId, (pane) => addBrowserTab(pane));
      trackFeature("browser");
      trackFeatureAction("browser", "browser_tab_requested");
    },
    [updateBrowserPaneById],
  );

  const onActivateBrowserTab = useCallback(
    (paneId: string, tabId: string) => {
      updateBrowserPaneById(paneId, (pane) => activateBrowserTab(pane, tabId));
    },
    [updateBrowserPaneById],
  );

  const onCloseBrowserTab = useCallback(
    (paneId: string, tabId: string) => {
      updateBrowserPaneById(paneId, (pane) => closeBrowserTab(pane, tabId));
    },
    [updateBrowserPaneById],
  );

  /** ⌘W inside a browser pane closes the active tab, then the pane itself. */
  const onBrowserCloseActiveTab = useCallback(
    (paneId: string) => {
      updateBrowserPaneById(paneId, (pane) =>
        closeBrowserTab(pane, pane.activeTabId),
      );
    },
    [updateBrowserPaneById],
  );

  /** ⌘1–8 activate a tab by position; ⌘9 activates the last one. */
  const onBrowserActivateTabIndex = useCallback(
    (paneId: string, index: number) => {
      updateBrowserPaneById(paneId, (pane) => {
        const tab = pane.tabs[index < 0 ? pane.tabs.length - 1 : index];
        return tab ? activateBrowserTab(pane, tab.id) : pane;
      });
    },
    [updateBrowserPaneById],
  );

  const onSelectFileSurface = useCallback((paneId: string, fileId: string) => {
    closeMonoView();
    setTabs((prev) =>
      prev.map((tab) => {
        const found = findSurfacePane(tab, paneId);
        if (!found) return tab;
        return withSurfacePanes(
          { ...tab, focusedId: paneId },
          found.kind,
          surfacePanes(tab, found.kind).map((pane) =>
            pane.id === paneId ? { ...pane, activeFileId: fileId } : pane,
          ),
        );
      }),
    );
    setComposerFocused(false);
  }, []);

  const onModelChange = useCallback(
    (sessionId: string, harness: HarnessId, model: string) => {
      const current = sessionsRef.current.find((s) => s.id === sessionId);
      if (!current) return;
      if (isPreparingHandoff(current)) return;
      // An explicit pick is the provider's new remembered model; a provider
      // switch without one falls back to the model last driven on it.
      const explicit = resolveModel(harness, model);
      saveRecentModelChoice(explicit.harness, explicit.id);
      saveModelForProvider(explicit.harness, explicit.id);
      const resolved =
        current.harness === harness
          ? explicit
          : resolveModel(harness, loadModelForProvider(harness) ?? explicit.id);
      if (current.modelSettings) {
        saveLastModelSettings(current.modelSettings, "fill");
      }
      const modelSettings = preferredModelSettings(
        resolved,
        current.modelSettings,
      );
      const plan = planComposerSwitch(current, harness);
      const recoverLimit =
        !current.busy &&
        !!current.usageLimit &&
        (current.harness !== harness || current.model !== resolved.id);
      if (plan.kind === "empty") {
        void forgetHarnessSession(plan.forget, sessionId).catch(
          () => undefined,
        );
      }
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          let next = withHarnessChoice(s, harness, resolved.id, modelSettings);
          if (plan.kind === "arm") {
            next = { ...next, pendingSwitch: plan.pending };
          } else if (plan.kind === "revert") {
            next = {
              ...next,
              pendingSwitch: undefined,
              ...(plan.restoreProviderSessionId
                ? { providerSessionId: plan.restoreProviderSessionId }
                : { providerSessionId: undefined }),
              ...(plan.restoreProviderAccountId
                ? { providerAccountId: plan.restoreProviderAccountId }
                : { providerAccountId: undefined }),
            };
          } else if (plan.kind === "empty") {
            next = { ...next, pendingSwitch: undefined };
          }
          return recoverLimit
            ? isVibeSession(sessionId)
              ? resumeVibeUsageLimit(next)
              : resumeUsageLimitedSession(next)
            : next;
        }),
      );
    },
    [],
  );

  const onModelSettingsChange = useCallback(
    (sessionId: string, modelSettings: Record<string, string>) => {
      saveLastModelSettings(modelSettings);
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, modelSettings } : s)),
      );
    },
    [],
  );

  const onRuntimeModeChange = useCallback(
    (sessionId: string, runtimeMode: RuntimeMode) => {
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, runtimeMode } : s)),
      );
    },
    [],
  );

  const onSaveDraft = useCallback(
    (
      sessionId: string,
      text: string,
      attachments: Attachment[] = [],
      appRequestId?: string,
    ) => {
      const current = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      if (current && remoteProjectFor(current.cwd))
        return !!remoteSessionActions(sessionId)?.saveDraft(text, attachments);
      if (
        !current ||
        current.busy ||
        sessionDraftBlock(current) ||
        current.inboxAsk ||
        current.worktreeRemoved ||
        (!text.trim() && attachments.length === 0)
      ) {
        return false;
      }
      const placeholderTitle = canReplaceSessionTitle(
        current.title,
        current.harness,
        HARNESS_LABEL[current.harness],
      );
      const title = placeholderTitle
        ? titleFromPrompt(text, current.harness, attachments)
        : current.title;
      setSessions((prev) =>
        prev.map((session) =>
          session.id === sessionId && !sessionDraftBlock(session)
            ? {
                ...session,
                title,
                blocks: [
                  ...session.blocks,
                  {
                    id: crypto.randomUUID(),
                    role: "user",
                    text,
                    ...(attachments.length > 0 ? { attachments } : {}),
                    draft: true,
                    ...(appRequestId ? { appRequestId } : {}),
                  },
                ],
              }
            : session,
        ),
      );
      return true;
    },
    [],
  );

  const onRemoveDraft = useCallback(
    (sessionId: string, draftBlockId: string) => {
      const current = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      if (!current) return false;
      const withoutDraft = removeSessionDraft(current, draftBlockId);
      if (!withoutDraft) return false;

      if (!shouldPersistSession(withoutDraft)) {
        pendingPersist.current.delete(sessionId);
        lastPersisted.current.delete(sessionId);
        lastPersistedUserBlock.current.delete(sessionId);
        invalidateLoadedSession(sessionId);
        setHistory((history) =>
          history.filter((session) => session.id !== sessionId),
        );
        setStoredLinkedSessions((history) =>
          history.filter((session) => session.id !== sessionId),
        );
        void discardDraftSessionRecord(sessionId).catch(() => undefined);
      }

      setSessions((sessions) =>
        sessions.map((session) =>
          session.id === sessionId
            ? (removeSessionDraft(session, draftBlockId) ?? session)
            : session,
        ),
      );
      return true;
    },
    [invalidateLoadedSession],
  );

  /** Drop app-generated goal turns so a pause stops the loop immediately. */
  const dropGoalContinuations = useCallback((sessionId: string) => {
    setSessions((prev) =>
      prev.map((session) => {
        if (
          session.id !== sessionId ||
          !session.queuedMessages?.some((message) => message.goalContinuation)
        )
          return session;
        const queuedMessages = session.queuedMessages.filter(
          (message) => !message.goalContinuation,
        );
        return {
          ...session,
          queuedMessages: queuedMessages.length ? queuedMessages : undefined,
          queueStatus: queuedMessages.length ? session.queueStatus : undefined,
        };
      }),
    );
  }, []);

  /** Continues or pauses a session goal once a real turn settles. */
  const settleSessionGoal = useCallback(
    async (sessionId: string, outcome: ControlOutcome["status"]) => {
      const session = sessionsRef.current.find(
        (entry) => entry.id === sessionId,
      );
      // A hidden habit run or an automation must never keep itself awake.
      if (!session || isHabitRun(sessionId) || session.automationId) return;
      const decision = goalTurnDecision({
        goal: await loadSessionGoal(sessionId),
        outcome,
        queued: session.queuedMessages?.length ?? 0,
      });
      if (decision === "pause") {
        await setSessionGoalPaused(sessionId, true).catch(() => undefined);
        dropGoalContinuations(sessionId);
        return;
      }
      if (decision !== "continue") return;
      if (
        sessionsRef.current.find((entry) => entry.id === sessionId)
          ?.queueStatus === "paused"
      )
        return;
      // Bound the automatic loop: without a tool-level achieved signal, a goal
      // that never finishes must pause for review instead of running forever.
      if (goalBudgetExhausted(noteGoalContinuation(sessionId))) {
        await setSessionGoalPaused(sessionId, true).catch(() => undefined);
        dropGoalContinuations(sessionId);
        return;
      }
      const message: QueuedMessage = {
        id: crypto.randomUUID(),
        text: sessionGoalContinuation(),
        attachments: [],
        goalContinuation: true,
      };
      setSessions((prev) =>
        prev.map((session) => {
          if (session.id !== sessionId) return session;
          if (vibeForSession(sessionId))
            return enqueueVibeMessage(session, message);
          return {
            ...session,
            queuedMessages: [...(session.queuedMessages ?? []), message],
            queueStatus: session.queueStatus === "paused" ? "paused" : "active",
          };
        }),
      );
    },
    [dropGoalContinuations],
  );
  return { onArchiveFocusedSession, onPinHistorySession, onSetHistorySessionLinkedWorkItem, onArchiveHistorySessions, onPinHistorySessions, onDeleteWorktreeSessions, onDeleteHistorySession, onDeleteMono, onDeleteHistorySessions, onArchiveTitleTab, onDeleteTitleTab, onFocusDir, onRatio, onCwdChange, onBranchChange, onWorkspaceModeChange, onWorktreeBaseChange, onComposerWorktreeChange, onSelectWorkspace, onSelectProject, pickProject, onPlaceSessionInFolder, onRemoveProject, onRestoreProject, onFileMoved, applyProjectLocationChange, onProjectRelocated, onFileDeleted, onOpenFile, onOpenPlan, onPinFile, onFileDirtyChange, onFileErrorCountChange, onCloseBrowserPane, onCloseCanvasPane, onOpenCanvasPane, onBrowserTabChange, onAddBrowserTab, onActivateBrowserTab, onCloseBrowserTab, onBrowserCloseActiveTab, onBrowserActivateTabIndex, onSelectFileSurface, onModelChange, onModelSettingsChange, onRuntimeModeChange, onSaveDraft, onRemoveDraft, dropGoalContinuations, settleSessionGoal };
}

export type useWorkspaceSessionsOutput = ReturnType<typeof useWorkspaceSessions>;
