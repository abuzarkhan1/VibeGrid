import { sessionConversationPage } from "../../features/agent-app/model/sessionConversation";
import { useExternalWorkspace } from "../../features/external/hooks/useExternalWorkspace";
import { hasMobileAttachments, mobileAttachments } from "../../features/external/model/mobileAttachments";
import { applyMobileChoice, mobileWorkspaceChoice, mobileChoice, mobileNewSession, mobileProjectId, mobileQuestionReply } from "../../features/external/model/mobileWorkspace";
import { readVibeConversation } from "../../features/vibes/model/vibeConversation";
import { dismissQueuedVibeSessionCompletion, vibeSessionCompletionResult } from "../../features/vibes/model/vibeSessionCompletion";
import { updateSessionState } from "../model/sessionState";
import { handleAgentApp, canAccessAgentAppProject, type AppSessionListing } from "../../features/agent-app/model/agentApp";
import { submitWithSettlement } from "../model/managedSubmission";
import type { SubmissionAcceptance } from "../model/submissionAcceptance";
import { invoke } from "@tauri-apps/api/core";
import { orchestrationCheckoutCwd, orchestrationProjectCwd, orchestrator, workspaceIdentity, type ControlOutcome } from "../../features/orchestration/model/orchestration";
import { modelsFor, mergeModelSettings, resolveModel } from "../../features/sessions/model/models";
import { isHarnessAvailable } from "../../integrations/harness/core/availability";
import { removeFleetTerminals, terminalFileIds } from "../../features/fleet/model/fleetGrid";
import { abortFleet, fleetGroupsForPanes, getFleet } from "../../features/fleet/model/fleetLaunch";
import { forgetTerminalAgentSession, type TerminalAgentSession } from "../../features/fleet/model/terminalAgentSessions";
import { attachOrchestrationWorkers, consolidateOrchestrationTabs, prepareOrchestrationWorkerDetails } from "../../features/orchestration/model/orchestrationWorkspace";
import type { OrchestrationWorkerDetail } from "../../features/orchestration/ui/OrchestrationActions";
import { flushSync } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { recordVibeSpawnedSession } from "../../features/vibes/model/vibeSpawnedSessions";
import { groupMonoTurns } from "../../features/sessions/model/transcriptActivity";
import type { ColdResumeChoice } from "../../features/sessions/ui/ColdResumeDialog";
import { clearComposerDraft } from "../../features/sessions/model/draftCache";
import { applyColdResumeChoice } from "../model/coldResume";
import { autoCompactionKey, claimAutoCompaction, decideCompactionRoute, runCompaction, type CompactionDeps } from "../model/compaction";
import { createOrchestrationWorktree, createWorktree, detachSessionWorktree, listWorktrees, orchestrationWorktreeBranchName, removeOrchestrationBranch, removeOrchestrationWorktree } from "../../features/source-control/model/worktrees";
import { stopSavedPty } from "../../platform/tauri/pty";
import { unlistenQuietly } from "../../platform/tauri/events";
import { homeDir, notifyGitChanged } from "../../platform/tauri/fs";
import { leafIds, newEditorWorkspaceTab, newTerminalFile, newTerminalWorkspaceTab, newAgentTab, openEditorTab } from "../../features/workspace/model/layout";
import { applyHarnessEvent, appendSteerUser, bindHarnessSession, cancelHarnessTurn, canCompactHarnessContext, canSteerHarness, compactHarnessContext, forgetHarnessSession, isLiveHarness, respondHarnessApproval, respondHarnessQuestion, keepHarnessQuestionOpen, runHarnessTextPrompt, steerHarnessTurn, stopHarnessSession, stopStreaming, pickTextHarness, type ApprovalDecision, type UserQuestionReply } from "../../integrations/harness";
import { buildDeterministicHandoff, completeHandoff, isPreparingHandoff, sessionChildHarnesses } from "../../features/sessions/model/handoff";
import { normalizeBackgroundTasks } from "../../features/sessions/model/backgroundTasks";
import { stopSessionBackgroundTask } from "../../features/sessions/model/backgroundTaskStop";
import { stopBackgroundTask } from "../../integrations/harness/providers/claude/claude";
import { finishSessionTurn, applySessionCheckpoint, forgetSessionCheckpoint, flushSessionCheckpoint, notifyReviewChanged, sessionCheckpointCleanupSafe } from "../../features/sessions/model/checkpoint";
import { nudgeWatchedFiles } from "../../features/files/model/fileWatch";
import { pathKey } from "../../shared/lib/paths";
import { loadRecents, loadPinnedProjects, sameProjectPath } from "../../features/projects/model/recents";
import { planWorkspaceTabClose, workspaceTabCwd } from "../../features/workspace/model/workspaceTabGroups";
import { selectedProviderAccountId, supportsProviderAccounts } from "../../features/providers/model/providerAccounts";
import { DEFAULT_RUNTIME_MODE, HARNESSES, HARNESS_LABEL, hasPendingApproval, newDefaultSession, newSession, sessionDraftBlock, sessionWorkCwd, type MonoSpawnedSession } from "../../features/sessions/model/session";
import { createTodo, loadTodos, updateTodo } from "../../features/todos/model/todoStore";
import { applyVibeGridCompaction } from "../../features/sessions/model/contextCompaction";
import { runVibeCompaction } from "../../features/sessions/model/vibeCompaction";
import { getSession, listSessionsByProject, shouldPersistSession, upsertSession, flushSessionWrites, type SessionSummary } from "../../features/sessions/data/sessionStore";
import { syncDockBadge } from "../../features/notifications/model/dockBadge";
import { deferUnhandledEscape, focusedBusyAgentSessionId, shouldStopFocusedTurnOnEscape } from "../../features/workspace/model/tabKeys";
import { loadSessionGoal, setSessionGoalPaused, signalSessionGoal } from "../../features/sessions/model/sessionGoalStore";
import { goalConversationSummary } from "../../features/sessions/model/sessionGoal";
import { operatorEnabledInThread } from "../../features/sessions/model/operatorCommand";
import { findVibe, isVibeSession, listVibes, vibeForSession, vibeLook } from "../../features/vibes/model/vibe";
import { loadVibeFiles, readAgentFile, writeAgentFile } from "../../features/vibes/model/vibeFiles";
import { habitRunVibe, isHabitRun, noteHabitRunLaunch, takeRelayedApproval, loadHabits, updateHabits } from "../../features/vibes/model/vibeHabits";
import { activeVibeRuns, addVibeRunLaunch } from "../../features/vibes/model/vibeRuns";
import { ensureVibeSession } from "../../features/vibes/model/vibeWorkspace";
import { NOTES_CHANGED_EVENT, upsertNote } from "../../features/notes";
import { getArtifact, saveArtifact, recordArtifactCard } from "../../features/artifacts/artifacts";
import { createManualAutomationRun, listAutomations, setAutomationEnabled } from "../../features/automations/model/automations";
import { remoteSessionActions } from "../../features/connections/model/remoteSessionActions";
import { remoteProjectFor } from "../../features/connections/model/remoteProjects";
import { loadAutoCompactEnabled, subscribeAutoCompactEnabled } from "../../features/settings/model/settings";
import { canAutoContinue } from "../../features/sessions/model/inFlight";
import { TURN_RESUME_INPUT, resolveTurnResumeTarget, resumeDedupKey } from "../../features/sessions/model/turnResume";
import { isThreadRecapInFlight } from "../../features/sessions/model/threadRecapStore";
import { nudgeWorkspace } from "../workspaceHelpers";
import type { WorkspacePropsInput } from "../model/workspaceTypes";
import type { useWorkspaceCoreOutput } from "./useWorkspaceCore";
import type { useWorkspaceTabsOutput } from "./useWorkspaceTabs";
import type { useWorkspaceFilesOutput } from "./useWorkspaceFiles";
import type { useWorkspaceSessionsOutput } from "./useWorkspaceSessions";
import type { useWorkspaceTurnsOutput } from "./useWorkspaceTurns";
import type { useWorkspaceAutomationOutput } from "./useWorkspaceAutomation";

export function useWorkspaceLifecycle(input: WorkspacePropsInput & useWorkspaceCoreOutput & useWorkspaceTabsOutput & useWorkspaceFilesOutput & useWorkspaceSessionsOutput & useWorkspaceTurnsOutput & useWorkspaceAutomationOutput) {
  const { autoContinueEnabled, pendingAutoContinue, sessions, sessionsRef, onSubmit, setSessions, turnGen, enqueueHarnessEvent, flushHarnessEvents, coldResumePrompt, setColdResumePrompt, submitSession, setComposerDraftResetTokens, dropGoalContinuations, sawInFlight, tabsRef, savedTerminalAgentSessions, fleetTerminalInputs, tabCloseScope, tabWorktreeOf, onCloseTab, projectCwdRef, setTabs, closeManagedFleetTabs, onCloseFile, onResumeQueue, monoViewIdRef, activeTabIdRef, projectTerminalFocusedRef, decideMonoBlockRef, sessionDefaults, submitSessionRef, onRenameHistorySession, ensureOpenSessionRef, onRemoveHistorySession, onModelChange, onModelSettingsChange, onRuntimeModeChange, setInspectedWorkerId, focusOpenSession, onSelectHistorySession, orchestrationRuns, tabs, activeTabId, setActiveTabId, checkOpenWorktreeFiles, setHistory, setStoredLinkedSessions, appReceipts, monoCompletionBatches, launchQuickSessionRef, saveDraftRef, removingSessionIds, switchingWorktrees, ensureOpenSession, setWorkerDetailRequest, workerDetailRequest, openSurfaceTabFromFleet, setComposerFocused } = input;

  const autoContinueKey =
    autoContinueEnabled && pendingAutoContinue.current.size > 0
      ? sessions
          .filter(
            (session) =>
              canAutoContinue(session, pendingAutoContinue.current) &&
              isLiveHarness(session.harness),
          )
          .map((session) => session.id)
          .join("\n")
      : "";

  useEffect(() => {
    if (!autoContinueKey) return;
    const ids = autoContinueKey.split("\n");
    // Let React StrictMode finish replaying effects before claiming recovery.
    const timer = window.setTimeout(() => {
      for (const id of ids) {
        const session = sessionsRef.current.find((entry) => entry.id === id);
        if (
          !session ||
          !canAutoContinue(session, pendingAutoContinue.current) ||
          !isLiveHarness(session.harness)
        ) {
          continue;
        }
        // Consume the startup claim before sending so a later Stop cannot
        // re-arm it, even when the old quit note is still the last block.
        pendingAutoContinue.current.delete(id);
        // Hidden provider-only continuation: no chat message, and the cold
        // cache gate never holds an automatic resume (VibeGrid #2121 exclusion).
        onSubmit(id, TURN_RESUME_INPUT, [], {
          coldCacheBypass: true,
          hiddenPrompt: true,
        });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [autoContinueKey, onSubmit]);

  const compactionDeps = useCallback(
    (): CompactionDeps => ({
      readSessions: () => sessionsRef.current,
      commitSessions: (next) => {
        sessionsRef.current = next;
        syncDockBadge(next);
        setSessions(next);
      },
      sessionWorkCwd,
      turnGen: {
        get: (id) => turnGen.current.get(id),
        set: (id, value) => {
          turnGen.current.set(id, value);
        },
      },
      enqueueHarnessEvent,
      flushHarnessEvents,
      applyHarnessEvent,
      applyVibeGridCompaction,
      compactNative: compactHarnessContext,
      runVibeCompaction,
      pickTextHarness,
      runTextPrompt: runHarnessTextPrompt,
      forgetSession: forgetHarnessSession,
      accountDeps: {
        supportsProviderAccounts,
        selectedProviderAccountId,
        isVibeSession,
        operatorEnabledInThread,
        orchestrationStatus: (id) => orchestrator.run(id)?.status,
      },
    }),
    [enqueueHarnessEvent, flushHarnessEvents],
  );

  const onCompactContext = useCallback(
    (sessionId: string, onDone?: () => void) => {
      const current = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      const route = decideCompactionRoute({
        session: current,
        remote: !!current && !!remoteProjectFor(current.cwd),
        canNativeCompact: current
          ? canCompactHarnessContext(current.harness)
          : false,
      });
      if (route.kind === "remote")
        return remoteSessionActions(sessionId)?.compact() ?? false;
      if (route.kind === "unavailable") return false;
      void runCompaction(route.kind, sessionId, compactionDeps(), onDone);
      return true;
    },
    [compactionDeps],
  );

  const onColdResumeChoice = useCallback(
    (choice: ColdResumeChoice) => {
      applyColdResumeChoice(choice, {
        pending: coldResumePrompt,
        clearPrompt: () => setColdResumePrompt(undefined),
        submit: (sessionId, text, attachments, options) =>
          submitSession(sessionId, text, attachments, options),
        compactThenSend: (sessionId, send) => {
          onCompactContext(sessionId, send);
        },
        clearDraft: clearComposerDraft,
        bumpDraftResetToken: (sessionId) =>
          setComposerDraftResetTokens((tokens) => ({
            ...tokens,
            [sessionId]: (tokens[sessionId] ?? 0) + 1,
          })),
      });
    },
    [coldResumePrompt, onCompactContext, submitSession],
  );

  // Automatic compaction is opt-in: it resets the provider thread and makes a
  // one-shot model call, so it must not happen silently. Manual compaction is
  // available on every provider regardless of this setting.
  const autoCompactEnabled = useSyncExternalStore(
    subscribeAutoCompactEnabled,
    loadAutoCompactEnabled,
    loadAutoCompactEnabled,
  );
  const autoCompactAttempted = useRef(new Set<string>());
  const autoCompactKey = autoCompactionKey({
    enabled: autoCompactEnabled,
    sessions,
    attempted: autoCompactAttempted.current,
    remote: (cwd) => !!remoteProjectFor(cwd),
  });

  useEffect(() => {
    if (!autoCompactKey) return;
    const ids = autoCompactKey.split("\n");
    // Let StrictMode replay effects before claiming a session, and keep the
    // claim visible to the next render so a second compact cannot start.
    const timer = window.setTimeout(() => {
      const claimed = claimAutoCompaction({
        ids,
        readSessions: () => sessionsRef.current,
        attempted: autoCompactAttempted.current,
        remote: (cwd) => !!remoteProjectFor(cwd),
      });
      for (const id of claimed) onCompactContext(id);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [autoCompactKey, onCompactContext, remoteProjectFor]);

  const onStop = useCallback(
    (sessionId: string, managed = false) => {
      pendingAutoContinue.current.delete(sessionId);
      // Stopping is an explicit abort: VibeGrid pauses the goal here too, and a
      // resume is the user's call, never the loop's.
      void setSessionGoalPaused(sessionId, true).catch(() => undefined);
      dropGoalContinuations(sessionId);
      const remote = sessionsRef.current.find((s) => s.id === sessionId);
      if (remote && remoteProjectFor(remote.cwd)) {
        remoteSessionActions(sessionId)?.stop();
        return;
      }
      if (!managed) {
        const stopping = orchestrator.stopForSession(sessionId);
        if (stopping) {
          void stopping.catch(console.error);
          return stopping;
        }
      }
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      if (session?.busy) sawInFlight.current = true;
      turnGen.current.set(sessionId, (turnGen.current.get(sessionId) ?? 0) + 1);
      flushHarnessEvents();
      const cancelling = Promise.all(
        (session ? sessionChildHarnesses(session) : []).map(async (id) => {
          try {
            await cancelHarnessTurn(id, sessionId).catch(() => undefined);
          } finally {
            await stopHarnessSession(id, sessionId).catch(() => undefined);
          }
        }),
      );
      const checkpointFinished = session
        ? finishSessionTurn(sessionId, sessionWorkCwd(session), {
            after: cancelling.catch(() => undefined),
          })
        : Promise.resolve();
      void cancelling.catch(console.error);
      setSessions((prev) =>
        prev.map((s) => {
          if (s.id !== sessionId) return s;
          const stopped = stopStreaming(s);
          const completed = isPreparingHandoff(stopped)
            ? completeHandoff(stopped, buildDeterministicHandoff(stopped))
            : stopped;
          // A user stop interrupts the turn: the composer may resume it.
          const ready = {
            ...completed,
            worktreePreparing: undefined,
            turnState: "interrupted" as const,
            turnStateAt: Date.now(),
            pendingRequest: undefined,
          };
          return ready.queuedMessages?.length
            ? { ...ready, queueStatus: "paused" }
            : ready;
        }),
      );
      if (session) {
        notifyReviewChanged(sessionId);
        nudgeWorkspace(sessionWorkCwd(session));
        notifyGitChanged();
        nudgeWatchedFiles();
        window.setTimeout(() => nudgeWatchedFiles(), 150);
      } else {
        notifyReviewChanged(sessionId);
      }
      return Promise.all([cancelling, checkpointFinished]);
    },
    [dropGoalContinuations, flushHarnessEvents],
  );

  /** Stop a terminal fleet or stop managed conversations while preserving history. */
  const onKillFleet = useCallback(
    (tabId: string) => {
      const tab = tabsRef.current.find((entry) => entry.id === tabId);
      if (!tab) return;
      const paneIds = leafIds(tab.layout);
      const terminalFiles = tabsRef.current.flatMap((entry) =>
        entry.terminalPanes.flatMap((pane) => pane.files),
      );
      const tabTerminalFiles = tab.terminalPanes.flatMap((pane) => pane.files);
      const groupIds = new Set([
        ...fleetGroupsForPanes([...paneIds, ...terminalFileIds(tab)]),
        ...sessionsRef.current
          .filter((session) => paneIds.includes(session.id) && session.fleet)
          .map((session) => session.fleet!.launchGroupId),
      ]);
      const terminalGroups = [...groupIds].flatMap((id) => {
        const fleet = getFleet(id);
        return fleet?.config.terminal ? [fleet.config] : [];
      });
      const stopFiles = new Set(
        terminalGroups.flatMap((config) =>
          config.panes.map(({ paneId }) => paneId),
        ),
      );
      const savedIds = new Set(
        tabTerminalFiles.flatMap((file) =>
          file.terminalAgentSessionId ? [file.terminalAgentSessionId] : [],
        ),
      );
      const savedGroups = new Set(
        savedTerminalAgentSessions
          .filter((record) => savedIds.has(record.id) && record.launchGroupId)
          .map((record) => record.launchGroupId),
      );
      for (const record of savedTerminalAgentSessions) {
        if (record.launchGroupId && savedGroups.has(record.launchGroupId)) {
          savedIds.add(record.id);
        }
      }
      for (const file of terminalFiles) {
        if (!file.terminalAgentSessionId) continue;
        if (stopFiles.has(file.id)) savedIds.add(file.terminalAgentSessionId);
        if (savedIds.has(file.terminalAgentSessionId)) stopFiles.add(file.id);
      }
      if (groupIds.size === 0 && savedIds.size === 0) return;
      for (const id of savedIds) {
        void stopSavedPty(id)
          .then(() => {
            const record = savedTerminalAgentSessions.find(
              (entry) => entry.id === id,
            );
            if (!record?.conversationId) forgetTerminalAgentSession(id);
          })
          .catch((error) => {
            console.error("Unable to stop saved CLI session", error);
          });
      }
      if (stopFiles.size > 0) {
        for (const config of terminalGroups) abortFleet(config.launchGroupId);
        for (const fileId of stopFiles) {
          fleetTerminalInputs.current.delete(fileId);
        }

        const affected = tabsRef.current.filter((entry) =>
          terminalFileIds(entry).some((id) => stopFiles.has(id)),
        );
        const closePlan = planWorkspaceTabClose({
          tabs: tabsRef.current,
          sessions: sessionsRef.current,
          closingTabId: tab.id,
          scope: tabCloseScope,
          worktreeOf: tabWorktreeOf,
        });
        if (
          affected.length === 1 &&
          affected[0].id === tab.id &&
          closePlan.action === "close" &&
          !removeFleetTerminals(tab, stopFiles)
        ) {
          onCloseTab(tab.id);
        } else {
          const replacements = new Map(
            affected.map((entry) => {
              const cwd =
                workspaceTabCwd(entry, sessionsRef.current) ??
                projectCwdRef.current;
              const replacement = newTerminalWorkspaceTab(newTerminalFile(cwd));
              return [
                entry.id,
                { ...replacement, id: entry.id, groupId: entry.groupId },
              ];
            }),
          );
          setTabs((current) =>
            current.map((entry) => {
              const replacement = replacements.get(entry.id);
              return replacement
                ? (removeFleetTerminals(entry, stopFiles) ?? replacement)
                : entry;
            }),
          );
        }
      }
      const members = sessionsRef.current.filter((session) =>
        session.fleet ? groupIds.has(session.fleet.launchGroupId) : false,
      );
      if (members.length === 0) return;
      for (const groupId of groupIds) abortFleet(groupId);
      for (const session of members) {
        turnGen.current.set(
          session.id,
          (turnGen.current.get(session.id) ?? 0) + 1,
        );
      }
      flushHarnessEvents();
      for (const session of members) {
        if (
          session.busy ||
          session.pendingRequest ||
          session.queuedMessages?.length
        ) {
          void onStop(session.id);
        } else if (
          session.providerSessionId ||
          session.pendingSwitch?.fromProviderSessionId ||
          session.blocks.some((block) => block.role === "user" && !block.draft)
        ) {
          void Promise.all(
            sessionChildHarnesses(session).map((harness) =>
              stopHarnessSession(harness, session.id),
            ),
          ).catch(console.error);
        }
      }
      const memberIds = new Set(members.map((session) => session.id));
      closeManagedFleetTabs(
        tabsRef.current.filter((memberTab) =>
          leafIds(memberTab.layout).some((id) => memberIds.has(id)),
        ),
      );
    },
    [
      closeManagedFleetTabs,
      flushHarnessEvents,
      onCloseTab,
      onStop,
      savedTerminalAgentSessions,
      tabCloseScope,
      tabWorktreeOf,
    ],
  );

  const onEndTerminalAgentSession = useCallback(
    async (record: TerminalAgentSession) => {
      try {
        const confirmed = await ask(
          `End ${record.title}? This stops the terminal and removes its entry from the project sidebar.`,
          { title: "VibeGrid", kind: "warning" },
        );
        if (!confirmed) return;
        const views = tabsRef.current.flatMap((tab) =>
          tab.terminalPanes.flatMap((pane) =>
            pane.files.flatMap((file) =>
              file.terminalAgentSessionId === record.id
                ? [{ paneId: pane.id, fileId: file.id }]
                : [],
            ),
          ),
        );
        for (const { fileId } of views)
          fleetTerminalInputs.current.delete(fileId);
        await stopSavedPty(record.id);
        forgetTerminalAgentSession(record.id);
        for (const { paneId, fileId } of views) onCloseFile(paneId, fileId);
      } catch {
        void message("VibeGrid couldn’t end this CLI session.", {
          title: "VibeGrid",
          kind: "error",
        }).catch(() => undefined);
      }
    },
    [onCloseFile],
  );

  // Single-flight per window: a double click (or Enter plus click) collides
  // on the transition stamp it planned against. Cross-window races still
  // need host ownership — flagged in the batch research (A1.9).
  const resumeClaims = useRef(new Map<string, string>());
  const onResumeTurn = useCallback(
    (sessionId: string): boolean => {
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      if (!session) return false;
      // Remote chats resume through their host's action channel, never a
      // local spawn; this window does not own that channel.
      if (remoteProjectFor(session.cwd)) return false;
      if (!isLiveHarness(session.harness)) return false;
      if (isThreadRecapInFlight(sessionId)) return false;
      // Queued user work always wins over a resume (VibeGrid reactor rule):
      // drain it first; the resume stays available once the queue settles.
      if (session.queuedMessages?.length) {
        onResumeQueue(sessionId);
        return false;
      }
      if (
        session.busy ||
        session.pendingQuestion != null ||
        hasPendingApproval(session.blocks) ||
        session.queueStatus === "paused" ||
        session.usageLimit?.resumeAtReset ||
        session.worktreeRemoved ||
        session.backgroundTasks?.length ||
        session.parentSessionId ||
        session.orchestrationLeadId
      ) {
        return false;
      }
      const target = resolveTurnResumeTarget(session);
      if (!target) return false;
      const key = resumeDedupKey(sessionId, session.turnStateAt);
      if (resumeClaims.current.get(sessionId) === key) return false;
      resumeClaims.current.set(sessionId, key);
      const release = () => resumeClaims.current.delete(sessionId);
      if (target.kind === "resend") {
        // The stored request never reached the provider: deliver it again as
        // written. The hidden path keeps the original block — no duplicate.
        const block = session.blocks.find((b) => b.id === target.messageId);
        const text = block?.text ?? session.pendingRequest;
        if (!text?.trim()) {
          release();
          return false;
        }
        const accepted = onSubmit(sessionId, text, block?.attachments ?? [], {
          hiddenPrompt: true,
        });
        if (typeof accepted === "boolean") {
          if (!accepted) release();
          return accepted;
        }
        void accepted.then((ok) => {
          if (!ok) release();
        }, release);
        return true;
      }
      // Manual resume asks the cold-cache question when it applies (the
      // composer offer is suppressed while cold; the failure banner is not).
      const accepted = onSubmit(sessionId, TURN_RESUME_INPUT, [], {
        hiddenPrompt: true,
      });
      if (typeof accepted === "boolean") {
        if (!accepted) release();
        return accepted;
      }
      void accepted.then((ok) => {
        if (!ok) release();
      }, release);
      return true;
    },
    [onSubmit, onResumeQueue],
  );

  useEffect(() => {
    const onEscape = (event: KeyboardEvent) => {
      const focusedBusySessionId = () => {
        const agentId = monoViewIdRef.current;
        if (agentId) {
          return sessionsRef.current.find((session) => session.id === agentId)
            ?.busy
            ? agentId
            : undefined;
        }
        return focusedBusyAgentSessionId(
          activeTabIdRef.current,
          tabsRef.current,
          sessionsRef.current,
          projectTerminalFocusedRef.current,
        );
      };
      const target = event.target instanceof Element ? event.target : null;
      const inTerminal = Boolean(target?.closest(".vibegrid-terminal"));
      const activeTabId = activeTabIdRef.current;
      const sessionId = focusedBusySessionId();
      if (
        !sessionId ||
        !shouldStopFocusedTurnOnEscape(event, {
          inTerminal,
          focusedSessionBusy: true,
        })
      ) {
        return;
      }

      // Other surfaces (drag/reorder included) can claim Escape later in the
      // same keydown dispatch. Defer the destructive stop until every handler
      // has had a chance to preventDefault, then verify focus did not move.
      deferUnhandledEscape(event, () => {
        const stillFocusedSessionId = focusedBusySessionId();
        if (
          activeTabIdRef.current !== activeTabId ||
          stillFocusedSessionId !== sessionId
        ) {
          return;
        }
        onStop(sessionId);
      });
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [onStop]);

  const onApproval = useCallback(
    (sessionId: string, requestId: number, decision: ApprovalDecision) => {
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      if (!session || session.worktreeRemoved) return;
      // An approval a habit's hidden run asked for, put to the user in the
      // Mono's chat: answer the run, and settle the question in the chat.
      if (isVibeSession(sessionId)) {
        const asked = session.blocks.find(
          (block) => block.monoHabit && block.approval?.requestId === requestId,
        );
        if (asked) {
          const relay = takeRelayedApproval(sessionId, requestId);
          const run = relay
            ? sessionsRef.current.find((s) => s.id === relay.runId)
            : undefined;
          if (relay && run)
            respondHarnessApproval(
              run.harness,
              run.id,
              relay.requestId,
              decision,
            );
          decideMonoBlockRef.current(
            sessionId,
            asked.id,
            relay && run
              ? decision === "deny"
                ? "deny"
                : "allow"
              : "cancelled",
          );
          return;
        }
      }
      if (remoteProjectFor(session.cwd)) {
        remoteSessionActions(sessionId)?.approve(requestId, decision);
        return;
      }
      respondHarnessApproval(session.harness, sessionId, requestId, decision);
    },
    [],
  );

  const onQuestionReply = useCallback(
    (sessionId: string, requestId: number, reply: UserQuestionReply) => {
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      if (!session || session.worktreeRemoved) return;
      if (remoteProjectFor(session.cwd)) {
        remoteSessionActions(sessionId)?.answer(requestId, reply);
        return;
      }
      respondHarnessQuestion(session.harness, sessionId, requestId, reply);
    },
    [],
  );

  const onQuestionInteraction = useCallback(
    (sessionId: string, requestId: number) => {
      const session = sessionsRef.current.find((s) => s.id === sessionId);
      if (session && remoteProjectFor(session.cwd)) return;
      if (session && !session.worktreeRemoved)
        keepHarnessQuestionOpen(session.harness, sessionId, requestId);
    },
    [],
  );

  const workspaceCommand = async (
    method: string,
    params: Record<string, unknown>,
    commandId: string,
  ) => {
    const text = typeof params.text === "string" ? params.text.trim() : "";
    if (
      (method === "session.start" || method === "conversation.send") &&
      ((!text && !hasMobileAttachments(params.attachments)) ||
        text.length > 100_000)
    )
      throw new Error("Enter a message under 100,000 characters");
    if (method === "session.start") {
      const paths = [
        ...loadRecents().map((project) => project.path),
        ...loadPinnedProjects(),
        ...listVibes().flatMap((mono) => mono.projects),
      ];
      const cwd = paths.find(
        (path) => mobileProjectId(path) === params.projectId,
      );
      if (!cwd) throw new Error("Project is no longer available");
      const id = String(params.sessionId ?? "");
      if (!id) throw new Error("Missing mobile session ID");
      const existing =
        sessionsRef.current.find((current) => current.id === id) ??
        (await getSession(id));
      if (existing?.blocks.some((block) => block.appRequestId === commandId))
        return { sessionId: id };
      // Staged before the session exists, so a bad file leaves nothing behind.
      const attachments = await mobileAttachments(params.attachments);
      const session = existing ?? {
        ...applyMobileChoice(
          mobileNewSession(cwd, sessionDefaults?.runtimeMode),
          params,
        ),
        ...(await mobileWorkspaceChoice(cwd, params)),
      };
      // A placeholder title, so the first send seeds and generates one as the composer does.
      session.id = id;
      if (!existing) session.title = HARNESS_LABEL[session.harness];
      if (!sessionsRef.current.some((current) => current.id === id))
        updateSessionState(sessionsRef, setSessions, (current) => [
          ...current,
          session,
        ]);
      if (
        !submitSessionRef.current(session.id, text, attachments, {
          appRequestId: commandId,
        })
      )
        throw new Error("Desktop could not start this session");
      await upsertSession(
        sessionsRef.current.find((current) => current.id === session.id) ??
          session,
      );
      return { sessionId: session.id };
    }
    const conversationId = String(params.conversationId ?? "");
    const mono = conversationId.startsWith("mono:")
      ? findVibe(conversationId.slice(5))
      : undefined;
    if (conversationId.startsWith("mono:") && !mono)
      throw new Error("Vibe is no longer available");
    if (method === "session.rename") {
      // As the sidebar's rename, which also renames a session that isn't open.
      const title = typeof params.title === "string" ? params.title.trim() : "";
      if (!title || title.length > 200)
        throw new Error("Enter a title under 200 characters");
      if (mono) throw new Error("A Vibe's conversation can't be renamed");
      await onRenameHistorySession(conversationId, title);
      return { sessionId: conversationId };
    }
    if (method === "session.delete" || method === "session.archive") {
      // As the CLI's delete and archive: no desktop dialogs, and the worktree stays.
      const mode = method === "session.archive" ? "archive" : "delete";
      const verb = mode === "archive" ? "archived" : "deleted";
      const target = mono
        ? undefined
        : await ensureOpenSessionRef.current(conversationId);
      if (
        !target ||
        target.orchestrationLeadId ||
        isVibeSession(target.id) ||
        isHabitRun(target.id)
      )
        throw new Error(`This session can't be ${verb} from the phone`);
      if (!(await onRemoveHistorySession(target.id, mode, true, "cli")))
        throw new Error(
          `Session could not be ${verb}; another session operation is in progress`,
        );
      return { sessionId: target.id };
    }
    const monoSession = mono
      ? await ensureVibeSession(mono.id, {
          home: homeDir,
          load: ensureOpenSessionRef.current,
          create: (path) => newDefaultSession(path),
          add: (created) =>
            updateSessionState(sessionsRef, setSessions, (current) => [
              ...current,
              created,
            ]),
        })
      : undefined;
    const sessionId = monoSession?.id ?? conversationId;
    const session =
      monoSession ?? (await ensureOpenSessionRef.current(sessionId));
    if (!session) throw new Error("Session is no longer available");
    if (method === "session.cancel") {
      await onStop(session.id);
      return { sessionId: session.id };
    }
    if (method === "session.configure") {
      // The phone's model sheet, through the same paths as the composer's
      // pickers, so a provider switch hands off on the next send as here.
      const choice = mobileChoice(params);
      if (
        choice.harness &&
        choice.model &&
        (choice.harness !== session.harness || choice.model !== session.model)
      )
        onModelChange(session.id, choice.harness, choice.model);
      if (choice.modelSettings) {
        const resolved = resolveModel(
          choice.harness ?? session.harness,
          choice.model ?? session.model,
        );
        onModelSettingsChange(
          session.id,
          mergeModelSettings(resolved, choice.modelSettings),
        );
      }
      if (choice.runtimeMode)
        onRuntimeModeChange(session.id, choice.runtimeMode);
      return { sessionId: session.id };
    }
    if (
      method === "session.answerQuestion" ||
      method === "session.keepQuestionOpen"
    ) {
      // As the composer's question card; only the question still waiting,
      // read as it is now since opening the session may have taken a while.
      const live = sessionsRef.current.find(
        (current) => current.id === session.id,
      );
      if (!live || live.worktreeRemoved)
        throw new Error("Session is no longer available");
      const question = live.pendingQuestion;
      if (!question || question.requestId !== params.requestId)
        throw new Error("This question was already answered");
      if (method === "session.keepQuestionOpen") {
        onQuestionInteraction(live.id, question.requestId);
        return { sessionId: live.id };
      }
      // A remote session answers through its open tab; without one it would be dropped.
      if (remoteProjectFor(live.cwd) && !remoteSessionActions(live.id))
        throw new Error("Open this session on the desktop to answer it");
      const reply = mobileQuestionReply(params.reply, question);
      if (!reply) throw new Error("Choose an answer or skip the question");
      onQuestionReply(live.id, question.requestId, reply);
      return { sessionId: live.id };
    }
    if (method !== "conversation.send")
      throw new Error("Unsupported mobile command");
    if (
      session.blocks.some((block) => block.appRequestId === commandId) ||
      session.queuedMessages?.some((message) => message.id === commandId)
    )
      return { sessionId: session.id };
    const attachments = await mobileAttachments(params.attachments);
    // Mid-turn it steers or queues, as a message typed in the composer would.
    if (
      !submitSessionRef.current(session.id, text, attachments, {
        appRequestId: commandId,
        followsUp: true,
      })
    )
      throw new Error(
        "Desktop could not accept the message. Wait for the current turn to finish and try again.",
      );
    await upsertSession(
      sessionsRef.current.find((current) => current.id === session.id) ??
        session,
    );
    return { sessionId: session.id };
  };
  useExternalWorkspace({ sessions, command: workspaceCommand });

  const onOpenApprovalSession = useCallback(
    (sessionId: string) => {
      const parentId =
        sessionsRef.current.find((session) => session.id === sessionId)
          ?.orchestrationLeadId ?? orchestrator.forSession(sessionId)?.leadId;
      if (parentId && parentId !== sessionId) {
        setInspectedWorkerId(sessionId);
        if (!focusOpenSession(parentId)) void onSelectHistorySession(parentId);
      } else if (!focusOpenSession(sessionId)) {
        void onSelectHistorySession(sessionId);
      }
    },
    [focusOpenSession, onSelectHistorySession],
  );

  useEffect(() => {
    setSessions((prev) => attachOrchestrationWorkers(prev, orchestrationRuns));
  }, [orchestrationRuns]);

  useEffect(() => {
    const next = consolidateOrchestrationTabs(
      tabs,
      activeTabId,
      orchestrationRuns,
    );
    if (next.tabs !== tabs) setTabs(next.tabs);
    if (next.activeTabId !== activeTabId) setActiveTabId(next.activeTabId);
  }, [tabs, activeTabId, orchestrationRuns]);

  useLayoutEffect(() => {
    orchestrator.bind({
      session: (id) => sessionsRef.current.find((session) => session.id === id),
      sessions: () => sessionsRef.current,
      choices: () =>
        HARNESSES.filter(isHarnessAvailable).map((harness) => ({
          harness,
          models: modelsFor(harness).map(({ id, name }) => ({ id, name })),
        })),
      createWorker: async (run, task) => {
        const projectCwd = orchestrationProjectCwd(run);
        const leadCheckoutCwd = orchestrationCheckoutCwd(run);
        const lead = sessionsRef.current.find(
          (session) => session.id === run.leadId,
        );
        if (!lead && !run.headless)
          throw new Error("Lead session is unavailable");
        const runtimeMode = lead?.runtimeMode ?? DEFAULT_RUNTIME_MODE;
        const workspace =
          task.workspacePolicy === "shared"
            ? workspaceIdentity(projectCwd, leadCheckoutCwd)
            : task.workspace
              ? await listWorktrees(leadCheckoutCwd).then((listed) => {
                  const tree = listed.worktrees.find(
                    (entry) =>
                      pathKey(entry.path) ===
                      pathKey(task.workspace!.checkoutCwd),
                  );
                  if (!tree)
                    throw new Error(
                      "This worker's retained worktree is missing. Its saved changes cannot be retried automatically.",
                    );
                  return workspaceIdentity(
                    projectCwd,
                    tree.path,
                    tree.branch ?? task.workspace!.branch,
                  );
                })
              : await createOrchestrationWorktree(
                  leadCheckoutCwd,
                  orchestrationWorktreeBranchName(task.id),
                ).then((tree) =>
                  workspaceIdentity(
                    projectCwd,
                    tree.path,
                    tree.branch ?? undefined,
                  ),
                );
        const checkoutCwd = workspace.checkoutCwd;
        const scratchDir = run.headless
          ? await invoke<string>("control_headless_attach_worker", {
              runId: run.leadId,
              sessionId: task.sessionId,
              cwd: checkoutCwd,
            })
          : await invoke<string>("control_attach_worker", {
              leadId: run.leadId,
              sessionId: task.sessionId,
              cwd: checkoutCwd,
            });
        const existing = sessionsRef.current.find(
          (session) => session.id === task.sessionId,
        );
        if (existing) {
          if (
            existing.harness !== task.harness ||
            existing.model !== task.model ||
            !sameProjectPath(existing.cwd, projectCwd) ||
            (!existing.worktreeRemoved &&
              !sameProjectPath(sessionWorkCwd(existing), checkoutCwd))
          )
            throw new Error(
              "This worker's configuration changed. Restore its approved harness, model and project before retrying.",
            );
          // The lead's runtime mode governs its agents, including across a
          // change mid-run: auto stays auto, supervised asks the lead.
          const synced = {
            ...existing,
            cwd: projectCwd,
            worktreeCwd: sameProjectPath(projectCwd, checkoutCwd)
              ? undefined
              : checkoutCwd,
            branch: workspace.branch,
            worktreeRemoved: false,
            runtimeMode,
            orchestrationLeadId: run.leadId,
          };
          await upsertSession(synced);
          const next = sessionsRef.current.map((session) =>
            session.id === synced.id ? synced : session,
          );
          sessionsRef.current = next;
          setSessions(next);
          return { scratchDir, workspace };
        }
        const restored = await getSession(task.sessionId);
        if (
          restored &&
          (restored.harness !== task.harness || restored.model !== task.model)
        )
          throw new Error(
            "The saved worker no longer matches its approved model. Create a new assignment.",
          );
        const fresh = {
          ...newSession(task.harness, projectCwd, task.model, runtimeMode),
          ...(sameProjectPath(projectCwd, checkoutCwd)
            ? {}
            : { worktreeCwd: checkoutCwd, branch: workspace.branch }),
          ...(task.modelSettings
            ? {
                modelSettings: mergeModelSettings(
                  resolveModel(task.harness, task.model),
                  task.modelSettings,
                ),
              }
            : {}),
        };
        const base = restored
          ? {
              ...restored,
              busy: false,
              cwd: projectCwd,
              worktreeCwd: sameProjectPath(projectCwd, checkoutCwd)
                ? undefined
                : checkoutCwd,
              branch: sameProjectPath(projectCwd, checkoutCwd)
                ? undefined
                : workspace.branch,
              worktreeRemoved: false,
              runtimeMode,
            }
          : {
              ...fresh,
              id: task.sessionId,
              title: task.title,
            };
        const worker = { ...base, orchestrationLeadId: run.leadId };
        if (worker.providerSessionId)
          bindHarnessSession(
            worker.harness,
            worker.id,
            worker.providerSessionId,
            sessionWorkCwd(worker),
            worker.providerAccountId,
            worker.blocks,
          );
        await upsertSession(worker);
        const next = [...sessionsRef.current, worker];
        sessionsRef.current = next;
        setSessions(next);
        // Workers belong to the lead's agent panel; no workspace tab is created.
        return { scratchDir, workspace };
      },
      integrateWorker: async (run, task) => {
        const fromCwd = task.workspace?.checkoutCwd;
        if (!fromCwd)
          throw new Error("This worker's isolated checkout is unavailable");
        const session = sessionsRef.current.find(
          (entry) => entry.id === task.sessionId,
        );
        if (session)
          await Promise.all(
            sessionChildHarnesses(session).map((harness) =>
              stopHarnessSession(harness, task.sessionId),
            ),
          );
        await invoke("harness_kill", { sessionId: task.sessionId });
        await invoke("control_turn_finished", { sessionId: task.sessionId });
        await flushSessionCheckpoint(task.sessionId);
        const listed = await listWorktrees(orchestrationCheckoutCwd(run));
        const workerTree = listed.worktrees.find((tree) =>
          sameProjectPath(tree.path, fromCwd),
        );
        const leadTree = listed.worktrees.find((tree) =>
          sameProjectPath(tree.path, orchestrationCheckoutCwd(run)),
        );
        if (!workerTree || !leadTree)
          throw new Error(
            "The worker or lead checkout is no longer registered. The worker worktree was kept.",
          );
        if (workerTree.head !== leadTree.head)
          throw new Error(
            "The worker or lead branch moved while this task was running. The worker worktree was kept for manual review.",
          );
        return applySessionCheckpoint(
          task.sessionId,
          fromCwd,
          orchestrationCheckoutCwd(run),
        );
      },
      cleanupWorker: async (run, task, onlyIfUnchanged) => {
        const workspace = task.workspace;
        if (!workspace || workspace.kind !== "worktree") return true;
        const path = workspace.checkoutCwd;
        await flushSessionCheckpoint(task.sessionId);
        const listed = await listWorktrees(orchestrationCheckoutCwd(run));
        const exists = listed.worktrees.some(
          (tree) => pathKey(tree.path) === pathKey(path),
        );
        if (!exists && onlyIfUnchanged) return false;
        const workerTree = listed.worktrees.find(
          (tree) => pathKey(tree.path) === pathKey(path),
        );
        const leadTree = listed.worktrees.find((tree) =>
          sameProjectPath(tree.path, orchestrationCheckoutCwd(run)),
        );
        if (
          exists &&
          (!workerTree || !leadTree || workerTree.head !== leadTree.head)
        ) {
          if (onlyIfUnchanged) return false;
          throw new Error(
            "The worker or lead branch moved before cleanup. The worker worktree was kept for manual review.",
          );
        }
        if (onlyIfUnchanged) {
          const safe = await sessionCheckpointCleanupSafe(task.sessionId, path);
          if (!safe) return false;
        } else if (exists) {
          // Re-verify immediately before destructive cleanup. The operation is
          // idempotent, so this also finishes a partially applied integration.
          await applySessionCheckpoint(
            task.sessionId,
            path,
            orchestrationCheckoutCwd(run),
          );
        }

        if (exists) {
          onStop(task.sessionId, true);
          const session = sessionsRef.current.find(
            (entry) => entry.id === task.sessionId,
          );
          if (session) {
            await Promise.all(
              sessionChildHarnesses(session).map((harness) =>
                stopHarnessSession(harness, task.sessionId),
              ),
            );
          }
          await invoke("harness_kill", { sessionId: task.sessionId });
          await invoke("control_turn_finished", {
            sessionId: task.sessionId,
          });
          await flushSessionWrites();
          checkOpenWorktreeFiles(path);
          const removed = await removeOrchestrationWorktree(
            orchestrationCheckoutCwd(run),
            path,
          );
          const affected = new Set([task.sessionId, ...removed.sessionIds]);
          sessionsRef.current = sessionsRef.current.map((session) =>
            affected.has(session.id)
              ? detachSessionWorktree(session, removed.projectCwd, path)
              : session,
          );
          setSessions(sessionsRef.current);
          const detachSummary = (entry: SessionSummary) =>
            affected.has(entry.id)
              ? detachSessionWorktree(entry, removed.projectCwd, path)
              : entry;
          setHistory((current) => current.map(detachSummary));
          setStoredLinkedSessions((current) => current.map(detachSummary));
          if (session)
            await Promise.allSettled(
              sessionChildHarnesses(session).map((harness) =>
                forgetHarnessSession(harness, task.sessionId),
              ),
            );
        } else {
          const detached = sessionsRef.current.find(
            (entry) => entry.id === task.sessionId,
          );
          if (detached && !detached.worktreeRemoved) {
            const next = detachSessionWorktree(
              detached,
              orchestrationProjectCwd(run),
              path,
            );
            sessionsRef.current = sessionsRef.current.map((entry) =>
              entry.id === task.sessionId ? next : entry,
            );
            setSessions(sessionsRef.current);
            if (shouldPersistSession(next)) await upsertSession(next);
          }
        }
        if (workspace.branch)
          await removeOrchestrationBranch(
            orchestrationCheckoutCwd(run),
            workspace.branch,
          );
        await forgetSessionCheckpoint(task.sessionId);
        notifyReviewChanged(task.sessionId);
        return true;
      },
      submit: (id, text, done) => {
        void submitWithSettlement({
          submit: (onSettled) => {
            let acceptance: SubmissionAcceptance = false;
            // Commit an immediate turn before another scheduler update. A
            // deferred submission flushes its own turn after synchronization.
            flushSync(() => {
              acceptance = submitSession(id, text, [], {
                managed: true,
                onSettled,
              });
            });
            return acceptance;
          },
          onSettled: done,
          rejectionMessage:
            "The selected agent session could not accept this turn.",
        }).catch(console.error);
      },
      steer: async (id, text) => {
        flushHarnessEvents();
        const session = sessionsRef.current.find((entry) => entry.id === id);
        if (!session) throw new Error("This agent is no longer available");
        if (!session.busy)
          throw new Error(
            "This agent is not running a turn; send it a fresh one with message.",
          );
        if (
          !isLiveHarness(session.harness) ||
          !canSteerHarness(session.harness)
        )
          throw new Error(
            `${session.harness} cannot take guidance mid-turn. Wait for the turn to finish, then use message.`,
          );
        const gen = turnGen.current.get(id);
        const result = await steerHarnessTurn({
          harness: session.harness,
          sessionId: id,
          cwd: sessionWorkCwd(session),
          model: session.model,
          modelSettings: session.modelSettings,
          text,
          isCurrent: () => turnGen.current.get(id) === gen,
        });
        if (!result.dispatched)
          throw new Error("This agent turn is no longer current.");
        // Record it only after dispatch, so a cancelled turn cannot leave a
        // stale guidance message in the worker transcript.
        const next = sessionsRef.current.map((entry) =>
          entry.id === id ? appendSteerUser(entry, text) : entry,
        );
        sessionsRef.current = next;
        setSessions(next);
      },
      respondApproval: (id, requestId, decision) => {
        const session = sessionsRef.current.find((entry) => entry.id === id);
        if (session)
          respondHarnessApproval(session.harness, id, requestId, decision);
      },
      answerQuestion: (id, requestId, reply) => {
        const session = sessionsRef.current.find((entry) => entry.id === id);
        if (session)
          respondHarnessQuestion(session.harness, id, requestId, reply);
      },
      stop: async (id) => {
        const session = sessionsRef.current.find((entry) => entry.id === id);
        onStop(id, true);
        try {
          if (session)
            await Promise.all(
              sessionChildHarnesses(session).map((harness) =>
                stopHarnessSession(harness, id),
              ),
            );
        } finally {
          // Also reap processes left behind by a renderer reload, before the
          // corresponding session has been restored in this window.
          await invoke("harness_kill", { sessionId: id });
          await invoke("control_turn_finished", { sessionId: id });
        }
      },
    });
  }, [checkOpenWorktreeFiles, submitSession, onStop, flushHarnessEvents]);

  useEffect(() => {
    orchestrator.sync();
  }, [sessions]);

  const stopSessionRef = useRef(onStop);
  stopSessionRef.current = onStop;
  const removeSessionRef = useRef(onRemoveHistorySession);
  removeSessionRef.current = onRemoveHistorySession;

  useEffect(() => {
    const listening = listen<{
      id: string;
      namespace: string;
      sessionId: string;
      requestId: string;
      action: string;
      input: Record<string, unknown>;
    }>("vibegrid-control-request", ({ payload }) => {
      const handle = async () => {
        if (payload.namespace === "control") {
          return orchestrator.handle(
            payload.sessionId,
            payload.requestId,
            payload.action,
            payload.input,
          );
        }
        if (payload.namespace !== "app")
          throw new Error("Unknown CLI namespace");
        const source = sessionsRef.current.find(
          (session) => session.id === payload.sessionId,
        );
        if (
          !source ||
          source.inboxAsk ||
          source.orchestrationLeadId ||
          orchestrator.run(source.id)
        )
          throw new Error("This session cannot use the VibeGrid app CLI");
        const key = `${source.id}:${payload.requestId}`;
        const signature = JSON.stringify([payload.action, payload.input]);
        const previous = appReceipts.current.get(key);
        if (previous) {
          if (previous.signature !== signature)
            throw new Error("Request ID was already used with different input");
          return previous.promise;
        }
        const sourceMono =
          vibeForSession(source.id) ?? findVibe(habitRunVibe(source.id) ?? "");
        const canAccessProject = (cwd: string) =>
          canAccessAgentAppProject(source, cwd, sourceMono?.projects);
        const sourceTurn = turnGen.current.get(source.id) ?? 0;
        const sourceTurns = isVibeSession(source.id)
          ? groupMonoTurns(source.blocks)
          : [];
        const sourceTurnId = sourceTurns[sourceTurns.length - 1]?.[0]?.id;
        const rememberSession = (entry: MonoSpawnedSession) => {
          // A habit run is thrown away when it ends; its launches go on the
          // report it posts to the Mono's chat instead.
          if (isHabitRun(source.id)) {
            noteHabitRunLaunch(source.id, entry);
            return;
          }
          const run = sourceMono
            ? activeVibeRuns(sourceMono.id, {
                includeConversations: true,
              }).find((entry) => entry.sessionId === source.id)
            : undefined;
          if (run) addVibeRunLaunch(run.id, entry);
          if (!sourceTurnId) return;
          const next = sessionsRef.current.map((session) =>
            session.id === source.id
              ? recordVibeSpawnedSession(session, sourceTurnId, entry)
              : session,
          );
          if (
            next.every(
              (session, index) => session === sessionsRef.current[index],
            )
          )
            return;
          sessionsRef.current = next;
          setSessions(next);
        };
        const monitorCompletion = (
          monoId: string,
          sessionId: string,
          requestId: string,
          project: string,
          prompt: string,
        ) => {
          const settle = monoCompletionBatches.current!.watch(
            { monoId, turn: sourceTurn },
            requestId,
            sessionId,
            { awaitAcceptance: true },
          );
          return Object.assign(
            (outcome: ControlOutcome) =>
              settle(
                vibeSessionCompletionResult({
                  requestId,
                  sessionId,
                  project,
                  prompt,
                  outcome,
                  session: sessionsRef.current.find(
                    (session) => session.id === sessionId,
                  ),
                }),
              ),
            { accept: settle.accept, discard: settle.discard },
          );
        };
        const dismissCompletion = (sessionId: string) => {
          if (!isVibeSession(source.id)) return;
          monoCompletionBatches.current!.dismissSession(source.id, sessionId);
          flushSync(() =>
            setSessions((previous) =>
              previous.map((session) =>
                session.id === source.id
                  ? dismissQueuedVibeSessionCompletion(session, sessionId)
                  : session,
              ),
            ),
          );
        };
        const promise = handleAgentApp(
          source,
          payload.requestId,
          payload.action,
          payload.input,
          {
            start: async (launch, id, placement, notifyMonoId) => {
              const rememberLaunch = () => {
                const created =
                  sessionsRef.current.find((session) => session.id === id) ??
                  existing;
                rememberSession({
                  sessionId: id,
                  cwd: created?.cwd ?? launch.cwd,
                  title: created?.title ?? launch.prompt.trim().slice(0, 300),
                  harness: created?.harness ?? launch.harness,
                  model:
                    created?.model ??
                    resolveModel(launch.harness, launch.model).id,
                });
              };
              const open = sessionsRef.current.find(
                (session) => session.id === id,
              );
              const stored = open ? null : await getSession(id);
              const existing = open ?? stored;
              const previous = existing?.blocks.find(
                (block) => block.appRequestId === id,
              );
              if (previous) {
                if (
                  previous.text !== launch.prompt ||
                  (!launch.draft && !!previous.draft)
                )
                  throw new Error(
                    "Request ID was already used for another session launch",
                  );
                rememberLaunch();
                return;
              }
              if (
                existing?.blocks.some(
                  (block) => block.role === "user" && !block.draft,
                )
              ) {
                rememberLaunch();
                return;
              }
              if (existing && sessionDraftBlock(existing))
                throw new Error("Session ID already has a different draft");
              const onSettled = notifyMonoId
                ? monitorCompletion(
                    notifyMonoId,
                    id,
                    id,
                    launch.cwd,
                    launch.prompt,
                  )
                : undefined;
              try {
                // Started sessions wait in the sidebar, under the session
                // that started them, until the user opens one. Only an
                // explicit split, or a reveal from a regular session, puts
                // one in the workspace.
                await launchQuickSessionRef.current(
                  launch,
                  id,
                  placement,
                  onSettled,
                  !!placement || (!isVibeSession(source.id) && launch.reveal),
                );
                rememberLaunch();
                onSettled?.accept();
              } catch (error) {
                onSettled?.discard();
                throw error;
              }
            },
            sessions: async (cwd): Promise<AppSessionListing[]> => {
              const stored = await listSessionsByProject(cwd);
              const byId = new Map<string, AppSessionListing>();
              for (const session of stored) {
                if (session.orchestrationLeadId) continue;
                byId.set(session.id, {
                  id: session.id,
                  title: session.title,
                  harness: session.harness,
                  model: session.model,
                  busy: false,
                  hasDraft: !!session.draft,
                  archived: !!session.archived,
                });
              }
              for (const session of sessionsRef.current) {
                if (
                  session.orchestrationLeadId ||
                  isHabitRun(session.id) ||
                  !sameProjectPath(session.cwd, cwd)
                )
                  continue;
                byId.set(session.id, {
                  id: session.id,
                  title: session.title,
                  harness: session.harness,
                  model: session.model,
                  busy: !!session.busy,
                  hasDraft: !!sessionDraftBlock(session),
                  archived: byId.get(session.id)?.archived ?? false,
                });
              }
              return [...byId.values()];
            },
            session: async (id) => {
              const target =
                sessionsRef.current.find((session) => session.id === id) ??
                (await getSession(id));
              return target &&
                !target.orchestrationLeadId &&
                canAccessProject(target.cwd)
                ? target
                : null;
            },
            readConversation: async (target, options) =>
              isVibeSession(target.id)
                ? readVibeConversation(target, options)
                : sessionConversationPage(target, options),
            send: async (id, prompt, requestId, notifyMonoId) => {
              const target = await ensureOpenSessionRef.current(id);
              if (
                !target ||
                target.orchestrationLeadId ||
                !canAccessProject(target.cwd) ||
                orchestrator.run(id)
              )
                throw new Error("Session is unavailable in this project");
              const rememberFollowUp = () => {
                const current =
                  sessionsRef.current.find((session) => session.id === id) ??
                  target;
                rememberSession({
                  sessionId: id,
                  cwd: current.cwd,
                  title: current.title,
                  harness: current.harness,
                  model: current.model,
                });
              };
              const previous = target.blocks.find(
                (block) => block.appRequestId === requestId,
              );
              if (previous) {
                if (previous.text !== prompt)
                  throw new Error(
                    "Request ID was already used with another prompt",
                  );
                if (previous.draft)
                  throw new Error("Request ID belongs to an unsent draft");
                rememberFollowUp();
                return { alreadySubmitted: true };
              }
              if (target.busy)
                throw new Error("Session is busy; try again when it finishes");
              if (sessionDraftBlock(target))
                throw new Error(
                  "Session already has a draft; send or remove it first",
                );
              const onSettled = notifyMonoId
                ? monitorCompletion(
                    notifyMonoId,
                    id,
                    requestId,
                    target.cwd,
                    prompt,
                  )
                : undefined;
              const accepted = onSettled
                ? await submitWithSettlement({
                    submit: (onSettled) =>
                      submitSessionRef.current(id, prompt, [], {
                        appRequestId: requestId,
                        onSettled,
                      }),
                    onSettled,
                    rejectionMessage:
                      "The monitored follow-up could not start.",
                  })
                : await submitSessionRef.current(id, prompt, [], {
                    appRequestId: requestId,
                  });
              if (!accepted) {
                onSettled?.discard();
                throw new Error("Session could not accept the follow-up");
              }
              rememberFollowUp();
              onSettled?.accept();
              return { alreadySubmitted: false };
            },
            draft: async (id, prompt, requestId) => {
              const target = await ensureOpenSessionRef.current(id);
              if (
                !target ||
                target.orchestrationLeadId ||
                !canAccessProject(target.cwd) ||
                orchestrator.run(id)
              )
                throw new Error("Session is unavailable in this project");
              const previous = target.blocks.find(
                (block) => block.appRequestId === requestId,
              );
              if (previous) {
                if (previous.text !== prompt)
                  throw new Error(
                    "Request ID was already used with another prompt",
                  );
                return { alreadySaved: true, draft: !!previous.draft };
              }
              if (target.busy)
                throw new Error("Session is busy; try again when it finishes");
              if (sessionDraftBlock(target))
                throw new Error(
                  "Session already has a draft; send or remove it first",
                );
              const saved = flushSync(() =>
                saveDraftRef.current(id, prompt, [], requestId),
              );
              if (!saved) throw new Error("Session could not accept a draft");
              return { alreadySaved: false, draft: true };
            },
            stop: async (id) => {
              if (
                removingSessionIds.current.has(id) ||
                switchingWorktrees.current.has(id)
              )
                throw new Error(
                  "Session is being removed or changing worktrees",
                );
              const target = sessionsRef.current.find(
                (session) => session.id === id,
              );
              if (!target) {
                dismissCompletion(id);
                return;
              }
              if (
                target.orchestrationLeadId ||
                !canAccessProject(target.cwd) ||
                isVibeSession(id) ||
                isHabitRun(id)
              )
                throw new Error("Session is unavailable in this project");
              await flushSync(() => stopSessionRef.current(id));
              flushHarnessEvents();
              dismissCompletion(id);
            },
            remove: async (id, mode) => {
              const target = await ensureOpenSessionRef.current(id);
              if (
                !target ||
                target.orchestrationLeadId ||
                !canAccessProject(target.cwd) ||
                isVibeSession(id) ||
                isHabitRun(id)
              )
                throw new Error("Session is unavailable in this project");
              const removed = await removeSessionRef.current(
                id,
                mode,
                true,
                "cli",
              );
              if (!removed)
                throw new Error(
                  `Session could not be ${mode === "archive" ? "archived" : "deleted"}; another session operation is in progress`,
                );
              dismissCompletion(id);
            },
            worktrees: (cwd) => listWorktrees(cwd),
            createWorktree: (cwd, branch, base, existing) =>
              createWorktree(cwd, branch, base, existing),
            notes: () => invoke("notes_list"),
            note: (id) => invoke("notes_get", { id }),
            saveNote: async (note) => {
              const saved = await upsertNote(note);
              window.dispatchEvent(new Event(NOTES_CHANGED_EVENT));
              return saved;
            },
            readGoal: (sessionId) => loadSessionGoal(sessionId),
            signalGoal: (sessionId, outcome, _requestId) => {
              const session = sessionsRef.current.find(
                (entry) => entry.id === sessionId,
              );
              return signalSessionGoal(
                sessionId,
                outcome,
                session
                  ? {
                      cwd: session.cwd,
                      harness: session.harness,
                      providerAccountId: session.providerAccountId,
                      conversationSummary: goalConversationSummary(
                        session.blocks,
                      ),
                    }
                  : undefined,
              );
            },
            listTodos: async () => [...(await loadTodos())],
            createTodo,
            updateTodo: (patch, _requestId) => updateTodo(patch),
            listAutomations,
            runAutomation: (automationId, _requestId) =>
              createManualAutomationRun(automationId),
            setAutomationEnabled: (automation, enabled, _requestId) =>
              setAutomationEnabled(automation, enabled),
            listBackgroundTasks: async (cwd) =>
              sessionsRef.current.flatMap((session) => {
                if (
                  session.orchestrationLeadId ||
                  !sameProjectPath(session.cwd, cwd)
                )
                  return [];
                const title = session.title.trim() || "Background task";
                return normalizeBackgroundTasks(session.backgroundTaskInfos).map(
                  (task) => ({
                    sessionId: session.id,
                    providerTaskId: task.id,
                    title,
                    provider: session.harness,
                    status: task.status,
                  }),
                );
              }),
            stopBackgroundTask: async (sessionId, providerTaskId, _requestId) => {
              const session =
                sessionsRef.current.find((entry) => entry.id === sessionId) ??
                (await getSession(sessionId));
              if (
                !session ||
                session.orchestrationLeadId ||
                !canAccessProject(session.cwd)
              )
                return { stopped: false, reason: "That task is no longer available." };
              return stopSessionBackgroundTask(
                session,
                providerTaskId,
                stopBackgroundTask,
              );
            },
            artifacts: () => invoke("artifacts_list"),
            artifact: getArtifact,
            saveArtifact,
            postArtifact: async (sessionId, card) => {
              const latest = sessionsRef.current.find(
                (session) => session.id === sessionId,
              );
              const anchor =
                sourceTurnId ??
                latest?.blocks
                  .slice()
                  .reverse()
                  .find((block) => block.role === "user")?.id;
              if (
                !latest ||
                !anchor ||
                !latest.blocks.some((block) => block.id === anchor)
              )
                throw new Error(
                  "The artifact's conversation turn is no longer available",
                );
              const updated = recordArtifactCard(latest, anchor, card);
              sessionsRef.current = sessionsRef.current.map((session) =>
                session.id === sessionId ? updated : session,
              );
              setSessions(sessionsRef.current);
              if (!isHabitRun(sessionId)) await upsertSession(updated);
            },
            isMono: (id) => isVibeSession(id),
            isHabitRun: (id) => isHabitRun(id),
            monoOf: (id) => {
              const mono =
                vibeForSession(id) ?? findVibe(habitRunVibe(id) ?? "");
              return (
                mono && {
                  id: mono.id,
                  projects: mono.projects,
                  showStartedSessionsInSidebar:
                    mono.showStartedSessionsInSidebar,
                  ...(mono.useSidebarFolders
                    ? {
                        folder: {
                          name: vibeLook(mono).name,
                          color: mono.color,
                        },
                      }
                    : {}),
                }
              );
            },
            habits: { load: loadHabits, update: updateHabits },
            agentFiles: (monoId) => loadVibeFiles(monoId),
            readAgentFile: (monoId, path) => readAgentFile(monoId, path),
            writeAgentFile: (monoId, path, text, hash) =>
              writeAgentFile(monoId, path, text, hash),
          },
        );
        appReceipts.current.set(key, { signature, promise });
        void promise.catch(() => {
          if (appReceipts.current.get(key)?.promise === promise)
            appReceipts.current.delete(key);
        });
        if (appReceipts.current.size > 256) {
          const first = appReceipts.current.keys().next().value;
          if (first) appReceipts.current.delete(first);
        }
        return promise;
      };
      void handle()
        .then(
          (result) =>
            invoke("control_reply", {
              id: payload.id,
              response: { ok: true, result },
            }),
          (error: unknown) =>
            invoke("control_reply", {
              id: payload.id,
              response: {
                ok: false,
                error: error instanceof Error ? error.message : String(error),
              },
            }),
        )
        .catch(console.error);
    });
    return () => {
      void listening.then(unlistenQuietly);
    };
  }, []);

  const confirmingOrchestration = useRef(new Set<string>());
  const queueWorkerPanes = useCallback(
    (workers: OrchestrationWorkerDetail[]) => {
      // Finished workers are not open; load stored transcripts before the
      // tabs appear so the pane does not flash the empty state.
      void prepareOrchestrationWorkerDetails(workers, {
        openLead: async (leadId) => {
          if (!focusOpenSession(leadId)) await onSelectHistorySession(leadId);
        },
        openWorker: ensureOpenSession,
        hasSession: (id) =>
          sessionsRef.current.some((session) => session.id === id),
      })
        .then((request) => {
          if (request?.workers.length) setWorkerDetailRequest(request);
        })
        .catch(console.error);
    },
    [ensureOpenSession, focusOpenSession, onSelectHistorySession],
  );
  const onOpenWorkerDetails = useCallback(
    (worker: OrchestrationWorkerDetail) => {
      setInspectedWorkerId(worker.sessionId);
      queueWorkerPanes([worker]);
    },
    [queueWorkerPanes],
  );
  useEffect(() => {
    if (!workerDetailRequest) return;
    const { leadId, workers } = workerDetailRequest;
    const tab = tabs.find((entry) => leafIds(entry.layout).includes(leadId));
    if (!tab) {
      // Still opening: this runs again on the commit that lands the lead. If
      // the lead never arrived at all, drop the request rather than let it
      // fire against some later tab change.
      if (!sessionsRef.current.some((entry) => entry.id === leadId)) {
        setWorkerDetailRequest(null);
      }
      return;
    }
    setWorkerDetailRequest(null);
    // Every agent of a run shares one pane, the way files do: `openEditorTab`
    // focuses an open tab, adds to the pane already beside the lead, or splits
    // one off when there is none.
    const cwd =
      sessionsRef.current.find((entry) => entry.id === leadId)?.cwd ??
      projectCwdRef.current;
    const files = workers.map((worker) =>
      newAgentTab(worker.title, cwd, {
        sessionId: worker.sessionId,
        leadId,
        harness: worker.harness,
      }),
    );
    if (
      files[0] &&
      openSurfaceTabFromFleet(
        () => {
          const created = newEditorWorkspaceTab(files[0]);
          return files
            .slice(1)
            .reduce((next, file) => openEditorTab(next, file), created);
        },
        cwd,
        tab.id,
      )
    )
      return;
    setTabs((prev) =>
      prev.map((entry) => {
        if (entry.id !== tab.id) return entry;
        const opened = files.reduce(
          (next, file) => openEditorTab(next, file),
          entry,
        );
        // Leave the first worker focused so View agents lands on the start
        // of the run rather than the last tab added.
        return files[0] ? openEditorTab(opened, files[0]) : opened;
      }),
    );
    setActiveTabId(tab.id);
    setComposerFocused(false);
  }, [tabs, workerDetailRequest, openSurfaceTabFromFleet]);
  return { onCompactContext, onColdResumeChoice, onStop, onKillFleet, onEndTerminalAgentSession, onResumeTurn, onApproval, onQuestionReply, onQuestionInteraction, onOpenApprovalSession, confirmingOrchestration, queueWorkerPanes, onOpenWorkerDetails };
}

export type useWorkspaceLifecycleOutput = ReturnType<typeof useWorkspaceLifecycle>;
