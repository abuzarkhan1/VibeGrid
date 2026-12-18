import { trackFeatureAction } from "../../features/telemetry/telemetry";
import { updateSessionState } from "../model/sessionState";
import { invoke } from "@tauri-apps/api/core";
import { orchestrator } from "../../features/orchestration/model/orchestration";
import { releaseOrchestrationWorker } from "../../features/orchestration/model/orchestrationWorkspace";
import { message } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useRef } from "react";
import type { SessionRemovalChoice } from "../../features/sessions/ui/SessionRemovalDialog";
import { loadCompareRef } from "../../features/source-control/model/compareRefs";
import { assertWorktreeFilesClosed, detachSessionWorktree, checkWorktreeRemoval, listWorktrees, removeWorktree, unusedWorktreeFor, worktreeSessionIds } from "../../features/source-control/model/worktrees";
import { IS_MAC } from "../../platform/tauri/platform";
import { useWorkspaceAppSnap } from "../../features/appsnap/hooks/useWorkspaceAppSnap";
import { forgetSessionInteraction, resolveScreenshotTarget, touchSessionInteraction } from "../../features/sessions/model/screenshotRouting";
import { pushPendingComposerAttachments } from "../../features/sessions/model/composerAttachments";
import { attachmentsFromPaths } from "../../features/sessions/model/attachments";
import { homeDir, saveTextFile, type GitFileDiffKind, type GitHistoryCommit } from "../../platform/tauri/fs";
import { rememberOpenedFile, resolveOpenablePath } from "../../features/files/model/fileIndex";
import { findSurfacePane, isFilesystemTab, leafIds, movePane, newEditorWorkspaceTab, newFileTab, newTab, newChangesTab, newCommitTab, newSessionChangesTab, openChangesTab, openCommitTab, openEditorTab, openSessionChangesTab, replaceLeafId, surfacePanes, withSurfacePanes, type PaneEdge } from "../../features/workspace/model/layout";
import { mergeOrderedSubset, orderByIds } from "../../shared/lib/reorder";
import { applyGroupedReorder } from "../../features/workspace/model/tabGroups";
import { bindHarnessSession, forgetHarnessSession, isLiveHarness, stopStreaming } from "../../integrations/harness";
import { sessionChildHarnesses } from "../../features/sessions/model/handoff";
import { flushSessionCheckpoint, notifyReviewChanged } from "../../features/sessions/model/checkpoint";
import { isEqualOrInside, pathKey } from "../../shared/lib/paths";
import { looksLikeProject, normalizeProjectPath, rememberProject } from "../../features/projects/model/recents";
import { applyDetachPaneToTab, applyPlaceTabOnPane, applyPlaceSessionOnPane, findOpenSessionTab, isFleetCompatibleTab } from "../../features/workspace/model/workspaceTabGroups";
import { canDetachWorkspacePane, canMoveWorkspacePane, canPlaceWorkspaceSession, canPlaceWorkspaceTab } from "../../features/workspace/model/hostCompatibility";
import { createSessionRemover } from "../../features/sessions/model/sessionRemoval";
import { formatSessionTitle, newDefaultSession, newSession, sessionDisplayTitle, sessionWorkCwd, type Block, type Session } from "../../features/sessions/model/session";
import { sessionExportBlockedReason, sessionExportFileName, sessionExportMarkdown } from "../../features/sessions/model/sessionExport";
import { deleteSession, getSession, readSession, repairSession, applySessionRepair, persistFingerprint, setSessionArchived, shouldPersistSession, upsertSession, flushSessionWrites, type SessionSummary } from "../../features/sessions/data/sessionStore";
import { rememberLoadedSession } from "../../features/sessions/data/sessionCache";
import { isOwnChatWorkspace } from "../../features/sessions/model/chatWorkspace";
import { useSessionReminders } from "../../features/notifications/hooks/useSessionReminders";
import { pruneTabVisitHistory, tabVisitForward } from "../../features/workspace/model/tabVisitHistory";
import { createVibe, findVibe, isVibeSession, listVibes, loadOpenVibe, vibeForSession, saveOpenVibe } from "../../features/vibes/model/vibe";
import { ensureVibeSession, resetVibeSession } from "../../features/vibes/model/vibeWorkspace";
import type { VibeChangesRequest } from "../../features/vibes/ui/VibeChangesView";
import { inboxAskKey } from "../../features/inbox/model/inboxAsk";
import { githubWorkItemThread, type InboxItem } from "../../features/inbox/model/githubTasks";
import { completeLinkedWorkItemUpdateCard, failLinkedWorkItemUpdateCard, pendingLinkedWorkItemUpdateCard } from "../../features/inbox/model/linkedWorkItemActivity";
import type { LinkedSessionUpdate } from "../../features/inbox/model/linkedSessionUpdates";
import { markLinkedSessionUpdateSeen } from "../../features/inbox/model/linkedSessionSeen";
import { inboxTrackerDescription } from "../../features/inbox/model/inboxContext";
import { gitlabWorkItemDetails, peekGitlabWorkItemDetails } from "../../features/inbox/model/gitlab";
import { azureDevOpsWorkItemDetails, peekAzureDevOpsWorkItemDetails } from "../../features/inbox/model/azureDevOps";
import { loadDiffViewer } from "../../features/settings/model/settings";
import { mergeHistorySummary, summaryFromSession } from "../../features/sessions/data/sessionHistory";
import { isBlankSession } from "../../features/projects/model/projectReturn";
import { bindResumedSessions, peekQuitDialogRequest } from "../model/appLifecycle";
import { filesInWorkspaceTabs, confirmDiscardUnsaved } from "../workspaceHelpers";
import type { WorkspacePropsInput } from "../model/workspaceTypes";
import type { useWorkspaceCoreOutput } from "./useWorkspaceCore";
import type { useWorkspaceTabsOutput } from "./useWorkspaceTabs";

export function useWorkspaceFiles(input: WorkspacePropsInput & useWorkspaceCoreOutput & useWorkspaceTabsOutput) {
  const { monoViewIdRef, activateTab, activeTabIdRef, tabsRef, tabVisitRef, tabVisitFromHistoryRef, commitTabVisit, deckProjectTabs, sessionNavigationEpoch, setMonoShownSessionFocused, setProjectTerminalFocused, setComposerFocused, shownMonoSessionIdRef, closeMonoView, workspaceNavigation, inboxAskPortal, setTabs, sessionsRef, gitCwdRef, sidebarCwdRef, openSurfaceTabFromFleet, setSidebarTab, setMonoShownSession, setMonoOverviewDocument, setMonoChangesRequest, setMonoOverviewTab, setMonoOverviewOpen, activeTabId, projectOfTab, loadedSessionCache, setActiveTabId, lastPersisted, setSessions, openingSessionIds, sessionLoads, sessionLoadEpochs, removingSessionIds, refreshHistory, sidebarCwd, activeSessionPrefetch, linkedWorkItemActivityFetches, setLinkedWorkItemUpdateCard, linkedSessionUpdatesRef, openingInboxSessions, stopSessionForRemoval, setInboxAskPortal, inboxViewOpen, setMonoActivity, monoViewRequest, setHubsViewOpen, setSearchViewOpen, setInboxViewOpen, setNotesViewOpen, setCanvasViewOpen, setAutomationsViewOpen, setAgentsViewOpen, setTasksViewOpen, setBoardViewOpen, setPluginsViewOpen, setUsageViewOpen, setMonoViewId, setComposerFocusToken, windowTransfer, monosEnabled, setMonoSettingsFor, pendingPersist, lastPersistedUserBlock, lastBoundProvider, setHistory, setStoredLinkedSessions, setInspectedWorkerId, setSettingsOpen, setProjectCwd, appendTab, setFilePickerOpen, setRecents, sessions, activeSessionId, tabCloseScope, projectCwdRef, persistSession, projectTerminalsRef, removingWorktreePaths, switchingWorktrees, removalConfirmationPending, history, setSessionRemovalDialog, dirtyFilesRef, setDirtyFiles } = input;


  const onVisitForward = useCallback(() => {
    if (monoViewIdRef.current) {
      activateTab(activeTabIdRef.current);
      return;
    }
    const openIds = new Set(tabsRef.current.map((tab) => tab.id));
    const pruned = pruneTabVisitHistory(
      tabVisitRef.current,
      openIds,
      activeTabIdRef.current,
    );
    const next = tabVisitForward(pruned);
    if (!next || !openIds.has(next.current)) return;
    tabVisitFromHistoryRef.current = true;
    commitTabVisit(next);
    activateTab(next.current);
  }, [activateTab, commitTabVisit]);

  const onActivate = useCallback(
    (slot: number) => {
      const tab =
        slot < 0
          ? deckProjectTabs[deckProjectTabs.length - 1]
          : deckProjectTabs[slot];
      if (tab) activateTab(tab.id);
    },
    [activateTab, deckProjectTabs],
  );

  const onFocusPane = useCallback(
    (paneId: string) => {
      sessionNavigationEpoch.current += 1;
      if (paneId === monoViewIdRef.current) {
        setMonoShownSessionFocused(false);
        setProjectTerminalFocused(false);
        setComposerFocused(true);
        return;
      }
      if (paneId === shownMonoSessionIdRef.current) {
        setMonoShownSessionFocused(true);
        setProjectTerminalFocused(false);
        setComposerFocused(true);
        return;
      }
      // Over the Mono, only its sidebar holds panes outside the workspace: a
      // launched session sliding away as another opens. Its late focus must
      // not close the Mono and send that session to its project.
      if (
        monoViewIdRef.current &&
        !tabsRef.current.some((tab) => leafIds(tab.layout).includes(paneId))
      )
        return;
      closeMonoView();
      if (
        tabsRef.current.find((tab) => tab.id === activeTabIdRef.current)
          ?.focusedId !== paneId
      )
        workspaceNavigation.cancel();
      setProjectTerminalFocused(false);
      if (inboxAskPortal?.sessionId === paneId) {
        setComposerFocused(true);
        return;
      }
      setTabs((prev) => {
        const selectedId = activeTabIdRef.current;
        const selected = prev.find((tab) => tab.id === selectedId);
        if (
          !selected ||
          (selected.focusedId === paneId && !selected.diffFocused)
        )
          return prev;
        return prev.map((tab) =>
          tab.id === selectedId
            ? { ...tab, focusedId: paneId, diffFocused: false }
            : tab,
        );
      });
      setComposerFocused(
        sessionsRef.current.some((session) => session.id === paneId),
      );
    },
    [inboxAskPortal, closeMonoView],
  );

  const onOpenDiff = useCallback(
    (
      path?: string,
      session?: { sessionId: string; cwd: string },
      changeKind?: GitFileDiffKind,
      pin = false,
      options?: { exact?: boolean },
    ) => {
      trackFeatureAction("agents", "diff_open_requested");
      const sourceTabId = session
        ? (tabsRef.current.find((entry) =>
            leafIds(entry.layout).includes(session.sessionId),
          )?.id ?? activeTabIdRef.current)
        : activeTabIdRef.current;
      void (async () => {
        const diffCwd = session?.cwd ?? gitCwdRef.current;
        const diffProjectCwd = session
          ? sessionsRef.current.find((entry) => entry.id === session.sessionId)
              ?.cwd
          : sidebarCwdRef.current;
        const resolved = path
          ? options?.exact
            ? path
            : ((await resolveOpenablePath(diffCwd, path)) ?? path)
          : undefined;
        if (resolved) rememberOpenedFile(diffCwd, resolved);
        const compareRef = session ? null : loadCompareRef(diffCwd);
        const fleetFile = session
          ? newSessionChangesTab(
              session.cwd,
              session.sessionId,
              resolved,
              diffProjectCwd,
            )
          : loadDiffViewer() === "unified" || compareRef
            ? newChangesTab(
                diffCwd,
                resolved,
                changeKind,
                diffProjectCwd,
                compareRef ?? undefined,
              )
            : resolved
              ? newFileTab(resolved, diffCwd, true, changeKind, diffProjectCwd)
              : null;
        if (
          fleetFile &&
          openSurfaceTabFromFleet(
            () => newEditorWorkspaceTab(fleetFile),
            diffProjectCwd,
            sourceTabId,
          )
        ) {
          setSidebarTab("changes", diffProjectCwd);
          return;
        }
        setTabs((prev) =>
          prev.map((tab) => {
            if (tab.id !== sourceTabId) return tab;
            if (session) {
              return openSessionChangesTab(
                tab,
                session.cwd,
                session.sessionId,
                resolved,
                diffProjectCwd,
                pin,
              );
            }
            if (loadDiffViewer() === "unified" || compareRef) {
              return openChangesTab(
                tab,
                diffCwd,
                resolved,
                changeKind,
                diffProjectCwd,
                compareRef ?? undefined,
              );
            }
            if (!resolved) return tab;
            return openEditorTab(
              tab,
              newFileTab(resolved, diffCwd, true, changeKind, diffProjectCwd),
              { pin },
            );
          }),
        );
        setSidebarTab("changes", diffProjectCwd);
        setComposerFocused(false);
      })();
    },
    [openSurfaceTabFromFleet, setSidebarTab],
  );

  // A Mono view covers the workspace, so its session changes open on the
  // overview's Changes tab instead of in a project tab hidden behind it.
  const openMonoChanges = useCallback((request: VibeChangesRequest) => {
    setMonoShownSession(null);
    setMonoOverviewDocument(null);
    setMonoChangesRequest(request);
    setMonoOverviewTab("changes");
    setMonoOverviewOpen(true);
  }, []);
  const onOpenMonoDiff = useCallback(
    (path?: string, session?: { sessionId: string; cwd: string }) => {
      if (!session) {
        onOpenDiff(path);
        return;
      }
      openMonoChanges({ path });
    },
    [onOpenDiff, openMonoChanges],
  );
  const onCommitMonoChanges = useCallback(
    () => openMonoChanges({}),
    [openMonoChanges],
  );

  const onOpenWorkingTreeDiff = useCallback(
    (path: string, kind?: GitFileDiffKind, pin?: boolean) =>
      onOpenDiff(path, undefined, kind, pin, { exact: true }),
    [onOpenDiff],
  );

  /** Stack one section's working-tree changes in one review, whatever the diff-view setting. */
  const onOpenAllChanges = useCallback(
    (kind: GitFileDiffKind) => {
      const cwd = gitCwdRef.current;
      const compareRef = loadCompareRef(cwd) ?? undefined;
      if (
        openSurfaceTabFromFleet(
          () =>
            newEditorWorkspaceTab(
              newChangesTab(
                cwd,
                undefined,
                kind,
                sidebarCwdRef.current,
                compareRef,
              ),
            ),
          cwd,
        )
      )
        return;
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === activeTabId
            ? openChangesTab(
                tab,
                gitCwdRef.current,
                undefined,
                kind,
                sidebarCwdRef.current,
                compareRef,
              )
            : tab,
        ),
      );
      setComposerFocused(false);
    },
    [activeTabId, openSurfaceTabFromFleet],
  );

  const onOpenCommit = useCallback(
    (commit: GitHistoryCommit, pin?: boolean) => {
      const cwd = gitCwdRef.current;
      if (
        openSurfaceTabFromFleet(
          () =>
            newEditorWorkspaceTab(
              newCommitTab(
                cwd,
                {
                  sha: commit.sha,
                  shortSha: commit.shortSha,
                  subject: commit.subject,
                },
                sidebarCwdRef.current,
              ),
            ),
          cwd,
        )
      )
        return;
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === activeTabId
            ? openCommitTab(
                tab,
                gitCwdRef.current,
                {
                  sha: commit.sha,
                  shortSha: commit.shortSha,
                  subject: commit.subject,
                },
                sidebarCwdRef.current,
                pin,
              )
            : tab,
        ),
      );
      setComposerFocused(false);
    },
    [activeTabId, openSurfaceTabFromFleet],
  );

  const onShowSourceControl = useCallback(() => {
    setSidebarTab("changes");
  }, []);

  const onToggleChanges = useCallback(() => {
    onShowSourceControl();
  }, [onShowSourceControl]);

  const onReorderTabs = useCallback(
    (ids: string[], movedId?: string) => {
      setTabs((prev) => {
        const visibleIds = new Set(ids);
        const visibleTabs = prev.filter((tab) => visibleIds.has(tab.id));
        if (movedId) {
          const reordered = applyGroupedReorder(
            visibleTabs,
            ids,
            movedId,
            projectOfTab,
          );
          return reordered ? mergeOrderedSubset(prev, reordered) : prev;
        }
        return mergeOrderedSubset(prev, orderByIds(visibleTabs, ids));
      });
    },
    [projectOfTab],
  );

  const onReorderFiles = useCallback((paneId: string, ids: string[]) => {
    setTabs((prev) =>
      prev.map((tab) => {
        const found = findSurfacePane(tab, paneId);
        if (!found) return tab;
        return withSurfacePanes(
          tab,
          found.kind,
          surfacePanes(tab, found.kind).map((pane) =>
            pane.id === paneId
              ? { ...pane, files: orderByIds(pane.files, ids) }
              : pane,
          ),
        );
      }),
    );
  }, []);

  const onMovePane = useCallback(
    (fromId: string, toId: string, edge: PaneEdge) => {
      const source = tabsRef.current.find((tab) =>
        leafIds(tab.layout).includes(fromId),
      );
      if (
        !source ||
        !canMoveWorkspacePane(source, fromId, toId, sessionsRef.current)
      )
        return;
      const nextTabs = tabsRef.current.map((tab) =>
        tab.id === source.id
          ? {
              ...tab,
              layout: movePane(tab.layout, fromId, toId, edge),
              focusedId: fromId,
            }
          : tab,
      );
      tabsRef.current = nextTabs;
      setTabs(nextTabs);
    },
    [],
  );

  const onDetachPane = useCallback(
    (paneId: string, targetTabId: string, position: "before" | "after") => {
      if (
        !canDetachWorkspacePane(
          tabsRef.current,
          paneId,
          targetTabId,
          sessionsRef.current,
        )
      )
        return;
      const result = applyDetachPaneToTab({
        tabs: tabsRef.current,
        sessions: sessionsRef.current,
        paneId,
        targetTabId,
        position,
      });
      if (!result) return;

      tabsRef.current = result.tabs;
      setTabs(result.tabs);
      setProjectTerminalFocused(false);
      activateTab(result.activeTabId, result.focusedId);
    },
    [activateTab],
  );

  const focusOpenSession = useCallback((sessionId: string) => {
    const tab = findOpenSessionTab(
      tabsRef.current,
      sessionsRef.current,
      sessionId,
    );
    if (!tab) return false;
    loadedSessionCache.current.delete(sessionId);
    setActiveTabId(tab.id);
    setTabs((prev) =>
      prev.map((entry) =>
        entry.id === tab.id ? { ...entry, focusedId: sessionId } : entry,
      ),
    );
    setComposerFocused(true);
    return true;
  }, []);

  // A workspace screenshot routes to the chat interacted with in the last
  // minute; with nothing recent it hands the capture to the quick composer.
  const captureInFlight = useRef(false);

  // Screenshots and AppSnap captures share one route: whichever chat the user
  // touched in the last minute wins, otherwise the quick composer adopts it.
  const routeCapturedImage = useCallback(
    async (captured: string) => {
      const routed = resolveScreenshotTarget(Date.now());
      if (
        routed.target === "session" &&
        sessionsRef.current.some(
          (entry) => entry.id === routed.sessionId && !entry.worktreeRemoved,
        )
      ) {
        touchSessionInteraction(routed.sessionId, "screenshot");
        pushPendingComposerAttachments(
          routed.sessionId,
          await attachmentsFromPaths([captured]),
        );
        focusOpenSession(routed.sessionId);
        return;
      }
      try {
        await invoke("quick_composer_stage_adopt", { path: captured });
        await invoke("quick_composer_open");
      } catch (error) {
        void message(String(error), { title: "VibeGrid", kind: "error" });
      }
    },
    [focusOpenSession],
  );

  const captureScreenshotIntoRoute = useCallback(async () => {
    let captured: string | null = null;
    try {
      captured = await invoke<string | null>("workspace_screenshot_capture");
    } catch (error) {
      void message(String(error), { title: "VibeGrid", kind: "error" });
      return;
    }
    if (!captured) return;
    await routeCapturedImage(captured);
  }, [routeCapturedImage]);
  const onCaptureScreenshot = useCallback(async () => {
    if (!IS_MAC) return;
    // One `screencapture -i` picker at a time, and never while a modal owns
    // the screen — the capture would land behind it and focus would jump.
    if (captureInFlight.current) return;
    if (peekQuitDialogRequest()) return;
    if (document.querySelector("[role='dialog'][aria-modal='true']")) return;
    captureInFlight.current = true;
    try {
      await captureScreenshotIntoRoute();
    } finally {
      captureInFlight.current = false;
    }
  }, [focusOpenSession]);

  const appSnap = useWorkspaceAppSnap({
    routeCapture: routeCapturedImage,
    notifyError: (error) =>
      void message(error, { title: "VibeGrid", kind: "error" }),
  });

  const replaceBlankPaneWithSession = useCallback((session: Session) => {
    const tab =
      tabsRef.current.find((entry) => entry.id === activeTabIdRef.current) ??
      tabsRef.current[0];
    if (!tab) return false;

    const paneId = isBlankSession(
      sessionsRef.current.find((entry) => entry.id === tab.focusedId),
    )
      ? tab.focusedId
      : leafIds(tab.layout).find((id) =>
          isBlankSession(sessionsRef.current.find((entry) => entry.id === id)),
        );
    if (!paneId || paneId === session.id) return false;
    const replaced = {
      ...tab,
      layout: replaceLeafId(tab.layout, paneId, session.id),
      focusedId: session.id,
    };
    if (
      !isFleetCompatibleTab(replaced, [
        ...sessionsRef.current.filter((entry) => entry.id !== paneId),
        session,
      ])
    )
      return false;

    lastPersisted.current.delete(paneId);
    {
      const blank = sessionsRef.current.find((entry) => entry.id === paneId);
      if (blank)
        void forgetHarnessSession(blank.harness, paneId).catch(() => undefined);
    }
    setSessions((prev) => {
      const next = prev.filter((entry) => entry.id !== paneId);
      return next.some((entry) => entry.id === session.id)
        ? next
        : [...next, session];
    });
    setTabs((prev) =>
      prev.map((entry) =>
        entry.id === tab.id
          ? {
              ...entry,
              layout: replaceLeafId(entry.layout, paneId, session.id),
              focusedId: session.id,
            }
          : entry,
      ),
    );
    setActiveTabId(tab.id);
    setComposerFocused(true);
    return true;
  }, []);

  const invalidateLoadedSession = useCallback((sessionId: string) => {
    openingSessionIds.current.delete(sessionId);
    loadedSessionCache.current.delete(sessionId);
    sessionLoads.current.delete(sessionId);
    sessionLoadEpochs.current.set(
      sessionId,
      (sessionLoadEpochs.current.get(sessionId) ?? 0) + 1,
    );
  }, []);

  const loadStoredSession = useCallback(
    (sessionId: string): Promise<Session | null> => {
      const cached = loadedSessionCache.current.get(sessionId);
      if (cached) {
        // The cache owns closed sessions only. Transfer this reference into
        // live state instead of retaining a stale duplicate while it changes.
        loadedSessionCache.current.delete(sessionId);
        return Promise.resolve(cached);
      }

      const pending = sessionLoads.current.get(sessionId);
      if (pending) return pending;

      const epoch = sessionLoadEpochs.current.get(sessionId) ?? 0;
      const loading = readSession(sessionId)
        .then((loaded) => {
          if (
            !loaded ||
            removingSessionIds.current.has(sessionId) ||
            (sessionLoadEpochs.current.get(sessionId) ?? 0) !== epoch
          ) {
            return null;
          }
          return loaded;
        })
        .catch(() => null);
      sessionLoads.current.set(sessionId, loading);
      void loading.then(() => {
        if (sessionLoads.current.get(sessionId) === loading) {
          sessionLoads.current.delete(sessionId);
        }
      });
      return loading;
    },
    [],
  );

  const ensureOpenSession = useCallback(
    async (sessionId: string): Promise<Session | null> => {
      const open = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      if (open) return open;

      openingSessionIds.current.add(sessionId);
      const restored = await loadStoredSession(sessionId);
      if (!restored || removingSessionIds.current.has(sessionId)) {
        openingSessionIds.current.delete(sessionId);
        void refreshHistory(sidebarCwd);
        return null;
      }
      loadedSessionCache.current.delete(sessionId);
      const appeared = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      if (appeared) return appeared;
      if (
        !restored.worktreeRemoved &&
        restored.providerSessionId &&
        isLiveHarness(restored.harness)
      ) {
        bindHarnessSession(
          restored.harness,
          restored.id,
          restored.providerSessionId,
          sessionWorkCwd(restored),
          restored.providerAccountId,
          restored.blocks,
        );
      }
      lastPersisted.current.set(restored.id, persistFingerprint(restored));
      if (!sessionsRef.current.some((session) => session.id === restored.id)) {
        const next = [...sessionsRef.current, restored];
        sessionsRef.current = next;
        setSessions(next);
        // Provider log reads (old shell labels, subagent trails, interjections)
        // must not sit between the hotkey and the saved conversation. Apply
        // them later only if this transcript has not advanced in the meantime.
        void repairSession(restored, { persist: false })
          .then((repaired) => {
            if (repaired.blocks === restored.blocks) return;
            updateSessionState(sessionsRef, setSessions, (current) => {
              let changed = false;
              const next = current.map((session) => {
                if (session.id !== restored.id) return session;
                const repairedSession = applySessionRepair(
                  session,
                  restored,
                  repaired,
                );
                changed ||= repairedSession !== session;
                return repairedSession;
              });
              return changed ? next : current;
            });
          })
          .catch(() => undefined);
      }
      return restored;
    },
    [loadStoredSession, refreshHistory, sidebarCwd],
  );

  const onPrefetchHistorySession = useCallback(
    (sessionId: string) => {
      if (
        removingSessionIds.current.has(sessionId) ||
        sessionsRef.current.some((session) => session.id === sessionId) ||
        loadedSessionCache.current.has(sessionId) ||
        sessionLoads.current.has(sessionId) ||
        activeSessionPrefetch.current
      ) {
        return;
      }
      const loading = loadStoredSession(sessionId);
      activeSessionPrefetch.current = loading;
      void loading.then((loaded) => {
        if (
          loaded &&
          !removingSessionIds.current.has(sessionId) &&
          !sessionsRef.current.some((session) => session.id === sessionId)
        ) {
          rememberLoadedSession(loadedSessionCache.current, loaded);
        }
        if (activeSessionPrefetch.current === loading) {
          activeSessionPrefetch.current = null;
        }
      });
    },
    [loadStoredSession],
  );

  const revealLinkedSessionUpdate = useCallback(
    (sessionId: string, update: LinkedSessionUpdate) => {
      const session = sessionsRef.current.find(
        (entry) => entry.id === sessionId,
      );
      if (!session?.linkedWorkItem) return;
      if (
        session.linkedWorkItemUpdateCard?.updatedAt === update.updatedAt &&
        session.linkedWorkItemUpdateCard.status !== "error"
      ) {
        return;
      }
      if (
        linkedWorkItemActivityFetches.current.get(sessionId) ===
        update.updatedAt
      ) {
        return;
      }
      const pending = pendingLinkedWorkItemUpdateCard(update);
      linkedWorkItemActivityFetches.current.set(sessionId, update.updatedAt);
      // A stale/error card should not remain visible while fresh details load.
      // The session itself is already open; this request stays fully detached
      // from the navigation path.
      setLinkedWorkItemUpdateCard(sessionId, (current) =>
        current?.updatedAt === update.updatedAt && current.status === "ready"
          ? current
          : undefined,
      );

      void githubWorkItemThread(
        session.cwd,
        session.linkedWorkItem.repo,
        session.linkedWorkItem.kind,
        session.linkedWorkItem.number,
        { force: true },
      ).then(
        (thread) => {
          if (
            linkedWorkItemActivityFetches.current.get(sessionId) !==
            pending.updatedAt
          ) {
            return;
          }
          linkedWorkItemActivityFetches.current.delete(sessionId);
          if (
            linkedSessionUpdatesRef.current.get(sessionId)?.updatedAt !==
            pending.updatedAt
          ) {
            return;
          }
          setLinkedWorkItemUpdateCard(sessionId, () =>
            completeLinkedWorkItemUpdateCard(pending, thread),
          );
        },
        () => {
          if (
            linkedWorkItemActivityFetches.current.get(sessionId) !==
            pending.updatedAt
          ) {
            return;
          }
          linkedWorkItemActivityFetches.current.delete(sessionId);
          if (
            linkedSessionUpdatesRef.current.get(sessionId)?.updatedAt !==
            pending.updatedAt
          ) {
            return;
          }
          setLinkedWorkItemUpdateCard(sessionId, () =>
            failLinkedWorkItemUpdateCard(pending),
          );
        },
      );
    },
    [setLinkedWorkItemUpdateCard],
  );

  const onAskInboxItem = useCallback(
    (item: InboxItem): Promise<string> => {
      const key = inboxAskKey(item);
      const pending = openingInboxSessions.current.get(key);
      if (pending) return pending;
      const opening = (async () => {
        let session = sessionsRef.current.find(
          (entry) => entry.inboxAsk?.key === key,
        );
        if (!session) {
          const candidate = item.projectPath || sidebarCwd;
          const cwd =
            candidate && candidate !== "~"
              ? candidate
              : await invoke<string>("default_cwd");
          const description =
            item.provider === "linear" || item.provider === "jira"
              ? await inboxTrackerDescription(item)
              : item.provider === "gitlab" &&
                  (item.kind === "issue" || item.kind === "pr")
                ? (
                    peekGitlabWorkItemDetails(
                      item.repo,
                      item.kind,
                      item.number,
                    ) ??
                    (await gitlabWorkItemDetails(
                      item.repo,
                      item.kind,
                      item.number,
                    ))
                  ).body
                : item.provider === "azuredevops" &&
                    (item.kind === "issue" || item.kind === "pr")
                  ? (
                      peekAzureDevOpsWorkItemDetails(
                        item.repo,
                        item.kind,
                        item.number,
                      ) ??
                      (await azureDevOpsWorkItemDetails(
                        item.repo,
                        item.kind,
                        item.number,
                      ))
                    ).body
                  : undefined;
          session = {
            ...newDefaultSession(cwd),
            title: `Ask · ${item.title}`,
            inboxAsk: {
              key,
              title: item.title,
              url: item.url,
              provider: item.provider,
              description,
            },
          };
          sessionsRef.current = [...sessionsRef.current, session];
          setSessions(sessionsRef.current);
        }
        return session.id;
      })();
      openingInboxSessions.current.set(key, opening);
      void opening.then(
        () => openingInboxSessions.current.delete(key),
        () => openingInboxSessions.current.delete(key),
      );
      return opening;
    },
    [sidebarCwd],
  );

  const onRestartInboxAsk = useCallback(
    async (item: InboxItem): Promise<string> => {
      const id = await onAskInboxItem(item);
      const current = sessionsRef.current.find((session) => session.id === id)!;
      removingSessionIds.current.add(id);
      try {
        await stopSessionForRemoval(id);
        const stopped =
          sessionsRef.current.find((session) => session.id === id) ?? current;
        await Promise.all(
          sessionChildHarnesses(stopped).map((harness) =>
            forgetHarnessSession(harness, id),
          ),
        );
        const imagePaths = stopped.blocks.flatMap((block) =>
          block.role === "image" && block.image ? [block.image.path] : [],
        );
        await deleteSession(id, imagePaths);
        const fresh = {
          ...newSession(
            stopped.harness,
            stopped.cwd,
            stopped.model,
            stopped.runtimeMode,
            stopped.modelSettings,
          ),
          title: stopped.title,
          inboxAsk: stopped.inboxAsk,
        };
        const next = sessionsRef.current.map((session) =>
          session.id === id ? fresh : session,
        );
        sessionsRef.current = next;
        setSessions(next);
        setInboxAskPortal((portal) =>
          portal?.sessionId === id
            ? { ...portal, sessionId: fresh.id }
            : portal,
        );
        return fresh.id;
      } finally {
        removingSessionIds.current.delete(id);
      }
    },
    [onAskInboxItem, stopSessionForRemoval],
  );

  useEffect(() => {
    if (!inboxAskPortal || !inboxViewOpen) return;
    setComposerFocused(true);
  }, [inboxAskPortal, inboxViewOpen]);

  /** The last Mono opened, which the shortcut brings back. */
  const lastMonoIdRef = useRef<string | undefined>(undefined);

  /** A Mono's conversation is a view over the existing workspace tabs. */
  const onOpenMono = useCallback(
    async (monoId: string) => {
      setMonoActivity(null);
      workspaceNavigation.cancel();
      const request = ++monoViewRequest.current;
      lastMonoIdRef.current = monoId;
      const session = await ensureVibeSession(monoId, {
        home: homeDir,
        load: ensureOpenSession,
        create: (path) => newDefaultSession(path),
        add: (created) => {
          sessionsRef.current = [...sessionsRef.current, created];
          setSessions(sessionsRef.current);
        },
      });
      if (!session || request !== monoViewRequest.current) return;
      // What the last Mono had open over its overview is its own; another
      // Mono opens on its list.
      if (monoViewIdRef.current !== session.id) {
        setMonoShownSession(null);
        setMonoShownSessionFocused(false);
        setMonoOverviewDocument(null);
      }
      monoViewIdRef.current = session.id;
      saveOpenVibe(monoId);
      // App views close with the Mono's arrival, not before the await, so
      // the workspace tab never shows between them.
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
      setMonoViewId(session.id);
      setProjectTerminalFocused(false);
      setComposerFocused(true);
      setComposerFocusToken((token) => token + 1);
    },
    [ensureOpenSession, workspaceNavigation.cancel],
  );

  // A Mono open when the app last closed opens again; a moved window keeps
  // what it carried.
  const reopenedMono = useRef(false);
  useEffect(() => {
    if (reopenedMono.current) return;
    reopenedMono.current = true;
    if (windowTransfer || !monosEnabled) return;
    const monoId = loadOpenVibe();
    if (monoId && findVibe(monoId)) void onOpenMono(monoId);
    else if (monoId) saveOpenVibe(undefined);
  }, [monosEnabled, onOpenMono, windowTransfer]);

  /** The shortcut opens the last Mono, or the first on the rail. */
  const onToggleMono = useCallback(() => {
    if (monoViewIdRef.current) {
      closeMonoView();
      setComposerFocused(true);
      return;
    }
    if (!monosEnabled) return;
    const last = lastMonoIdRef.current;
    const monoId =
      (last && findVibe(last) ? last : undefined) ?? listVibes()[0]?.id;
    if (monoId) void onOpenMono(monoId);
  }, [closeMonoView, monosEnabled, onOpenMono]);

  /** A new Mono opens straight away, ready to be told what it works on. */
  const onCreateMono = useCallback(
    (projects?: readonly string[]) => {
      const monoId = createVibe(projects).id;
      setMonoSettingsFor(monoId);
      void onOpenMono(monoId);
    },
    [onOpenMono],
  );

  const onResetMono = useCallback(
    async (sessionId: string): Promise<void> => {
      const current = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      if (!current || !isVibeSession(sessionId))
        throw new Error("This Vibe's conversation is no longer available.");
      if (removingSessionIds.current.has(sessionId))
        throw new Error("This conversation is already being reset.");

      removingSessionIds.current.add(sessionId);
      pendingPersist.current.delete(sessionId);
      invalidateLoadedSession(sessionId);
      try {
        await resetVibeSession(current, {
          stop: async (id) => {
            const latest = (await stopSessionForRemoval(id)) ?? current;
            const stopped = {
              ...stopStreaming(latest),
              queueStatus: "paused" as const,
            };
            sessionsRef.current = sessionsRef.current.map((session) =>
              session.id === id ? stopped : session,
            );
            setSessions(sessionsRef.current);
            return stopped;
          },
          remove: async (stopped) => {
            await Promise.all(
              sessionChildHarnesses(stopped).map((harness) =>
                forgetHarnessSession(harness, sessionId),
              ),
            );
            await flushSessionCheckpoint(sessionId);
            const imagePaths = stopped.blocks.flatMap((block) =>
              block.role === "image" && block.image ? [block.image.path] : [],
            );
            await orchestrator.deleteSession(sessionId, () =>
              deleteSession(sessionId, imagePaths),
            );
          },
          replace: (fresh) => {
            pendingPersist.current.delete(sessionId);
            lastPersisted.current.delete(sessionId);
            lastPersistedUserBlock.current.delete(sessionId);
            lastBoundProvider.current.delete(sessionId);
            invalidateLoadedSession(sessionId);
            sessionsRef.current = sessionsRef.current.map((session) =>
              session.id === sessionId ? fresh : session,
            );
            setSessions(sessionsRef.current);
            setHistory((history) =>
              history.filter((entry) => entry.id !== sessionId),
            );
            setStoredLinkedSessions((history) =>
              history.filter((entry) => entry.id !== sessionId),
            );
            if (monoViewIdRef.current === sessionId) {
              monoViewRequest.current += 1;
              monoViewIdRef.current = fresh.id;
              setMonoViewId(fresh.id);
              setComposerFocused(true);
              setComposerFocusToken((token) => token + 1);
            }
          },
        });
      } finally {
        removingSessionIds.current.delete(sessionId);
      }
    },
    [invalidateLoadedSession, stopSessionForRemoval],
  );

  const onSelectHistorySession = useCallback(
    async (sessionId: string) => {
      const navigationEpoch = ++sessionNavigationEpoch.current;
      workspaceNavigation.cancel();
      let session = await ensureOpenSession(sessionId);
      if (navigationEpoch !== sessionNavigationEpoch.current) return;
      if (!session || session.inboxAsk) return;
      const mono = vibeForSession(session.id);
      if (mono) {
        await onOpenMono(mono.id);
        return;
      }
      const parentId =
        session.orchestrationLeadId ??
        orchestrator.forSession(sessionId)?.leadId;
      if (parentId && parentId !== sessionId) {
        setInspectedWorkerId(sessionId);
        session = await ensureOpenSession(parentId);
        if (navigationEpoch !== sessionNavigationEpoch.current) return;
        if (!session) return;
      }
      setHubsViewOpen(false);
      setSearchViewOpen(false);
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
      if (!isOwnChatWorkspace(session.cwd, session.id) && looksLikeProject(session.cwd))
        setProjectCwd(normalizeProjectPath(session.cwd));
      const linkedUpdate = linkedSessionUpdatesRef.current.get(session.id);
      if (focusOpenSession(session.id)) {
        if (linkedUpdate) revealLinkedSessionUpdate(session.id, linkedUpdate);
        return;
      }
      if (replaceBlankPaneWithSession(session)) {
        if (linkedUpdate) revealLinkedSessionUpdate(session.id, linkedUpdate);
        return;
      }
      const tab = newTab(session.id);
      appendTab(tab, session.cwd);
      setActiveTabId(tab.id);
      setComposerFocused(true);
      if (linkedUpdate) revealLinkedSessionUpdate(session.id, linkedUpdate);
    },
    [
      appendTab,
      ensureOpenSession,
      onOpenMono,
      focusOpenSession,
      replaceBlankPaneWithSession,
      revealLinkedSessionUpdate,
    ],
  );

  const onOpenMonoLaunchedSession = useCallback(
    async (sessionId: string) => {
      const session = await ensureOpenSession(sessionId);
      if (!session) throw new Error("This session is no longer available.");
      closeMonoView();
      await onSelectHistorySession(sessionId);
    },
    [ensureOpenSession, closeMonoView, setSidebarTab, onSelectHistorySession],
  );

  // A launched session opens over the overview, where it can be followed,
  // answered or stopped without leaving the chat. Back lands on every session
  // the Mono started; opening the one already shown hides it again.
  const showMonoLaunchedSession = useCallback(
    async (monoSessionId: string, launchedId: string) => {
      if (shownMonoSessionIdRef.current === launchedId) {
        setMonoShownSession(null);
        return;
      }
      // Load it first, then switch in one step: the overview goes straight
      // from what it shows to this session, never through the list.
      const session = await ensureOpenSession(launchedId).catch(() => null);
      if (monoViewIdRef.current !== monoSessionId) return;
      setMonoOverviewTab("sessions");
      setMonoOverviewDocument(null);
      setMonoOverviewOpen(true);
      // One that is gone leaves the sessions list open, which says so.
      if (!session) {
        setMonoShownSession(null);
        return;
      }
      setMonoShownSession(launchedId);
      setMonoShownSessionFocused(true);
      setProjectTerminalFocused(false);
      setComposerFocused(true);
    },
    [ensureOpenSession],
  );
  const onOpenMonoSession = useCallback(
    (
      monoSessionId: string,
      _turnId: string,
      _blocks: Block[],
      launchedId: string,
    ) => showMonoLaunchedSession(monoSessionId, launchedId),
    [showMonoLaunchedSession],
  );

  const openReminderSession = useCallback(
    async (sessionId: string) => {
      const session = await ensureOpenSession(sessionId);
      if (!session)
        throw new Error("This conversation is no longer available.");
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
      setSettingsOpen(false);
      setFilePickerOpen(false);
      setProjectCwd(session.cwd);
      setRecents(rememberProject(session.cwd));
      await onSelectHistorySession(sessionId);
    },
    [ensureOpenSession, onSelectHistorySession],
  );

  const ensureReminderSessionsSaved = useCallback(
    async (ids: readonly string[]) => {
      for (const id of ids) {
        const session = sessionsRef.current.find(
          (session) => session.id === id,
        );
        if (session && !(await upsertSession(session))) {
          throw new Error(
            "Send a message in this conversation before setting a reminder.",
          );
        }
      }
    },
    [],
  );

  const sessionReminders = useSessionReminders(
    openReminderSession,
    ensureReminderSessionsSaved,
    sessions
      .filter((session) => !session.inboxAsk)
      .map((session) => session.id),
  );

  // A due reminder is acknowledged when its session is open: switching to it,
  // or the reminder arriving while it is already on screen. Startup is not a
  // visit, so a restored session keeps its reminder until the user acts.
  const acknowledgedReminderSessionRef = useRef<string | null>(null);
  const activeDueReminder = sessionReminders.reminders.find(
    (reminder) =>
      reminder.sessionId === activeSessionId && reminder.dueAt <= Date.now(),
  );
  const activeDueReminderKey = activeDueReminder
    ? `${activeDueReminder.sessionId}:${activeDueReminder.dueAt}`
    : null;
  useEffect(() => {
    if (!activeSessionId) return;
    if (acknowledgedReminderSessionRef.current === null) {
      acknowledgedReminderSessionRef.current = activeSessionId;
      return;
    }
    if (
      acknowledgedReminderSessionRef.current === activeSessionId &&
      !activeDueReminderKey
    ) {
      return;
    }
    acknowledgedReminderSessionRef.current = activeSessionId;
    void sessionReminders.dismissDue(activeSessionId);
  }, [activeSessionId, activeDueReminderKey, sessionReminders.dismissDue]);

  const dismissNoticesForContinuedSession = useCallback(
    (sessionId: string) => {
      void sessionReminders.dismissDue(sessionId);
      const updatedAt = sessionsRef.current.find(
        (session) => session.id === sessionId,
      )?.linkedWorkItemUpdateCard?.updatedAt;
      if (updatedAt == null) return;
      markLinkedSessionUpdateSeen(sessionId, updatedAt);
      setLinkedWorkItemUpdateCard(sessionId, (card) =>
        card?.updatedAt === updatedAt ? undefined : card,
      );
    },
    [sessionReminders.dismissDue, setLinkedWorkItemUpdateCard],
  );

  const onPlaceSessionOnPane = useCallback(
    async (sessionId: string, targetId: string, edge: PaneEdge) => {
      if (
        !canPlaceWorkspaceSession(
          tabsRef.current,
          sessionsRef.current,
          sessionId,
          targetId,
        )
      )
        return;
      const targetTab = tabsRef.current.find((tab) =>
        leafIds(tab.layout).includes(targetId),
      );
      if (!targetTab) return;

      const alreadyHere = leafIds(targetTab.layout).includes(sessionId);
      if (!alreadyHere) {
        const session = await ensureOpenSession(sessionId);
        if (!session) return;
      }

      const tab = tabsRef.current.find((entry) => entry.id === targetTab.id);
      if (!tab || !leafIds(tab.layout).includes(targetId)) return;

      const replaceTarget =
        !leafIds(tab.layout).includes(sessionId) &&
        isBlankSession(
          sessionsRef.current.find((entry) => entry.id === targetId),
        );

      if (replaceTarget) {
        lastPersisted.current.delete(targetId);
        const blank = sessionsRef.current.find(
          (entry) => entry.id === targetId,
        );
        if (blank)
          void forgetHarnessSession(blank.harness, targetId).catch(
            () => undefined,
          );
      }

      const result = applyPlaceSessionOnPane({
        tabs: tabsRef.current,
        sessions: sessionsRef.current,
        sessionId,
        targetId,
        edge,
        replaceTarget,
        scope: tabCloseScope,
        createReplacement: (seed) =>
          newDefaultSession(
            seed?.cwd ?? projectCwdRef.current,
            seed?.runtimeMode,
          ),
      });
      if (!result) return;

      sessionsRef.current = result.sessions;
      tabsRef.current = result.tabs;
      setSessions(result.sessions);
      setTabs(result.tabs);
      setActiveTabId(result.activeTabId);
      setProjectTerminalFocused(false);
      setComposerFocused(true);
    },
    [ensureOpenSession, tabCloseScope],
  );

  const onPlaceTabOnPane = useCallback(
    (sourceTabId: string, targetId: string, edge: PaneEdge) => {
      if (
        !canPlaceWorkspaceTab(
          tabsRef.current,
          sessionsRef.current,
          sourceTabId,
          targetId,
        )
      )
        return;
      const targetTab = tabsRef.current.find((tab) =>
        leafIds(tab.layout).includes(targetId),
      );
      if (!targetTab) return;

      const blankTarget = sessionsRef.current.find(
        (session) => session.id === targetId && isBlankSession(session),
      );
      const result = applyPlaceTabOnPane({
        tabs: tabsRef.current,
        sessions: sessionsRef.current,
        sourceTabId,
        targetId,
        edge,
        replaceTarget: blankTarget != null,
      });
      if (!result) return;

      if (blankTarget) {
        lastPersisted.current.delete(blankTarget.id);
        void forgetHarnessSession(blankTarget.harness, blankTarget.id).catch(
          () => undefined,
        );
      }
      sessionsRef.current = result.sessions;
      tabsRef.current = result.tabs;
      setSessions(result.sessions);
      setTabs(result.tabs);
      setActiveTabId(result.activeTabId);
      setProjectTerminalFocused(false);
      setComposerFocused(
        result.sessions.some((session) => session.id === result.focusedId),
      );
    },
    [],
  );

  const onRenameHistorySession = useCallback(
    async (sessionId: string, displayTitle: string) => {
      const trimmed = displayTitle.trim();
      if (!trimmed) return;
      invalidateLoadedSession(sessionId);

      const open = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      if (open) {
        const title = formatSessionTitle(open.harness, trimmed);
        const updated = { ...open, title };
        setSessions((prev) =>
          prev.map((session) => (session.id === sessionId ? updated : session)),
        );
        loadedSessionCache.current.delete(sessionId);
        persistSession(updated);
      } else {
        const restored = await getSession(sessionId).catch(() => null);
        if (!restored) {
          void refreshHistory(sidebarCwd);
          return;
        }
        const updated = {
          ...restored,
          title: formatSessionTitle(restored.harness, trimmed),
        };
        const saved = await upsertSession(updated).catch(() => null);
        if (saved) {
          rememberLoadedSession(loadedSessionCache.current, updated);
          lastPersisted.current.set(sessionId, persistFingerprint(updated));
        }
      }
      void refreshHistory(sidebarCwd);
    },
    [invalidateLoadedSession, persistSession, refreshHistory, sidebarCwd],
  );

  const checkOpenWorktreeFiles = useCallback((path: string) => {
    assertWorktreeFilesClosed(path, [
      ...filesInWorkspaceTabs(tabsRef.current),
      ...projectTerminalsRef.current.flatMap((dock) => dock.pane.files),
    ]);
  }, []);

  const onCheckWorktreeRemoval = useCallback(
    async (cwd: string, path: string, force: boolean) => {
      checkOpenWorktreeFiles(path);
      await checkWorktreeRemoval(cwd, path, force);
      // Re-read UI state after the native check, before deleting sessions.
      checkOpenWorktreeFiles(path);
    },
    [checkOpenWorktreeFiles],
  );

  const onRemoveWorktree = useCallback(
    async (cwd: string, path: string, force: boolean, keepSessions = false) => {
      if (removingWorktreePaths.current.has(path)) {
        throw new Error("This worktree is already being deleted.");
      }
      removingWorktreePaths.current.add(path);
      const lockedIds = new Set<string>();
      const forgottenIds = new Set<string>();
      try {
        if (
          [...switchingWorktrees.current.values()].some((target) =>
            isEqualOrInside(target, path),
          )
        ) {
          throw new Error(
            "A session is selecting this worktree. Try deleting it again once selection finishes.",
          );
        }
        await onCheckWorktreeRemoval(cwd, path, force);
        const listed = await listWorktrees(cwd);
        const tree = listed.worktrees.find(
          (entry) => pathKey(entry.path) === pathKey(path),
        );
        if (!tree) throw new Error("This worktree is no longer available.");
        const ids = worktreeSessionIds(tree, sessionsRef.current);
        if (!keepSessions && ids.length) {
          throw new Error(
            "Move or delete the sessions using this worktree first.",
          );
        }
        if (
          ids.some(
            (id) =>
              removingSessionIds.current.has(id) ||
              switchingWorktrees.current.has(id),
          )
        ) {
          throw new Error(
            "Wait for these sessions to finish changing before deleting the worktree.",
          );
        }
        for (const id of ids) {
          removingSessionIds.current.add(id);
          lockedIds.add(id);
          pendingPersist.current.delete(id);
          invalidateLoadedSession(id);
        }
        for (const id of ids) {
          await stopSessionForRemoval(id);
          const session = sessionsRef.current.find((entry) => entry.id === id);
          if (!session) continue;
          await flushSessionCheckpoint(id);
          forgottenIds.add(id);
          for (const harness of sessionChildHarnesses(session)) {
            await forgetHarnessSession(harness, id).catch(() => undefined);
          }
          const latest = sessionsRef.current.find((entry) => entry.id === id);
          if (!latest) continue;
          const stopped = {
            ...stopStreaming(latest),
            busy: false,
            queueStatus: "paused" as const,
            pendingQuestion: undefined,
          };
          sessionsRef.current = sessionsRef.current.map((entry) =>
            entry.id === id ? stopped : entry,
          );
          setSessions(sessionsRef.current);
          if (shouldPersistSession(stopped)) await upsertSession(stopped);
        }
        await flushSessionWrites();
        checkOpenWorktreeFiles(path);
        const removed = await removeWorktree(cwd, path, force, keepSessions);
        const affected = new Set([...ids, ...removed.sessionIds]);
        if (isEqualOrInside(projectCwdRef.current, path)) {
          setProjectCwd(removed.projectCwd);
          setRecents(rememberProject(removed.projectCwd));
        }
        for (const id of affected) {
          invalidateLoadedSession(id);
          pendingPersist.current.delete(id);
          lastPersisted.current.delete(id);
        }
        sessionsRef.current = sessionsRef.current.map((session) =>
          affected.has(session.id)
            ? detachSessionWorktree(session, removed.projectCwd, path)
            : session,
        );
        setSessions(sessionsRef.current);
        const patchSummary = (entry: SessionSummary) =>
          affected.has(entry.id)
            ? detachSessionWorktree(entry, removed.projectCwd, path)
            : entry;
        setHistory((current) => current.map(patchSummary));
        setStoredLinkedSessions((current) => current.map(patchSummary));
        for (const id of affected) notifyReviewChanged(id);
      } catch (error) {
        // Removal may fail after idle agent processes were stopped. Rebind
        // their saved threads so the unchanged working copy can still resume.
        const kept = sessionsRef.current.filter(
          (session) => forgottenIds.has(session.id) && !session.worktreeRemoved,
        );
        bindResumedSessions(kept);
        for (const session of kept) {
          const pending = session.pendingSwitch;
          if (pending?.fromProviderSessionId) {
            bindHarnessSession(
              pending.from,
              session.id,
              pending.fromProviderSessionId,
              sessionWorkCwd(session),
              pending.fromProviderAccountId,
              session.blocks,
            );
          }
        }
        throw error;
      } finally {
        removingWorktreePaths.current.delete(path);
        for (const id of lockedIds) removingSessionIds.current.delete(id);
      }
    },
    [
      checkOpenWorktreeFiles,
      invalidateLoadedSession,
      onCheckWorktreeRemoval,
      stopSessionForRemoval,
    ],
  );

  const onRemoveHistorySession = useCallback(
    async (
      sessionId: string,
      mode: "archive" | "delete",
      skipDeleteConfirm = false,
      origin: "ui" | "cli" = "ui",
    ): Promise<boolean> => {
      if (
        removingSessionIds.current.has(sessionId) ||
        switchingWorktrees.current.has(sessionId) ||
        removalConfirmationPending.current
      )
        return false;
      const open = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      const summary = history.find((entry) => entry.id === sessionId);
      const seed = open ?? summary;
      const label = seed
        ? sessionDisplayTitle(seed.title, seed.harness)
        : "this session";
      removingSessionIds.current.add(sessionId);
      forgetSessionInteraction(sessionId);
      let deleteWorktreePath: string | undefined;
      if (!skipDeleteConfirm) {
        removalConfirmationPending.current = true;
        let unusedWorktree: string | undefined;
        if (seed?.worktreeCwd) {
          try {
            const { worktrees } = await listWorktrees(seed.cwd);
            unusedWorktree = unusedWorktreeFor(
              worktrees,
              seed.worktreeCwd,
              sessionId,
              sessionsRef.current,
            );
          } catch {
            // A failed lookup must never offer filesystem cleanup.
          }
        }
        if (!unusedWorktree) {
          removalConfirmationPending.current = false;
        } else {
          const choice = await new Promise<SessionRemovalChoice>((resolve) => {
            setSessionRemovalDialog({
              mode,
              title: label,
              unusedWorktree,
              resolve,
            });
          });
          removalConfirmationPending.current = false;
          if (!choice.confirmed) {
            removingSessionIds.current.delete(sessionId);
            return false;
          }
          if (choice.deleteWorktree) deleteWorktreePath = unusedWorktree;
        }
      }
      invalidateLoadedSession(sessionId);
      pendingPersist.current.delete(sessionId);
      try {
        const remover = createSessionRemover({
          mode,
          preserveOpenFiles: origin === "cli",
          scope: tabCloseScope,
          replacement: {
            harness: seed?.harness ?? "cursor",
            cwd: seed?.cwd ?? sidebarCwd,
            model: seed?.model,
            runtimeMode: seed?.runtimeMode,
            modelSettings: open?.modelSettings,
          },
          workspace: {
            snapshot: () => ({
              tabs: tabsRef.current,
              sessions: sessionsRef.current,
              activeTabId: activeTabIdRef.current,
              dirtyFiles: dirtyFilesRef.current,
            }),
            apply: (change) => {
              if (change.type === "stopped") {
                const next = sessionsRef.current.map((session) =>
                  session.id === sessionId ? change.session : session,
                );
                sessionsRef.current = next;
                setSessions(next);
                return;
              }

              if (change.type === "orchestrationReleased") {
                const released = sessionsRef.current.map((session) =>
                  releaseOrchestrationWorker(session, change.leadId),
                );
                sessionsRef.current = released;
                setSessions(released);
                for (const [id, cached] of loadedSessionCache.current) {
                  if (
                    releaseOrchestrationWorker(cached, change.leadId) !== cached
                  )
                    invalidateLoadedSession(id);
                }
                // Pending reads may still carry the deleted lead's ownership.
                for (const id of sessionLoads.current.keys()) {
                  invalidateLoadedSession(id);
                }
                for (const [id, pending] of pendingPersist.current) {
                  pendingPersist.current.set(
                    id,
                    releaseOrchestrationWorker(pending, change.leadId),
                  );
                }
                const releaseSummary = (entry: SessionSummary) =>
                  entry.orchestrationLeadId === change.leadId
                    ? { ...entry, orchestrationLeadId: undefined }
                    : entry;
                setHistory((current) => current.map(releaseSummary));
                setStoredLinkedSessions((current) =>
                  current.map(releaseSummary),
                );
                return;
              }

              const { removal } = change;
              lastPersisted.current.delete(sessionId);
              pendingPersist.current.delete(sessionId);
              const closingFiles = filesInWorkspaceTabs(removal.closedTabs);
              setDirtyFiles((current) => {
                const next = new Set(current);
                for (const file of closingFiles) next.delete(file.id);
                return next;
              });
              sessionsRef.current = removal.sessions;
              tabsRef.current = removal.tabs;
              setSessions(removal.sessions);
              setTabs(removal.tabs);
              if (removal.activeTabId !== activeTabIdRef.current) {
                activateTab(removal.activeTabId);
              }
              const activeTab = removal.tabs.find(
                (tab) => tab.id === removal.activeTabId,
              );
              setComposerFocused(
                removal.sessions.some(
                  (session) => session.id === activeTab?.focusedId,
                ),
              );
              if (change.mode === "archive") {
                if (change.session && shouldPersistSession(change.session)) {
                  rememberLoadedSession(
                    loadedSessionCache.current,
                    change.session,
                  );
                }
                const archived =
                  change.savedSummary ??
                  summary ??
                  (change.session && summaryFromSession(change.session));
                if (archived) {
                  setHistory((current) =>
                    mergeHistorySummary(current, {
                      ...archived,
                      archived: true,
                    }),
                  );
                }
              } else {
                setHistory((current) =>
                  current.filter((entry) => entry.id !== sessionId),
                );
                void refreshHistory(sidebarCwd);
              }
            },
          },
          confirm: async (closedTabs, removalMode) => {
            if (origin === "cli") return true;
            const files = filesInWorkspaceTabs(closedTabs);
            const unsaved = files.some(
              (file) =>
                isFilesystemTab(file) && dirtyFilesRef.current.has(file.id),
            );
            if (
              unsaved &&
              !(await confirmDiscardUnsaved(
                `${removalMode === "archive" ? "Archive" : "Delete"} this conversation with unsaved files?`,
              ))
            )
              return false;
            return true;
          },
          stop: stopSessionForRemoval,
        });
        const removed = await remover.remove(sessionId);
        if (removed && deleteWorktreePath && seed) {
          try {
            // An archived record still references its worktree, so it is
            // detached rather than treated as a blocker.
            await onRemoveWorktree(
              seed.cwd,
              deleteWorktreePath,
              false,
              mode === "archive",
            );
          } catch (error) {
            void message(
              `The session was ${mode === "archive" ? "archived" : "deleted"}. Its worktree was kept.\n\n${String(error)}\n\nYou can manage it in Settings → Worktrees.`,
              { title: "VibeGrid", kind: "warning" },
            );
          }
        }
        return removed;
      } catch (error) {
        if (origin === "cli") throw error;
        const detail = error instanceof Error ? error.message : String(error);
        void message(`Could not ${mode} this conversation.\n\n${detail}`, {
          title: "VibeGrid",
          kind: "error",
        });
        return false;
      } finally {
        removingSessionIds.current.delete(sessionId);
      }
    },
    [
      activateTab,
      history,
      invalidateLoadedSession,
      refreshHistory,
      sidebarCwd,
      stopSessionForRemoval,
      tabCloseScope,
      onRemoveWorktree,
    ],
  );

  const onArchiveHistorySession = useCallback(
    async (sessionId: string, archived: boolean) => {
      if (archived) return onRemoveHistorySession(sessionId, "archive");
      if (removingSessionIds.current.has(sessionId)) return false;
      try {
        await setSessionArchived(sessionId, false);
        setHistory((current) =>
          current.map((entry) =>
            entry.id === sessionId ? { ...entry, archived: false } : entry,
          ),
        );
        return true;
      } catch (error) {
        void message(
          `Could not unarchive this conversation.\n\n${String(error)}`,
          {
            title: "VibeGrid",
            kind: "error",
          },
        );
        return false;
      }
    },
    [onRemoveHistorySession],
  );

  const onExportHistorySession = useCallback(async (sessionId: string) => {
    const live = sessionsRef.current.find(
      (session) => session.id === sessionId,
    );
    const session = live ?? (await readSession(sessionId).catch(() => null));
    if (!session) {
      void message("Could not read this conversation to export it.", {
        title: "VibeGrid",
        kind: "error",
      });
      return;
    }
    const blocked = sessionExportBlockedReason(session);
    if (blocked) {
      void message(blocked, { title: "VibeGrid", kind: "warning" });
      return;
    }
    try {
      await saveTextFile({
        defaultPath: sessionExportFileName(session),
        content: sessionExportMarkdown(session),
        filters: [{ name: "Markdown", extensions: ["md"] }],
      });
    } catch (error) {
      void message(`Could not export this conversation.\n\n${String(error)}`, {
        title: "VibeGrid",
        kind: "error",
      });
    }
  }, []);
  return { onVisitForward, onActivate, onFocusPane, onOpenDiff, onOpenMonoDiff, onCommitMonoChanges, onOpenWorkingTreeDiff, onOpenAllChanges, onOpenCommit, onToggleChanges, onReorderTabs, onReorderFiles, onMovePane, onDetachPane, focusOpenSession, onCaptureScreenshot, appSnap, invalidateLoadedSession, ensureOpenSession, onPrefetchHistorySession, revealLinkedSessionUpdate, onAskInboxItem, onRestartInboxAsk, lastMonoIdRef, onOpenMono, onToggleMono, onCreateMono, onResetMono, onSelectHistorySession, onOpenMonoLaunchedSession, showMonoLaunchedSession, onOpenMonoSession, sessionReminders, dismissNoticesForContinuedSession, onPlaceSessionOnPane, onPlaceTabOnPane, onRenameHistorySession, checkOpenWorktreeFiles, onCheckWorktreeRemoval, onRemoveWorktree, onRemoveHistorySession, onArchiveHistorySession, onExportHistorySession };
}

export type useWorkspaceFilesOutput = ReturnType<typeof useWorkspaceFiles>;
