import { type CiRepairRequest, buildCiRepairRequest } from "../../features/inbox/model/ciRepair";
import { type CiRepairOutcome, getCiRepairs, trackCiRepair } from "../../features/inbox/model/ciRepairTracking";
import { decideCiAutoFix } from "../../features/inbox/model/ciAutoFixDecision";
import { getCiAutoFixWatches, unwatchCiAutoFix, updateCiAutoFixWatch } from "../../features/inbox/model/ciAutoFixWatch";
import { fetchGithubCheckDetails, fetchGithubPrChecks, githubActionsJobId, type GithubPrChecks } from "../../features/inbox/model/githubPrChecks";
import { ciRepairSessions } from "../../features/inbox/model/ciRepairSessions";
import { invoke } from "@tauri-apps/api/core";
import { orchestrator } from "../../features/orchestration/model/orchestration";
import { startHealthBeat } from "../../features/orchestration/model/healthBeat";
import { HEALTH_INTERVAL_MS } from "../../features/orchestration/model/workerHealth";
import { validateOrchestrationSettings, withOrchestrationProposal, type OrchestrationProposal } from "../../features/orchestration/model/orchestrationPlan";
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStableValue } from "../../shared/hooks/useStableValue";
import { focusSessionSidebarToggle, type Tab as TitleTab } from "../shell/TitleBar";
import { useInboxActivity } from "../../features/inbox/hooks/useInboxUnseen";
import { saveEnvironmentPanelOpen, saveProjectRailOpen, saveSessionSidebarOpen } from "../../features/settings/model/appearance";
import { IS_MAC } from "../../platform/tauri/platform";
import { gitDiffFiles } from "../../platform/tauri/fs";
import { isFilesystemTab, leaf, leafIds, newEditorWorkspaceTab, newTab, newEditorPane, newSubagentTab, replaceLeafId, splitPane, subagentTabKey, type EditorPane, type WorkspaceTab } from "../../features/workspace/model/layout";
import { clearSubagentBeside, resolveSubagentBesidePlan, type SubagentBesideLink } from "../../features/workspace/model/openSubagentBeside.logic";
import { isPreparingHandoff } from "../../features/sessions/model/handoff";
import { projectName } from "../../shared/lib/paths";
import { loadRecents, isRemoteProjectPath, normalizeProjectPath, projectRailItems, rememberProject, sameProjectPath } from "../../features/projects/model/recents";
import { switchSessionInTab } from "../../features/workspace/model/workspaceTabGroups";
import { canSplitWorkspaceTab, workspaceSessionHost } from "../../features/workspace/model/hostCompatibility";
import { newDefaultSession, sessionDisplayTitle, type LinkedWorkItem, type Session } from "../../features/sessions/model/session";
import { needsYouItems, type NeedsYouItem } from "../../features/sessions/model/needsYou";
import { buildDelegationPrompt, type Todo, type TodoThreadState } from "../../features/todos/model/todo";
import { todoThreadState } from "../../features/todos/model/todoThreadState";
import { projectBoardCards, sessionToBoardInput } from "../../features/board/model/board";
import { updateTodo } from "../../features/todos/model/todoStore";
import type { TodoDelegateTarget } from "../../features/todos/ui/TasksView";
import { upsertSession, type SessionSummary } from "../../features/sessions/data/sessionStore";
import { isOwnChatWorkspace, needsChatWorkspace } from "../../features/sessions/model/chatWorkspace";
import { adjacentItemId } from "../../features/workspace/model/tabKeys";
import { isVibeSession } from "../../features/vibes/model/vibe";
import { isHabitRun } from "../../features/vibes/model/vibeHabits";
import type { SettingsAnchor } from "../../features/settings/ui/SettingsView";
import { OPEN_CONNECTIONS_EVENT, OPEN_REMOTE_PROJECT_EVENT, rememberRemoteSession, remoteSessionFor } from "../../features/connections/model/connections";
import type { ConnectableInboxSource } from "../../features/inbox/model/inboxFilters";
import type { InboxItem } from "../../features/inbox/model/githubTasks";
import { linkedWorkItemFromInboxItem } from "../../features/sessions/model/sessionWorkItem";
import { loadAutosave, loadCanvasEnabled, loadNotesEnabled, loadKeybindingOverrides, saveSettingsSection, type SettingsSectionId } from "../../features/settings/model/settings";
import { historyWithLiveSessions, sameSessionSummaries, summaryFromSession } from "../../features/sessions/data/sessionHistory";
import { confirmReload } from "../model/appLifecycle";
import { titleTabsEqual, toTitleTab } from "../workspaceHelpers";
import type { WorkspacePropsInput } from "../model/workspaceTypes";
import type { useWorkspaceCoreOutput } from "./useWorkspaceCore";
import type { useWorkspaceTabsOutput } from "./useWorkspaceTabs";
import type { useWorkspaceFilesOutput } from "./useWorkspaceFiles";
import type { useWorkspaceSessionsOutput } from "./useWorkspaceSessions";
import type { useWorkspaceTurnsOutput } from "./useWorkspaceTurns";
import type { useWorkspaceAutomationOutput } from "./useWorkspaceAutomation";
import type { useWorkspaceLifecycleOutput } from "./useWorkspaceLifecycle";

export function useWorkspaceActions(input: WorkspacePropsInput & useWorkspaceCoreOutput & useWorkspaceTabsOutput & useWorkspaceFilesOutput & useWorkspaceSessionsOutput & useWorkspaceTurnsOutput & useWorkspaceAutomationOutput & useWorkspaceLifecycleOutput) {
  const { subagentBesideRequest, sessionsRef, tabs, openSurfaceTabFromFleet, focusOpenSession, onSelectHistorySession, setTabs, setActiveTabId, setComposerFocused, tabsRef, inspectedWorkerId, setInspectedWorkerId, onOpenWorkerDetails, setSessions, onOpenApprovalSession, queueWorkerPanes, confirmingOrchestration, onSubmit, setHubsViewOpen, setSearchViewOpen, setInboxViewOpen, setNotesViewOpen, setCanvasViewOpen, setAutomationsViewOpen, setAgentsViewOpen, setTasksViewOpen, setBoardViewOpen, setPluginsViewOpen, setUsageViewOpen, deckProjectTabs, sessions, dirtyFiles, unseenFinishedIds, tabProjectsRef, history, promptableSessions, sidebarCwd, projectBranches, orchestrationRuns, tasksViewOpen, boardViewOpen, projectCwd, todos, activeSessionId, recents, onInboxAppeared, linkedSessionUpdatesRef, storedLinkedSessions, setSessionSidebarMaximized, setSessionSidebarOpen, setProjectRailOpen, setEnvironmentOpen, setFilePickerInitialQuery, setFilePickerResetToken, setFilePickerOpen, dirtyFilesRef, setSidebarTab, setFilesSearchOpen, setSearchFocusToken, workspaceNavigation, closeMonoView, setSettingsOpen, searchViewOpenRef, searchReturnFocus, setSearchViewFocusToken, linkedWorkItemPanelRequest, setLinkedWorkItemPanels, ensureOpenSession, sessionDefaults, setLibraryOpen, appendTab, submitSession, setProjectCwd, setRecents, settingsOpenRef, settingsReturnViewRef, hubsViewOpenRef, inboxViewOpenRef, notesViewOpenRef, canvasViewOpenRef, tasksViewOpenRef, boardViewOpenRef, automationsViewOpenRef, agentsViewOpenRef, pluginsViewOpenRef, usageViewOpenRef, setSettingsSection, setSettingsAnchor, setNotificationProjectPath, setNotificationSettingsRequest, settingsOpen, hubsViewOpen, searchViewOpen, inboxViewOpen, notesViewOpen, canvasViewOpen, automationsViewOpen, agentsViewOpen, pluginsViewOpen, usageViewOpen, monoViewIdRef, onVisitBack, onVisitForward, dockVisible, setProjectTerminalFocused, sessionNavigationIdsRef, activeTabIdRef, sessionNavigationEpoch, onSelectRemoteSession, onPrefetchHistorySession, revealLinkedSessionUpdate, projectCwdRef, onSelectProject, activateTab, onNewFocused, onNewSession, onArchiveFocusedSession, onAddBrowserTab, onBrowserCloseActiveTab, onBrowserActivateTabIndex, onCloseOtherTabs, onCloseAllTabs, onCloseFocused, onNext, onPrev, onActivate, onSplit, onFocusDir, onToggleMono, pickProject, onNewTerminal, onNewTerminalTab, onToggleProjectTerminal, onCaptureScreenshot, onOpenWorkingTreeDiff, onOpenFile } = input;

  // A subagent opens beside the surface that launched it (A4, Option 2): the
  // pure planner picks focus / swap / split / create, and the executor lands
  // the read-only pane with the same primitives the worker panes use. The run
  // stays agentRun metadata on the parent's block — no session is created.
  useEffect(() => {
    if (!subagentBesideRequest) return;
    const { hostSessionId, parentSessionId, blockId, token } =
      subagentBesideRequest;
    const targetKey = subagentTabKey(parentSessionId, blockId);
    const session = sessionsRef.current.find(
      (entry) => entry.id === parentSessionId,
    );
    const block = session?.blocks.find((entry) => entry.id === blockId);
    if (!session || !block?.agentRun) {
      clearSubagentBeside(token);
      return;
    }
    // Resolves a subagent key to its link, and an on-screen leaf id to the
    // link of the subagent pane it shows. Sessions and files resolve to null.
    const parseKey = (key: string) => {
      const rest = key.slice("subagent:".length);
      const at = rest.indexOf(":");
      return at < 0
        ? null
        : { parentSessionId: rest.slice(0, at), blockId: rest.slice(at + 1) };
    };
    const linkOfBlock = (owner: string, runBlockId: string) => {
      const ownerSession = sessionsRef.current.find(
        (entry) => entry.id === owner,
      );
      const runBlock = ownerSession?.blocks.find(
        (entry) => entry.id === runBlockId,
      );
      return runBlock?.agentRun
        ? { parentSessionId: owner, sourceBlockId: runBlockId }
        : null;
    };
    const readLinkFor =
      (tab: WorkspaceTab | null) =>
      (key: string): SubagentBesideLink | null => {
        if (key.startsWith("subagent:")) {
          const parsed = parseKey(key);
          return parsed
            ? linkOfBlock(parsed.parentSessionId, parsed.blockId)
            : null;
        }
        const pane = tab?.editorPanes.find((entry) => entry.id === key);
        if (!pane) return null;
        const file =
          pane.files.find(
            (entry) => entry.id === pane.activeFileId && entry.subagent,
          ) ?? pane.files.find((entry) => entry.subagent);
        return file?.subagent
          ? {
              parentSessionId: file.subagent.parentSessionId,
              sourceBlockId: file.subagent.blockId,
            }
          : null;
      };
    const identityOf = (tab: WorkspaceTab, leafId: string): string => {
      const link = readLinkFor(tab)(leafId);
      return link
        ? subagentTabKey(link.parentSessionId, link.sourceBlockId)
        : leafId;
    };
    const tab =
      tabs.find((entry) =>
        leafIds(entry.layout).some(
          (id) => identityOf(entry, id) === hostSessionId,
        ),
      ) ?? null;
    const plan = resolveSubagentBesidePlan({
      targetKey,
      hostSessionId,
      tab,
      readLink: readLinkFor(tab),
    });
    clearSubagentBeside(token);
    const file = newSubagentTab(
      block.agentRun.name || "Subagent",
      session.cwd,
      {
        parentSessionId,
        blockId,
      },
    );
    if (session.fleet && plan.kind !== "navigate") {
      if (!tab) return;
      openSurfaceTabFromFleet(
        () => newEditorWorkspaceTab(file),
        session.cwd,
        tab.id,
      );
      return;
    }
    switch (plan.kind) {
      case "navigate":
        if (!focusOpenSession(parentSessionId)) {
          void onSelectHistorySession(parentSessionId);
        }
        return;
      case "focus-pane":
        setTabs((prev) =>
          prev.map((entry) =>
            entry.id !== plan.tabId
              ? entry
              : {
                  ...entry,
                  focusedId: plan.paneId,
                  diffFocused: false,
                  editorPanes: entry.editorPanes.map((pane) => {
                    if (pane.id !== plan.paneId) return pane;
                    const match = pane.files.find(
                      (entry) =>
                        entry.subagent &&
                        subagentTabKey(
                          entry.subagent.parentSessionId,
                          entry.subagent.blockId,
                        ) === targetKey,
                    );
                    return match ? { ...pane, activeFileId: match.id } : pane;
                  }),
                },
          ),
        );
        setActiveTabId(plan.tabId);
        setComposerFocused(false);
        return;
      case "replace-pane":
        setTabs((prev) =>
          prev.map((entry) => {
            if (entry.id !== plan.tabId) return entry;
            const pane = entry.editorPanes.find(
              (entryPane) => entryPane.id === plan.paneId,
            );
            if (pane) {
              // Swap the run in place: the pane's old subagent tabs go, any
              // files beside them stay. Swap, never stack.
              const files = [
                ...pane.files.filter((entry) => !entry.subagent),
                file,
              ];
              return {
                ...entry,
                focusedId: pane.id,
                diffFocused: false,
                editorPanes: entry.editorPanes.map((entryPane) =>
                  entryPane.id === pane.id
                    ? { ...entryPane, files, activeFileId: file.id }
                    : entryPane,
                ),
              };
            }
            // The leaf is a chat or another surface: the pane beside the
            // launcher takes the run, so the launcher stays on screen.
            const next = newEditorPane(file);
            return {
              ...entry,
              layout: replaceLeafId(entry.layout, plan.paneId, next.id),
              focusedId: next.id,
              diffFocused: false,
              editorPanes: [...entry.editorPanes, next],
              terminalPanes: (entry.terminalPanes ?? []).filter(
                (entryPane) => entryPane.id !== plan.paneId,
              ),
              browserPanes: (entry.browserPanes ?? []).filter(
                (entryPane) => entryPane.id !== plan.paneId,
              ),
              canvasPanes: (entry.canvasPanes ?? []).filter(
                (entryPane) => entryPane.id !== plan.paneId,
              ),
            };
          }),
        );
        setActiveTabId(plan.tabId);
        setComposerFocused(false);
        return;
      case "split-pane": {
        const tab = tabsRef.current.find((entry) => entry.id === plan.tabId);
        if (!tab || !canSplitWorkspaceTab(tab, sessionsRef.current)) return;
        const next = newEditorPane(file);
        setTabs((prev) =>
          prev.map((entry) =>
            entry.id !== plan.tabId
              ? entry
              : {
                  ...entry,
                  layout: splitPane(
                    entry.layout,
                    plan.paneId,
                    plan.dir,
                    next.id,
                  ),
                  focusedId: next.id,
                  diffFocused: false,
                  editorPanes: [...entry.editorPanes, next],
                },
          ),
        );
        setActiveTabId(plan.tabId);
        setComposerFocused(false);
        return;
      }
      case "create-split": {
        const rightPane = newEditorPane(file);
        const source = plan.sourceSessionId;
        const sourceIsRun = source.startsWith("subagent:");
        if (plan.tabId) {
          const tab = tabsRef.current.find((entry) => entry.id === plan.tabId);
          if (!tab || !canSplitWorkspaceTab(tab, sessionsRef.current)) return;
        } else {
          const sourceSessionId = sourceIsRun
            ? (parseKey(source)?.parentSessionId ?? parentSessionId)
            : source;
          const sourceSession = sessionsRef.current.find(
            (entry) => entry.id === sourceSessionId,
          );
          if (
            workspaceSessionHost(sourceSessionId, sourceSession?.cwd) !== "local"
          )
            return;
        }
        const buildTab = (entry: WorkspaceTab | null): WorkspaceTab => {
          let leftPane: EditorPane | null = null;
          let leftId: string;
          if (sourceIsRun) {
            const existing = entry?.editorPanes.find((pane) =>
              pane.files.some(
                (paneFile) =>
                  paneFile.subagent &&
                  subagentTabKey(
                    paneFile.subagent.parentSessionId,
                    paneFile.subagent.blockId,
                  ) === source,
              ),
            );
            if (existing) {
              leftId = existing.id;
            } else {
              const parsed = parseKey(source);
              const owner = parsed
                ? sessionsRef.current.find(
                    (sessionEntry) =>
                      sessionEntry.id === parsed.parentSessionId,
                  )
                : undefined;
              const runBlock = owner?.blocks.find(
                (entryBlock) => entryBlock.id === parsed?.blockId,
              );
              leftPane = newEditorPane(
                newSubagentTab(
                  runBlock?.agentRun?.name || "Subagent",
                  owner?.cwd ?? session.cwd,
                  {
                    parentSessionId: parsed?.parentSessionId ?? parentSessionId,
                    blockId: parsed?.blockId ?? blockId,
                  },
                ),
              );
              leftId = leftPane.id;
            }
          } else {
            leftId = source;
          }
          const base = entry ?? newTab(leftId);
          const layout = leafIds(base.layout).includes(leftId)
            ? splitPane(base.layout, leftId, "right", rightPane.id)
            : {
                type: "split" as const,
                id: crypto.randomUUID(),
                dir: "right" as const,
                children: [leaf(leftId), leaf(rightPane.id)],
                sizes: [0.5, 0.5],
              };
          const keptPanes = base.editorPanes.filter((pane) =>
            leafIds(layout).includes(pane.id),
          );
          return {
            ...base,
            layout,
            focusedId: rightPane.id,
            diffFocused: false,
            editorPanes: [
              ...keptPanes,
              ...(leftPane ? [leftPane] : []),
              rightPane,
            ],
          };
        };
        if (plan.tabId) {
          const tabId = plan.tabId;
          setTabs((prev) =>
            prev.map((entry) => (entry.id === tabId ? buildTab(entry) : entry)),
          );
          setActiveTabId(tabId);
        } else {
          // The host is not open in any tab: land a fresh split tab.
          if (
            !sourceIsRun &&
            !sessionsRef.current.some((entry) => entry.id === source)
          ) {
            return;
          }
          const created = buildTab(null);
          setTabs((prev) => [...prev, created]);
          setActiveTabId(created.id);
        }
        setComposerFocused(false);
        return;
      }
    }
  }, [tabs, subagentBesideRequest, openSurfaceTabFromFleet]);
  const orchestrationWorkers = useMemo(
    () => ({
      selectedId: inspectedWorkerId,
      inspect: setInspectedWorkerId,
      openDetails: onOpenWorkerDetails,
    }),
    [inspectedWorkerId, onOpenWorkerDetails],
  );
  const updateOrchestrationCard = useCallback(
    (leadId: string, blockId: string, proposal: OrchestrationProposal) => {
      const next = sessionsRef.current.map((session) =>
        session.id === leadId
          ? withOrchestrationProposal(session, blockId, proposal)
          : session,
      );
      sessionsRef.current = next;
      setSessions(next);
      return next.find((session) => session.id === leadId);
    },
    [],
  );
  const orchestrationActions = useMemo(
    () => ({
      open: onOpenApprovalSession,
      openAgents: queueWorkerPanes,
      update: (
        leadId: string,
        blockId: string,
        edited: OrchestrationProposal,
      ) => {
        const session = sessionsRef.current.find(
          (entry) => entry.id === leadId,
        );
        const proposal = session?.blocks.find(
          (block) => block.id === blockId,
        )?.orchestration;
        if (
          !session ||
          session.busy ||
          proposal?.status !== "ready" ||
          confirmingOrchestration.current.has(leadId)
        )
          return;
        // Keep the discovered catalog authoritative while allowing task and parallelism edits.
        const settings = validateOrchestrationSettings({
          ...proposal.settings,
          maxWorkers: edited.settings.maxWorkers,
        });
        updateOrchestrationCard(leadId, blockId, {
          ...proposal,
          settings,
          tasks: edited.tasks,
        });
      },
      confirm: async (leadId: string, blockId: string) => {
        if (confirmingOrchestration.current.has(leadId)) return;
        confirmingOrchestration.current.add(leadId);
        let proposal: OrchestrationProposal | undefined;
        try {
          await orchestrator.hydrate(leadId);
          const session = sessionsRef.current.find(
            (entry) => entry.id === leadId,
          );
          proposal = session?.blocks.find(
            (block) => block.id === blockId,
          )?.orchestration;
          if (!session || session.busy || proposal?.status !== "ready")
            throw new Error(
              "Wait for the proposal to finish before confirming.",
            );
          if (
            session.harness !== proposal.author.harness ||
            session.model !== proposal.author.model
          )
            throw new Error(
              "The lead model has changed. Switch back to the model shown on this card, or generate a new proposal.",
            );
          const starting = updateOrchestrationCard(leadId, blockId, {
            ...proposal,
            status: "starting",
          })!;
          // Save the edited card before anything can execute.
          await upsertSession(starting);
          await orchestrator.startApproved(leadId, blockId, proposal);
          updateOrchestrationCard(leadId, blockId, {
            ...proposal,
            status: "approved",
          });
        } catch (error) {
          if (proposal)
            updateOrchestrationCard(leadId, blockId, {
              ...proposal,
              status: "ready",
            });
          throw error;
        } finally {
          confirmingOrchestration.current.delete(leadId);
        }
      },
      retry: (leadId: string, blockId: string) => {
        const session = sessionsRef.current.find(
          (entry) => entry.id === leadId,
        );
        const proposal = session?.blocks.find(
          (block) => block.id === blockId,
        )?.orchestration;
        if (!session || session.busy || !proposal) return;
        onSubmit(leadId, proposal.request, [], {
          intent: "orchestrate",
          orchestrationRetry: proposal,
        });
      },
    }),
    [
      onOpenApprovalSession,
      queueWorkerPanes,
      onSubmit,
      updateOrchestrationCard,
    ],
  );

  const onSelectLiveAgent = useCallback(
    (sessionId: string) => {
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
      onOpenApprovalSession(sessionId);
    },
    [onOpenApprovalSession],
  );

  const orderedTitleTabs: TitleTab[] = deckProjectTabs.map((tab) =>
    toTitleTab(tab, sessions, dirtyFiles, unseenFinishedIds),
  );
  tabProjectsRef.current = new Map(
    orderedTitleTabs.map((tab) => [tab.id, tab.project]),
  );
  const titleTabsRef = useRef(orderedTitleTabs);
  if (!titleTabsEqual(titleTabsRef.current, orderedTitleTabs)) {
    titleTabsRef.current = orderedTitleTabs;
  }
  const titleTabs = titleTabsRef.current;

  const sidebarHistoryRows = useMemo(
    () =>
      historyWithLiveSessions(
        history,
        // A habit's hidden run is never one of the project's chats.
        promptableSessions,
        sidebarCwd,
        {
          ...(projectBranches?.current
            ? { branch: projectBranches.current }
            : {}),
          ...(sidebarCwd && sidebarCwd !== "~"
            ? { repo: projectName(sidebarCwd) }
            : {}),
        },
        orchestrationRuns,
      ),
    [
      history,
      projectBranches,
      promptableSessions,
      sidebarCwd,
      orchestrationRuns,
    ],
  );
  const sidebarHistory = useStableValue(
    sidebarHistoryRows,
    sameSessionSummaries,
  );
  const taskThreadStates = useMemo(() => {
    const states = new Map<string, TodoThreadState>();
    if (!tasksViewOpen && !boardViewOpen) return states;
    for (const session of sessions) {
      const state = todoThreadState(session);
      if (state) states.set(session.id, state);
    }
    return states;
  }, [sessions, tasksViewOpen, boardViewOpen]);
  const taskSessionOptions = useMemo(
    () =>
      sessions
        .filter((session) => !session.inboxAsk)
        .map((session) => ({
          id: session.id,
          title: sessionDisplayTitle(session.title, session.harness),
        })),
    [sessions],
  );
  const [boardNow, setBoardNow] = useState(() => Date.now());
  useEffect(() => {
    if (!boardViewOpen) return;
    setBoardNow(Date.now());
    const timer = setInterval(() => setBoardNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [boardViewOpen]);
  const boardCards = useMemo(() => {
    if (!boardViewOpen) return [];
    const scoped = sessions.filter(
      (session) =>
        sameProjectPath(session.cwd, projectCwd) &&
        !isVibeSession(session.id) &&
        !session.ephemeral &&
        !isHabitRun(session.id) &&
        !session.orchestrationLeadId &&
        !session.sidebarHidden &&
        !session.inboxAsk,
    );
    const scopedTodos = todos.filter(
      (todo) => todo.projectId !== null && sameProjectPath(todo.projectId, projectCwd),
    );
    return projectBoardCards(
      scoped.map(sessionToBoardInput),
      scopedTodos,
      taskThreadStates,
      boardNow,
    );
  }, [sessions, todos, taskThreadStates, projectCwd, boardViewOpen, boardNow]);
  // The thread on screen never asks for attention; its own pane shows it.
  const needsYou = useMemo(
    () =>
      needsYouItems(promptableSessions, {
        unseenFinishedIds,
        updatedAtById: new Map(
          sidebarHistory.map((session) => [session.id, session.updatedAt]),
        ),
        excludeSessionIds: activeSessionId
          ? new Set([activeSessionId])
          : undefined,
      }),
    [promptableSessions, unseenFinishedIds, sidebarHistory, activeSessionId],
  );
  const onOpenNeedsYouItem = useCallback(
    (item: NeedsYouItem) => {
      void onSelectHistorySession(item.sessionId);
    },
    [onSelectHistorySession],
  );
  const {
    unseen: inboxUnseen,
    linkedSessionUpdateIds,
    linkedSessionUpdates,
  } = useInboxActivity(recents, sidebarCwd, sidebarHistory, {
    onAppeared: onInboxAppeared,
  });
  linkedSessionUpdatesRef.current = linkedSessionUpdates;
  const inboxRelatedSessions = useMemo(() => {
    const byId = new Map<string, SessionSummary>();
    for (const session of storedLinkedSessions) byId.set(session.id, session);
    for (const session of history) {
      if (session.linkedWorkItem) byId.set(session.id, session);
    }
    for (const session of sessions) {
      if (session.inboxAsk || !session.linkedWorkItem) continue;
      const current = byId.get(session.id);
      const summary = summaryFromSession(session);
      byId.set(
        session.id,
        current
          ? {
              ...current,
              harness: summary.harness,
              model: summary.model,
              runtimeMode: summary.runtimeMode,
              title: summary.title,
              cwd: summary.cwd,
              linkedWorkItem: summary.linkedWorkItem,
            }
          : summary,
      );
    }
    return [...byId.values()].sort(
      (a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id),
    );
  }, [history, sessions, storedLinkedSessions]);
  const repairSessions = useMemo(
    () => ciRepairSessions(history, sessions),
    [history, sessions],
  );
  const openProjectSessionRows = useMemo(
    () =>
      sessions
        .filter(
          (session) =>
            !session.inboxAsk &&
            !session.ephemeral &&
            !session.orchestrationLeadId &&
            sameProjectPath(session.cwd, sidebarCwd),
        )
        .map((session) =>
          summaryFromSession(session, {
            ...(projectBranches?.current
              ? { branch: projectBranches.current }
              : {}),
            ...(sidebarCwd && sidebarCwd !== "~"
              ? { repo: projectName(sidebarCwd) }
              : {}),
          }),
        ),
    [projectBranches, sessions, sidebarCwd],
  );
  const openProjectSessions = useStableValue(
    openProjectSessionRows,
    sameSessionSummaries,
  );

  const recentSessionRows = useMemo(() => {
    const byId = new Map<string, SessionSummary>();
    for (const row of history) {
      if (!row.orchestrationLeadId) byId.set(row.id, row);
    }
    for (const session of sessions) {
      if (session.inboxAsk || session.ephemeral || session.orchestrationLeadId) continue;
      const previous = byId.get(session.id);
      const live = summaryFromSession(session);
      byId.set(session.id, previous ? { ...live, archived: previous.archived, pinned: previous.pinned, updatedAt: previous.updatedAt } : live);
    }
    return [...byId.values()].filter((row) => !row.archived && !row.sidebarHidden)
      .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  }, [history, sessions]);

  const generalSessionRows = useMemo(
    () => recentSessionRows.filter(row => needsChatWorkspace(row.cwd) || isOwnChatWorkspace(row.cwd, row.id)),
    [recentSessionRows],
  );

  const onToggleSessionSidebarMaximized = useCallback(() => {
    setSessionSidebarMaximized((value) => !value);
  }, []);

  const onToggleSessionSidebar = useCallback(() => {
    setSessionSidebarOpen((open) => {
      const next = !open;
      saveSessionSidebarOpen(next);
      return next;
    });
    // The clicked toggle unmounts; keep keyboard focus on its replacement.
    focusSessionSidebarToggle();
  }, []);

  const onToggleSidebar = useCallback(() => {
    setProjectRailOpen((open) => {
      const next = !open;
      saveProjectRailOpen(next);
      return next;
    });
  }, []);

  const onToggleEnvironment = useCallback(() => {
    setEnvironmentOpen((open) => {
      const next = !open;
      saveEnvironmentPanelOpen(next);
      return next;
    });
  }, []);

  const onToggleSessionSidebarShortcut = onToggleSessionSidebar;

  const onToggleProjectRail = useCallback(() => {
    setProjectRailOpen((open) => {
      const next = !open;
      saveProjectRailOpen(next);
      return next;
    });
  }, []);

  const onGoToFile = useCallback(() => {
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
    setFilePickerInitialQuery("");
    setFilePickerResetToken((token) => token + 1);
    setFilePickerOpen(true);
  }, []);
  const onOpenCommandPalette = useCallback(() => {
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
    setFilePickerInitialQuery(">");
    setFilePickerResetToken((token) => token + 1);
    setFilePickerOpen(true);
  }, []);
  const onReload = useCallback(() => {
    void (async () => {
      if (!(await confirmReload(dirtyFilesRef.current.size > 0))) return;
      window.location.reload();
    })();
  }, []);

  const onFindInProject = useCallback(() => {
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
    setSidebarTab("files");
    setFilesSearchOpen(true);
    setSearchFocusToken((token) => token + 1);
  }, []);

  const onOpenHubs = useCallback(() => {
    workspaceNavigation.cancel();
    startTransition(() => {
      closeMonoView();
      setFilePickerOpen(false);
      setSettingsOpen(false);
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
      setHubsViewOpen(true);
    });
  }, []);

  const onOpenSearch = useCallback((trigger?: HTMLElement) => {
    if (!searchViewOpenRef.current) {
      searchReturnFocus.current =
        trigger instanceof HTMLElement
          ? trigger
          : document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
    }
    setFilePickerOpen(false);
    setSearchViewOpen(true);
    setSearchViewFocusToken((token) => token + 1);
  }, []);

  const onLeaveSearch = useCallback((restoreFocus = true) => {
    const target = searchReturnFocus.current;
    searchReturnFocus.current = null;
    setSearchViewOpen(false);
    if (restoreFocus && target) {
      requestAnimationFrame(() => {
        if (target.isConnected && document.activeElement === document.body) {
          target.focus({ preventScroll: true });
        }
      });
    }
  }, []);

  const onOpenInbox = useCallback(() => {
    workspaceNavigation.cancel();
    startTransition(() => {
      closeMonoView();
      setFilePickerOpen(false);
      setSettingsOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setNotesViewOpen(false);
      setCanvasViewOpen(false);
      setAutomationsViewOpen(false);
      setAgentsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);
      setInboxViewOpen(true);
    });
  }, []);

  const onOpenLinkedWorkItem = useCallback(
    (item: LinkedWorkItem, sessionId: string) => {
      const request = linkedWorkItemPanelRequest.current + 1;
      linkedWorkItemPanelRequest.current = request;
      setFilePickerOpen(false);
      setSettingsOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setNotesViewOpen(false);
      setCanvasViewOpen(false);
      setAutomationsViewOpen(false);
      setAgentsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);
      setInboxViewOpen(false);
      const cwd =
        sessionsRef.current.find((session) => session.id === sessionId)?.cwd ??
        history.find((session) => session.id === sessionId)?.cwd ??
        sidebarCwd;
      void onSelectHistorySession(sessionId).then(() => {
        if (linkedWorkItemPanelRequest.current !== request) return;
        if (!sessionsRef.current.some((session) => session.id === sessionId)) {
          return;
        }
        setLinkedWorkItemPanels((current) => {
          const next = new Map(current);
          // Reinsert the panel so it wins if this workspace tab contains
          // multiple sessions with remembered panels.
          next.delete(sessionId);
          next.set(sessionId, { item, sessionId, cwd });
          return next;
        });
      });
    },
    [history, onSelectHistorySession, sidebarCwd],
  );

  const onLeaveInbox = useCallback(() => {
    setInboxViewOpen(false);
  }, []);

  const onOpenInboxSession = useCallback(
    (sessionId: string) => {
      setHubsViewOpen(false);
      setInboxViewOpen(false);
      void onSelectHistorySession(sessionId);
    },
    [onSelectHistorySession],
  );

  /** One CI repair, manual or watched: aim it at a chat and start the turn. */
  const dispatchCiRepair = useCallback(
    async (
      cwd: string,
      request: CiRepairRequest,
      sessionId?: string,
      title?: string,
      onSettled?: (outcome: CiRepairOutcome) => void,
      linkedWorkItem?: Session["linkedWorkItem"],
    ) => {
      if (!cwd) throw new Error("Choose a local project for this PR first.");
      let session = sessionId ? await ensureOpenSession(sessionId) : undefined;
      if (
        sessionId &&
        (!session ||
          session.inboxAsk ||
          session.orchestrationLeadId ||
          !sameProjectPath(session.cwd, cwd))
      ) {
        throw new Error("Choose a chat from this project.");
      }
      if (
        session &&
        (session.busy || session.pendingSwitch || isPreparingHandoff(session))
      ) {
        throw new Error(
          "This chat is busy. Choose another chat or start a new one.",
        );
      }
      if (!session) {
        session = {
          ...newDefaultSession(cwd, sessionDefaults?.runtimeMode),
          title: title ?? `Fix CI: ${request.text}`,
          ...(linkedWorkItem ? { linkedWorkItem } : {}),
        };
        const next = [...sessionsRef.current, session];
        sessionsRef.current = next;
        setSessions(next);
      }
      const repairSessionId = session.id;
      trackCiRepair(cwd, request, repairSessionId, (settle) =>
        onSubmit(repairSessionId, request.text, [], {
          ciRepair: request,
          noteCard: undefined,
          handoffCard: undefined,
          onSettled: (outcome) => {
            settle(outcome.status);
            onSettled?.(outcome.status);
          },
        }),
      );
      return repairSessionId;
    },
    [ensureOpenSession, onSubmit, sessionDefaults?.runtimeMode],
  );

  const onRepairChecks = useCallback(
    async (item: InboxItem, request: CiRepairRequest, sessionId?: string) => {
      const cwd = item.projectPath;
      if (!cwd) throw new Error("Choose a local project for this PR first.");
      const session = await dispatchCiRepair(
        cwd,
        request,
        sessionId,
        `Fix CI #${item.number}: ${item.title}`,
        undefined,
        linkedWorkItemFromInboxItem(item) ?? undefined,
      );
      setInboxViewOpen(false);
      setNotesViewOpen(false);
      setCanvasViewOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      await onSelectHistorySession(session);
    },
    [dispatchCiRepair, onSelectHistorySession],
  );

  // The CI auto-fix watcher: one sweep a minute over the watched PRs, in the
  // same visibility-gated shape as the automation claim loop.
  const ciAutoFixSweeping = useRef(false);
  const runCiAutoFixSweep = useCallback(async () => {
    if (ciAutoFixSweeping.current) return;
    const watches = getCiAutoFixWatches().filter(
      (watch) => watch.status === "watching",
    );
    if (watches.length === 0) return;
    ciAutoFixSweeping.current = true;
    try {
      for (const watch of watches) {
        const session = watch.sessionId
          ? sessionsRef.current.find((entry) => entry.id === watch.sessionId)
          : undefined;
        if (watch.sessionId && !session) {
          updateCiAutoFixWatch(watch.id, {
            status: "paused",
            pauseReason: "session-gone",
          });
          continue;
        }
        const sessionBusy = !!session && isPreparingHandoff(session);
        let checks: GithubPrChecks;
        try {
          checks = await fetchGithubPrChecks(
            watch.cwd,
            watch.repo,
            watch.number,
          );
        } catch {
          // Unreachable remote or auth lapse: retry on the next sweep.
          continue;
        }
        if (checks.checks.length === 0) continue;
        // Cancelled check runs are failures too: a cancelled-only run reads
        // green otherwise and resets the watch instead of fixing.
        const failed = checks.checks.filter(
          (check) => check.state === "fail" || check.state === "cancel",
        );
        // A tracked repair still running for this PR owns it; the watcher
        // must never double-dispatch alongside the manual flow.
        const manualRepairActive = getCiRepairs().some(
          (repair) =>
            repair.phase === "running" &&
            repair.repo === watch.repo &&
            repair.number === watch.number,
        );
        let treeClean = true;
        try {
          treeClean = (await gitDiffFiles(watch.cwd)).files.length === 0;
        } catch {
          // Unreadable tree: let the fix path surface the real error.
        }
        const decision = decideCiAutoFix({
          prState: checks.state,
          checksSettled: checks.checks.every(
            (check) => check.state !== "pending",
          ),
          failedChecks: failed.length,
          headOid: checks.headOid,
          attempts: watch.attempts,
          lastHandledHeadOid: watch.lastHandledHeadOid,
          lastFixFinishedAtMs: watch.lastFixFinishedAtMs,
          watchUpdatedAtMs: watch.updatedAt,
          treeClean,
          sessionBusy: Boolean(
            sessionBusy || (session && (session.busy || session.pendingSwitch)),
          ),
          nowMs: Date.now(),
        });
        if (decision.action === "reset") {
          updateCiAutoFixWatch(watch.id, {
            attempts: 0,
            lastHandledHeadOid: null,
            lastFixFinishedAtMs: null,
            status: "watching",
            pauseReason: undefined,
          });
          continue;
        }
        if (decision.action === "wait" || manualRepairActive) continue;
        if (decision.action === "pause" || decision.action === "disable") {
          if (decision.action === "disable")
            unwatchCiAutoFix(watch.repo, watch.number);
          else
            updateCiAutoFixWatch(watch.id, {
              status: "paused",
              pauseReason: decision.reason,
            });
          continue;
        }
        const evidence = await Promise.all(
          failed.slice(0, 6).map(async (check) => {
            const jobId = githubActionsJobId(check.url, watch.repo);
            const details = jobId
              ? await fetchGithubCheckDetails(
                  watch.cwd,
                  watch.repo,
                  jobId,
                ).catch(() => undefined)
              : undefined;
            return { ...check, details };
          }),
        );
        const request = buildCiRepairRequest({
          repo: watch.repo,
          number: watch.number,
          headOid: checks.headOid,
          evidence,
        });
        try {
          await dispatchCiRepair(
            watch.cwd,
            request,
            watch.sessionId ?? undefined,
            `Watched CI fix #${watch.attempts + 1}: ${watch.repo} PR #${watch.number}`,
            () => {
              updateCiAutoFixWatch(watch.id, {
                lastFixFinishedAtMs: Date.now(),
              });
            },
          );
          updateCiAutoFixWatch(watch.id, {
            attempts: watch.attempts + 1,
            lastHandledHeadOid: checks.headOid,
          });
        } catch {
          // The chat went busy between the check and the dispatch; the next
          // sweep re-decides from fresh state.
        }
      }
    } finally {
      ciAutoFixSweeping.current = false;
    }
  }, [dispatchCiRepair]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void runCiAutoFixSweep();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [runCiAutoFixSweep]);

  useEffect(() => {
    return startHealthBeat(() => orchestrator.healthTick(), HEALTH_INTERVAL_MS);
  }, []);

  const onOpenNotes = useCallback(() => {
    workspaceNavigation.cancel();
    if (!loadNotesEnabled()) return;
    startTransition(() => {
      closeMonoView();
      setFilePickerOpen(false);
      setSettingsOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setInboxViewOpen(false);
      setCanvasViewOpen(false);
      setAutomationsViewOpen(false);
      setAgentsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);
      setNotesViewOpen(true);
    });
  }, []);

  const onLeaveNotes = useCallback(() => {
    setNotesViewOpen(false);
  }, []);

  const onOpenCanvas = useCallback(() => {
    workspaceNavigation.cancel();
    if (!loadCanvasEnabled()) return;
    startTransition(() => {
      closeMonoView();
      setFilePickerOpen(false);
      setSettingsOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setInboxViewOpen(false);
      setNotesViewOpen(false);
      setAutomationsViewOpen(false);
      setAgentsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);
      setCanvasViewOpen(true);
    });
  }, []);

  const onLeaveCanvas = useCallback(() => {
    setCanvasViewOpen(false);
  }, []);

  const onOpenLibrary = useCallback(() => {
    setLibraryOpen(true);
  }, []);

  const onOpenAutomations = useCallback(() => {
    workspaceNavigation.cancel();
    startTransition(() => {
      closeMonoView();
      setFilePickerOpen(false);
      setSettingsOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setInboxViewOpen(false);
      setNotesViewOpen(false);
      setCanvasViewOpen(false);
      setAgentsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);
      setAutomationsViewOpen(true);
    });
  }, []);

  const onLeaveAutomations = useCallback(() => {
    setAutomationsViewOpen(false);
    setAgentsViewOpen(false);
    setTasksViewOpen(false);
    setBoardViewOpen(false);
    setPluginsViewOpen(false);
    setUsageViewOpen(false);
  }, []);

  const onOpenAgents = useCallback(() => {
    workspaceNavigation.cancel();
    startTransition(() => {
      closeMonoView();
      setFilePickerOpen(false);
      setSettingsOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setInboxViewOpen(false);
      setNotesViewOpen(false);
      setCanvasViewOpen(false);
      setAutomationsViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);
      setAgentsViewOpen(true);
    });
  }, []);

  const onLeaveAgents = useCallback(() => {
    setAgentsViewOpen(false);
    setTasksViewOpen(false);
    setBoardViewOpen(false);
    setPluginsViewOpen(false);
    setUsageViewOpen(false);
  }, []);

  const onOpenPlugins = useCallback(() => {
    workspaceNavigation.cancel();
    startTransition(() => {
      closeMonoView();
      setFilePickerOpen(false);
      setSettingsOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setInboxViewOpen(false);
      setNotesViewOpen(false);
      setCanvasViewOpen(false);
      setAutomationsViewOpen(false);
      setAgentsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      setUsageViewOpen(false);
      setPluginsViewOpen(true);
    });
  }, []);

  const onLeavePlugins = useCallback(() => {
    setPluginsViewOpen(false);
  }, []);

  const onOpenUsage = useCallback(() => {
    workspaceNavigation.cancel();
    startTransition(() => {
      closeMonoView();
      setFilePickerOpen(false);
      setSettingsOpen(false);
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
      setUsageViewOpen(true);
    });
  }, []);

  const onLeaveUsage = useCallback(() => {
    setUsageViewOpen(false);
  }, []);

  const onOpenTasks = useCallback(() => {
    workspaceNavigation.cancel();
    startTransition(() => {
      closeMonoView();
      setFilePickerOpen(false);
      setSettingsOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setInboxViewOpen(false);
      setNotesViewOpen(false);
      setCanvasViewOpen(false);
      setAutomationsViewOpen(false);
      setAgentsViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);
      setBoardViewOpen(false);
      setTasksViewOpen(true);
    });
  }, []);

  const onLeaveTasks = useCallback(() => {
    setTasksViewOpen(false);
    setBoardViewOpen(false);
  }, []);

  const onOpenTaskSession = useCallback(
    (sessionId: string) => {
      setHubsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      void onSelectHistorySession(sessionId);
    },
    [onSelectHistorySession],
  );

  const onOpenBoard = useCallback(() => {
    workspaceNavigation.cancel();
    startTransition(() => {
      closeMonoView();
      setFilePickerOpen(false);
      setSettingsOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setInboxViewOpen(false);
      setNotesViewOpen(false);
      setCanvasViewOpen(false);
      setTasksViewOpen(false);
      setAutomationsViewOpen(false);
      setAgentsViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);
      setBoardViewOpen(true);
    });
  }, []);

  const onLeaveBoard = useCallback(() => {
    setBoardViewOpen(false);
  }, []);

  const onOpenBoardSession = useCallback(
    (sessionId: string) => {
      setHubsViewOpen(false);
      setBoardViewOpen(false);
      void onSelectHistorySession(sessionId);
    },
    [onSelectHistorySession],
  );

  const onOpenBoardTodo = useCallback(() => {
    setHubsViewOpen(false);
    setBoardViewOpen(false);
    setTasksViewOpen(true);
  }, []);

  const onDelegateTask = useCallback(
    async (todo: Todo, target: TodoDelegateTarget) => {
      const existing =
        target.kind === "existing"
          ? await ensureOpenSession(target.sessionId)
          : undefined;
      if (target.kind === "existing" && !existing)
        throw new Error("This conversation is no longer available.");
      let session = existing;
      if (!session) {
        const cwd = todo.projectId || sidebarCwd;
        const created = {
          ...newDefaultSession(cwd, sessionDefaults?.runtimeMode),
          title: todo.title,
        };
        const next = [...sessionsRef.current, created];
        sessionsRef.current = next;
        setSessions(next);
        const tab = newTab(created.id);
        appendTab(tab, cwd);
        setActiveTabId(tab.id);
        session = created;
      }
      const linked = session;
      await updateTodo({
        id: todo.id,
        threadId: linked.id,
        delegationBaseTurnId: existing
          ? (todoThreadState(existing)?.latestTurnId ?? null)
          : null,
      });
      const accepted = await submitSession(
        linked.id,
        buildDelegationPrompt(todo),
        [],
        { coldCacheBypass: true },
      );
      if (!accepted) {
        await updateTodo({ id: todo.id, threadId: null }).catch(
          () => undefined,
        );
        throw new Error("This chat could not start the task.");
      }
      setHubsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      if (existing) await onSelectHistorySession(linked.id);
      setComposerFocused(true);
    },
    [
      appendTab,
      ensureOpenSession,
      onSelectHistorySession,
      sessionDefaults?.runtimeMode,
      sidebarCwd,
      submitSession,
    ],
  );

  const onOpenAutomationSession = useCallback(
    async (sessionId: string) => {
      const session = await ensureOpenSession(sessionId);
      if (!session)
        throw new Error("This conversation is no longer available.");
      setAutomationsViewOpen(false);
      setAgentsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);
      setHubsViewOpen(false);
      setSearchViewOpen(false);
      setInboxViewOpen(false);
      setNotesViewOpen(false);
      setCanvasViewOpen(false);
      setSettingsOpen(false);
      setFilePickerOpen(false);
      setProjectCwd(session.cwd);
      setRecents(rememberProject(session.cwd));
      await onSelectHistorySession(sessionId);
    },
    [ensureOpenSession, onSelectHistorySession],
  );

  const openSettings = useCallback(
    (section?: SettingsSectionId, anchor?: SettingsAnchor) => {
      workspaceNavigation.cancel();
      if (!settingsOpenRef.current) {
        settingsReturnViewRef.current = {
          hubs: hubsViewOpenRef.current,
          search: searchViewOpenRef.current,
          inbox: inboxViewOpenRef.current,
          notes: notesViewOpenRef.current,
          canvas: canvasViewOpenRef.current,
          tasks: tasksViewOpenRef.current,
          board: boardViewOpenRef.current,
          automations: automationsViewOpenRef.current,
          agents: agentsViewOpenRef.current,
          plugins: pluginsViewOpenRef.current,
          usage: usageViewOpenRef.current,
        };
      }
      startTransition(() => {
        setFilePickerOpen(false);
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
        if (section) {
          setSettingsSection(section);
          saveSettingsSection(section);
        }
        setSettingsAnchor(anchor ?? null);
        setNotificationProjectPath(null);
        setSettingsOpen(true);
      });
    },
    [],
  );

  const onOpenSettings = useCallback(() => openSettings(), [openSettings]);
  useEffect(() => {
    const openConnections = () => openSettings("connections");
    window.addEventListener(OPEN_CONNECTIONS_EVENT, openConnections);
    return () =>
      window.removeEventListener(OPEN_CONNECTIONS_EVENT, openConnections);
  }, [openSettings]);
  const [remoteProjectDialogOpen, setRemoteProjectDialogOpen] = useState(false);
  useEffect(() => {
    const open = () => setRemoteProjectDialogOpen(true);
    window.addEventListener(OPEN_REMOTE_PROJECT_EVENT, open);
    return () => window.removeEventListener(OPEN_REMOTE_PROJECT_EVENT, open);
  }, []);

  useEffect(() => {
    const onOpenMcp = () => openSettings("mcp");
    window.addEventListener("vibegrid:open-mcp-settings", onOpenMcp);
    return () =>
      window.removeEventListener("vibegrid:open-mcp-settings", onOpenMcp);
  }, [openSettings]);

  // Design Canvas "Show diff" after a workspace export: open the working-tree
  // diff when the file lives inside the active project, otherwise open the
  // file itself in the editor pane.
  useEffect(() => {
    const onCanvasOpenDiff = (event: Event) => {
      const detail = (
        event as CustomEvent<{ path?: string; cwd?: string } | undefined>
      ).detail;
      const path = detail?.path;
      if (!path) return;
      const insideProject =
        Boolean(projectCwd) &&
        (path === projectCwd || path.startsWith(`${projectCwd}/`));
      if (insideProject) onOpenWorkingTreeDiff(path);
      else onOpenFile(path);
    };
    window.addEventListener("vibegrid:canvas-open-diff", onCanvasOpenDiff);
    return () =>
      window.removeEventListener("vibegrid:canvas-open-diff", onCanvasOpenDiff);
  }, [onOpenFile, onOpenWorkingTreeDiff, projectCwd]);

  const onOpenNotificationSettings = useCallback(
    (path?: string) => {
      openSettings("inbox", "project-notifications");
      setNotificationProjectPath(path ?? null);
      setNotificationSettingsRequest((request) => request + 1);
    },
    [openSettings],
  );

  const onOpenInboxIntegrations = useCallback(
    (source: ConnectableInboxSource) => openSettings("inbox", source),
    [openSettings],
  );

  const onCloseSettings = useCallback(() => {
    const returnView = settingsReturnViewRef.current;
    setHubsViewOpen(returnView.hubs);
    setSearchViewOpen(returnView.search);
    setInboxViewOpen(returnView.inbox);
    setNotesViewOpen(returnView.notes && loadNotesEnabled());
    setCanvasViewOpen(returnView.canvas && loadCanvasEnabled());
    setTasksViewOpen(returnView.tasks);
    setBoardViewOpen(returnView.board);
    setAutomationsViewOpen(returnView.automations);
    setAgentsViewOpen(returnView.agents);
    setPluginsViewOpen(returnView.plugins);
    setUsageViewOpen(returnView.usage);
    setSettingsOpen(false);
  }, []);

  const onSelectSettingsSection = useCallback((section: SettingsSectionId) => {
    setSettingsSection(section);
    saveSettingsSection(section);
  }, []);

  const onOpenArchivedSession = useCallback(
    (sessionId: string) => {
      setSettingsOpen(false);
      void onSelectHistorySession(sessionId);
    },
    [onSelectHistorySession],
  );

  const onRailBack = useCallback(() => {
    if (settingsOpen) {
      onCloseSettings();
      return;
    }
    if (hubsViewOpen) {
      setHubsViewOpen(false);
      return;
    }
    if (searchViewOpen) {
      setSearchViewOpen(false);
      return;
    }
    if (inboxViewOpen) {
      setInboxViewOpen(false);
      return;
    }
    if (notesViewOpen) {
      setNotesViewOpen(false);
      return;
    }
    if (canvasViewOpen) {
      setCanvasViewOpen(false);
      return;
    }
    if (tasksViewOpen) {
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      return;
    }
    if (boardViewOpen) {
      setBoardViewOpen(false);
      return;
    }
    if (automationsViewOpen) {
      setAutomationsViewOpen(false);
      setAgentsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      setPluginsViewOpen(false);
      setUsageViewOpen(false);
      return;
    }
    if (agentsViewOpen) {
      setAgentsViewOpen(false);
      setTasksViewOpen(false);
      setBoardViewOpen(false);
      return;
    }
    if (pluginsViewOpen) {
      setPluginsViewOpen(false);
      return;
    }
    if (usageViewOpen) {
      setUsageViewOpen(false);
      return;
    }
    if (monoViewIdRef.current) {
      closeMonoView();
      setComposerFocused(true);
      return;
    }
    onVisitBack();
  }, [
    onCloseSettings,
    onVisitBack,
    closeMonoView,
    hubsViewOpen,
    searchViewOpen,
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
  ]);

  const onRailForward = useCallback(() => {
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
    onVisitForward();
  }, [onVisitForward]);

  useEffect(() => {
    if (!dockVisible) setProjectTerminalFocused(false);
  }, [dockVisible]);

  const openFilePaths = useMemo(() => {
    const paths: string[] = [];
    const seen = new Set<string>();
    for (const tab of tabs) {
      for (const pane of tab.editorPanes) {
        for (const file of pane.files) {
          if (!isFilesystemTab(file) || seen.has(file.path)) continue;
          seen.add(file.path);
          paths.push(file.path);
        }
      }
    }
    return paths;
  }, [tabs]);

  useEffect(() => {
    void invoke("set_traffic_lights_visible", { visible: true }).catch(
      () => {},
    );
  }, []);

  const onSessionNavigationOrder = useCallback((ids: readonly string[]) => {
    sessionNavigationIdsRef.current = ids;
  }, []);

  const onNavigateSessionList = useCallback(
    (delta: number, inCurrentTab = false) => {
      const activeWorkspace = tabsRef.current.find(
        (entry) => entry.id === activeTabIdRef.current,
      );
      if (!activeWorkspace || activeWorkspace.diffFocused) return;
      const current = sessionsRef.current.find(
        (session) => session.id === activeWorkspace.focusedId,
      );
      if (!current) return;
      const remoteProject = isRemoteProjectPath(current.cwd);
      const navigationId = remoteProject
        ? remoteSessionFor(current.id)
        : current.id;
      if (!navigationId) return;

      const next = adjacentItemId(
        sessionNavigationIdsRef.current,
        navigationId,
        delta,
      );
      if (!next || next === navigationId) return;
      const navigationEpoch = ++sessionNavigationEpoch.current;
      if (remoteProject) {
        if (inCurrentTab) {
          rememberRemoteSession(current.id, next);
          setComposerFocused(true);
        } else {
          onSelectRemoteSession(current.cwd, next);
        }
        return;
      }
      // Stepping gives no hover to warm the transcript, so load the one a
      // further step away once this switch has its own session.
      const prefetchAhead = () => {
        const ahead = adjacentItemId(
          sessionNavigationIdsRef.current,
          next,
          delta,
        );
        if (ahead && ahead !== current.id) onPrefetchHistorySession(ahead);
      };
      if (!inCurrentTab) {
        void onSelectHistorySession(next).then(prefetchAhead);
        return;
      }
      const activeTabId = activeWorkspace.id;
      const focusedId = current.id;
      void ensureOpenSession(next).then((session) => {
        if (navigationEpoch !== sessionNavigationEpoch.current) return;
        prefetchAhead();
        if (!session || session.inboxAsk) return;
        if (activeTabIdRef.current !== activeTabId) return;
        const currentTab = tabsRef.current.find(
          (tab) => tab.id === activeTabId,
        );
        if (currentTab?.focusedId !== focusedId) return;
        setTabs(
          (prev) =>
            switchSessionInTab(
              prev,
              activeTabId,
              focusedId,
              next,
              sessionsRef.current,
            ) ?? prev,
        );
        setComposerFocused(true);
        const linkedUpdate = linkedSessionUpdatesRef.current.get(next);
        if (linkedUpdate) revealLinkedSessionUpdate(next, linkedUpdate);
      });
    },
    [
      ensureOpenSession,
      onPrefetchHistorySession,
      onSelectHistorySession,
      onSelectRemoteSession,
      revealLinkedSessionUpdate,
    ],
  );

  const onNavigateProjectList = useCallback(
    (delta: number) => {
      const current = normalizeProjectPath(projectCwdRef.current);
      const ids = projectRailItems(loadRecents(), current).map(
        (project) => project.path,
      );
      const next = adjacentItemId(ids, current, delta);
      if (!next || sameProjectPath(next, current)) return;
      onSelectProject(next);
    },
    [onSelectProject],
  );

  const onSelectTitleTab = useCallback(
    (id: string) => {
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
      activateTab(id);
    },
    [activateTab],
  );

  const actions = useRef({
    onNewFocused,
    onNewSession,
    onArchiveFocusedSession,
    onBrowserNewTab: onAddBrowserTab,
    onBrowserCloseActiveTab,
    onBrowserActivateTabIndex,
    onCloseOtherTabs,
    onCloseAllTabs,
    onCloseFocused,
    onNext,
    onPrev,
    onVisitBack,
    onVisitForward,
    onActivate,
    onSplit,
    onFocusDir,
    onToggleSidebar,
    onToggleSessionSidebar: onToggleSessionSidebarShortcut,
    onToggleMono,
    onGoToFile,
    onOpenCommandPalette,
    onReload,
    onFindInProject,
    onOpenSearch,
    onOpenInbox,
    onOpenNotes,
    onOpenCanvas,
    onLeaveCanvas,
    pickProject,
    onNewTerminal,
    onNewTerminalTab,
    onToggleProjectTerminal,
    onNavigateSessionList,
    onNavigateProjectList,
    openSettings,
    onOpenApprovalSession,
    onCaptureScreenshot,
  });
  actions.current = {
    onNewFocused,
    onNewSession,
    onArchiveFocusedSession,
    onBrowserNewTab: onAddBrowserTab,
    onBrowserCloseActiveTab,
    onBrowserActivateTabIndex,
    onCloseOtherTabs,
    onCloseAllTabs,
    onCloseFocused,
    onNext,
    onPrev,
    onVisitBack,
    onVisitForward,
    onActivate,
    onSplit,
    onFocusDir,
    onToggleSidebar,
    onToggleSessionSidebar: onToggleSessionSidebarShortcut,
    onToggleMono,
    onGoToFile,
    onOpenCommandPalette,
    onReload,
    onFindInProject,
    onOpenSearch,
    onOpenInbox,
    onOpenNotes,
    onOpenCanvas,
    onLeaveCanvas,
    pickProject,
    onNewTerminal,
    onNewTerminalTab,
    onToggleProjectTerminal,
    onNavigateSessionList,
    onNavigateProjectList,
    openSettings,
    onOpenApprovalSession,
    onCaptureScreenshot,
  };

  const debounce = useRef({ name: "", at: 0 });
  const run = useCallback((name: string, fn: () => void) => {
    const now = performance.now();
    if (name === debounce.current.name && now - debounce.current.at < 80)
      return;
    debounce.current = { name, at: now };
    fn();
  }, []);

  useEffect(() => {
    if (!IS_MAC) return;
    void invoke("autosave_set_enabled", { enabled: loadAutosave() }).catch(
      console.error,
    );
    void invoke("keybindings_set_overrides", {
      overrides: loadKeybindingOverrides(),
    }).catch(console.error);
  }, []);
  return { orchestrationWorkers, orchestrationActions, onSelectLiveAgent, titleTabs, sidebarHistory, taskThreadStates, taskSessionOptions, boardCards, needsYou, onOpenNeedsYouItem, inboxUnseen, linkedSessionUpdateIds, inboxRelatedSessions, repairSessions, openProjectSessions, recentSessionRows, generalSessionRows, onToggleSessionSidebarMaximized, onToggleSessionSidebar, onToggleSidebar, onToggleEnvironment, onToggleSessionSidebarShortcut, onToggleProjectRail, onGoToFile, onFindInProject, onOpenHubs, onOpenSearch, onLeaveSearch, onOpenInbox, onOpenLinkedWorkItem, onLeaveInbox, onOpenInboxSession, onRepairChecks, onOpenNotes, onLeaveNotes, onOpenCanvas, onLeaveCanvas, onOpenLibrary, onOpenAutomations, onLeaveAutomations, onOpenAgents, onLeaveAgents, onOpenPlugins, onLeavePlugins, onOpenUsage, onLeaveUsage, onOpenTasks, onLeaveTasks, onOpenTaskSession, onOpenBoard, onLeaveBoard, onOpenBoardSession, onOpenBoardTodo, onDelegateTask, onOpenAutomationSession, openSettings, onOpenSettings, remoteProjectDialogOpen, setRemoteProjectDialogOpen, onOpenNotificationSettings, onOpenInboxIntegrations, onCloseSettings, onSelectSettingsSection, onOpenArchivedSession, onRailBack, onRailForward, openFilePaths, onSessionNavigationOrder, onSelectTitleTab, actions, run };
}

export type useWorkspaceActionsOutput = ReturnType<typeof useWorkspaceActions>;
