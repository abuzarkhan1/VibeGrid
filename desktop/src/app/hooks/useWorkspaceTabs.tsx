import { trackFeatureAction } from "../../features/telemetry/telemetry";
import { harnessUnavailableHint } from "../../integrations/harness/core/availability";
import { resolveHarnessBinaryFor } from "../../integrations/harness/core/child";
import { fleetTerminalInput } from "../../features/fleet/model/fleetCommand";
import { createTerminalFleet, terminalFileIds } from "../../features/fleet/model/fleetGrid";
import { beginFleetLaunch, fleetGroupForPanes, fleetVersion, getFleet, setFleetTerminalStatus, subscribeFleet, syncFleetSessions } from "../../features/fleet/model/fleetLaunch";
import { isTerminalConversationId, saveTerminalAgentSessions, type TerminalAgentSession, useTerminalAgentSessions } from "../../features/fleet/model/terminalAgentSessions";
import { createAntigravityTerminalConversations } from "../../integrations/harness/providers/antigravity/antigravityCatalog";
import { createMinimaxTerminalConversations } from "../../integrations/harness/providers/minimax/minimaxCatalog";
import { saveFleetLastLaunch, useFleetLastLaunch } from "../../features/fleet/model/fleetPrefs";
import { ask, message } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { threadContextFor } from "../../features/feedback/model/feedback";
import { type WorktreeFocus, worktreeFocus } from "../../features/source-control/model/worktreeFocus";
import { savedPtyRunning } from "../../platform/tauri/pty";
import { basename } from "../../platform/tauri/fs";
import { closeLeaf, closeSurfacePanes, findSurfacePane, firstLeafId, focusedFileTab, isFilesystemTab, leaf, leafIds, newTab, newTerminalFile, newTerminalWorkspaceTab, nextTerminalTitle, openTerminalTab, removePane, resetTabToSession, siblingLeafId, splitPane, surfacePanes, updateTerminalTab, withSurfacePanes, type SplitDir, type WorkspaceTab } from "../../features/workspace/model/layout";
import { orderByIds } from "../../shared/lib/reorder";
import { addTerminalToDock, closeTerminalInDock, createProjectTerminal, findProjectTerminal, focusedDockTerminalId, mapProjectTerminal, nextDockTerminalTitle, patchProjectTerminals, reorderDockTerminals, selectDockTerminal, withDockOpen, withDockSide, withDockSize, type DockSide } from "../../features/projects/model/projectTerminal";
import type { TerminalMetaPatch } from "../../features/terminal/model/terminalTab";
import { forgetHarnessSession } from "../../integrations/harness";
import { pathKey } from "../../shared/lib/paths";
import { isLocalProject, isRemoteProjectPath, looksLikeProject, rememberProject, sameProjectPath } from "../../features/projects/model/recents";
import { filterTabsForProject, isFleetCompatibleTab, planWorkspaceTabClose, tabHasFleetSession, workspaceTabCwd } from "../../features/workspace/model/workspaceTabGroups";
import { canSplitWorkspaceTab, workspaceSessionHost } from "../../features/workspace/model/hostCompatibility";
import { newWorkspaceSession } from "../model/newWorkspaceSession";
import { HARNESS_TITLE, newDefaultSession, newSession, sessionWorkCwd, type HarnessId } from "../../features/sessions/model/session";
import { pruneTabVisitHistory, tabVisitBack } from "../../features/workspace/model/tabVisitHistory";
import { ADD_NOTE_TO_CHAT_EVENT, type NoteComposerCard } from "../../features/notes";
import { rememberRemotePendingWorktree, rememberRemoteSession, remoteSessionFor } from "../../features/connections/model/connections";
import { findRemoteSessionTab } from "../../features/connections/model/remoteSessionTabs";
import { inboxComposerCard, type InboxItem } from "../../features/inbox/model/githubTasks";
import { linkedWorkItemFromInboxItem } from "../../features/sessions/model/sessionWorkItem";
import type { LinkedWorkItemUpdateCard } from "../../features/inbox/model/linkedWorkItemActivity";
import { inboxTrackerDescription } from "../../features/inbox/model/inboxContext";
import { isBlankSession } from "../../features/projects/model/projectReturn";
import { canRunProjectActions, projectActionTerminalInput, type ProjectAction } from "../../features/environment/model/projectActions";
import { confirmDiscardUnsaved, isBlankWorkspaceTab } from "../workspaceHelpers";
import type { WorkspacePropsInput } from "../model/workspaceTypes";
import type { useWorkspaceCoreOutput } from "./useWorkspaceCore";

export function useWorkspaceTabs(input: WorkspacePropsInput & useWorkspaceCoreOutput) {
  const { setTabs, insertBeside, activeTabIdRef, tabsRef, sessionsRef, setActiveTabId, setComposerFocused, setWhatsNewVersion, setFeedbackContext, activeSessionRecord, sessionDefaults, setSessions, setHubsViewOpen, setSearchViewOpen, setInboxViewOpen, setNotesViewOpen, setCanvasViewOpen, setAutomationsViewOpen, setAgentsViewOpen, setTasksViewOpen, setBoardViewOpen, setPluginsViewOpen, setUsageViewOpen, sidebarCwd, closeMonoView, setSettingsOpen, activateTab, active, projectCwd, activeTab, setProjectTerminalFocused, projectCwdRef, setProjectTerminals, lastDockSideRef, terminalCwd, lastPersisted, tabs, sessions, workspaceNavigation, setFilePickerOpen, setProjectCwd, setRecents, leaveCoveringMono, projectTerminalsRef, setLastDockSide, tabCloseScope, tabWorktreeOf, dirtyFilesRef, persistSession, setDirtyFiles, refreshHistory, activeTabId, tabWorkspace, monoViewIdRef, projectTerminalFocusedRef, setImportDialogOpen, projectWorktree, tabVisitRef, tabVisitFromHistoryRef, commitTabVisit } = input;


  const appendTab = useCallback(
    (tab: WorkspaceTab, cwd?: string, anchorId?: string) => {
      setTabs((prev) =>
        insertBeside(prev, tab, anchorId ?? activeTabIdRef.current, cwd),
      );
    },
    [insertBeside],
  );

  const openSurfaceTabFromFleet = useCallback(
    (
      create: () => WorkspaceTab,
      cwd?: string,
      sourceTabId = activeTabIdRef.current,
    ): boolean => {
      const fleetTab = tabsRef.current.find(
        (entry) => entry.id === sourceTabId,
      );
      if (!fleetTab || !tabHasFleetSession(fleetTab, sessionsRef.current))
        return false;
      const tab = create();
      if (!isFleetCompatibleTab(tab, sessionsRef.current)) return false;
      appendTab(tab, cwd, sourceTabId);
      setActiveTabId(tab.id);
      setComposerFocused(false);
      return true;
    },
    [appendTab],
  );

  const usageLimitAccountChangeRef = useRef<
    ((sessionId: string, accountId: string) => Promise<void>) | null
  >(null);
  const accountHandoffRef = useRef<
    ((sessionId: string, accountId: string) => Promise<void>) | null
  >(null);

  const onOpenWhatsNew = useCallback((version: string) => {
    setWhatsNewVersion(version.trim() || null);
  }, []);

  // Context is captured when the dialog opens so a turn finishing mid-report
  // cannot change what the diagnostics describe.
  const onOpenFeedback = useCallback(() => {
    setFeedbackContext(threadContextFor(activeSessionRecord));
  }, [activeSessionRecord]);

  const createWorkspaceTab = useCallback(
    (cwd: string, focus?: WorktreeFocus) => {
      const session = {
        ...newDefaultSession(cwd, sessionDefaults?.runtimeMode),
        ...(focus && !sameProjectPath(focus.path, cwd)
          ? { worktreeCwd: focus.path, branch: focus.branch ?? undefined }
          : {}),
      };
      const tab = newTab(session.id);
      setSessions((prev) => [...prev, session]);
      appendTab(tab, cwd);
      trackFeatureAction("agents", "workspace_session_created");
      return tab.id;
    },
    [appendTab, sessionDefaults?.runtimeMode],
  );

  const onNew = useCallback(() => {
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
    const cwd = sidebarCwd;
    const session = newWorkspaceSession(cwd, sessionDefaults?.runtimeMode);
    const tab = newTab(session.id);
    setSessions((prev) => [...prev, session]);
    appendTab(tab, cwd);
    setActiveTabId(tab.id);
    setComposerFocused(true);
    trackFeatureAction("agents", "workspace_session_created");
    return session.id;
  }, [appendTab, sessionDefaults?.runtimeMode, sidebarCwd]);

  // A general chat starts without a project; chatWorkspaceCwd allocates its
  // private working directory before the first message is sent.
  const onNewGeneralSession = useCallback(() => {
    closeMonoView();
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
    const session = newDefaultSession("", sessionDefaults?.runtimeMode);
    const tab = newTab(session.id);
    setSessions((prev) => [...prev, session]);
    appendTab(tab);
    setActiveTabId(tab.id);
    setComposerFocused(true);
    trackFeatureAction("agents", "workspace_session_created");
  }, [appendTab, closeMonoView, sessionDefaults?.runtimeMode]);

  const onSelectRemoteSession = useCallback(
    (project: string, remoteSessionId: string) => {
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
      const existing = findRemoteSessionTab(
        tabsRef.current,
        sessionsRef.current,
        project,
        remoteSessionId,
      );
      if (existing) {
        activateTab(existing.tab.id, existing.shellId);
        return;
      }
      // Reserve a dedicated tab immediately. An apparently blank remote tab
      // may hold composer text or a create/upload that the host has not accepted.
      const session = newDefaultSession(project, sessionDefaults?.runtimeMode);
      const tab = newTab(session.id);
      rememberRemoteSession(session.id, remoteSessionId);
      setSessions((prev) => [...prev, session]);
      appendTab(tab, project);
      setActiveTabId(tab.id);
    },
    [activateTab, appendTab, sessionDefaults?.runtimeMode],
  );

  const onStartInboxItem = useCallback(
    async (item: InboxItem, body?: string) => {
      const start = (description?: string) => {
        setHubsViewOpen(false);
        setInboxViewOpen(false);
        setNotesViewOpen(false);
        setCanvasViewOpen(false);
        setAutomationsViewOpen(false);
        setAgentsViewOpen(false);
        setTasksViewOpen(false);
        setBoardViewOpen(false);
        setPluginsViewOpen(false);
        setUsageViewOpen(false);
        const cwd =
          item.projectPath || active?.cwd || sessionDefaults?.cwd || projectCwd;
        const ref =
          item.provider === "linear" || item.provider === "jira"
            ? item.identifier?.trim() || `#${item.number}`
            : `#${item.number}`;
        const linkedWorkItem = linkedWorkItemFromInboxItem(item);
        const session = {
          ...newDefaultSession(cwd, sessionDefaults?.runtimeMode),
          title: `${ref} ${item.title}`,
          inboxCard: inboxComposerCard(item, description),
          ...(linkedWorkItem ? { linkedWorkItem } : {}),
        };
        const tab = newTab(session.id);
        setSessions((prev) => [...prev, session]);
        appendTab(tab, cwd);
        setActiveTabId(tab.id);
        setComposerFocused(true);
      };

      start(await inboxTrackerDescription(item, body));
    },
    [
      active?.cwd,
      appendTab,
      sessionDefaults?.cwd,
      sessionDefaults?.runtimeMode,
      projectCwd,
    ],
  );

  const onAddNoteToChat = useCallback(
    (card: NoteComposerCard) => {
      if (!card.id) return;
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
      const cwd =
        (card.sourceCwd && looksLikeProject(card.sourceCwd)
          ? card.sourceCwd
          : undefined) ||
        active?.cwd ||
        sessionDefaults?.cwd ||
        projectCwd;
      const title = card.title.trim();
      const session = {
        ...newDefaultSession(cwd, sessionDefaults?.runtimeMode),
        ...(title ? { title } : {}),
        noteCard: card,
      };
      const tab = newTab(session.id);
      setSessions((prev) => [...prev, session]);
      appendTab(tab, cwd);
      setActiveTabId(tab.id);
      setComposerFocused(true);
    },
    [
      active?.cwd,
      appendTab,
      sessionDefaults?.cwd,
      sessionDefaults?.runtimeMode,
      projectCwd,
    ],
  );

  useEffect(() => {
    const onAdd = (event: Event) => {
      const card = (event as CustomEvent<NoteComposerCard>).detail;
      if (!card?.id) return;
      onAddNoteToChat(card);
    };
    window.addEventListener(ADD_NOTE_TO_CHAT_EVENT, onAdd);
    return () => window.removeEventListener(ADD_NOTE_TO_CHAT_EVENT, onAdd);
  }, [onAddNoteToChat]);

  const onInboxCardDismiss = useCallback((sessionId: string) => {
    setSessions((prev) =>
      prev.map((session) =>
        session.id === sessionId && session.inboxCard
          ? { ...session, inboxCard: undefined }
          : session,
      ),
    );
  }, []);

  const setLinkedWorkItemUpdateCard = useCallback(
    (
      sessionId: string,
      update: (
        card: LinkedWorkItemUpdateCard | undefined,
      ) => LinkedWorkItemUpdateCard | undefined,
    ) => {
      const previous = sessionsRef.current;
      const next = previous.map((session) => {
        if (session.id !== sessionId) return session;
        const card = update(session.linkedWorkItemUpdateCard);
        return card === session.linkedWorkItemUpdateCard
          ? session
          : { ...session, linkedWorkItemUpdateCard: card };
      });
      if (!next.some((session, index) => session !== previous[index])) return;
      sessionsRef.current = next;
      setSessions(next);
    },
    [],
  );

  const onLinkedWorkItemUpdateCardDismiss = useCallback(
    (sessionId: string) => {
      setLinkedWorkItemUpdateCard(sessionId, () => undefined);
    },
    [setLinkedWorkItemUpdateCard],
  );

  const onNoteCardDismiss = useCallback((sessionId: string) => {
    setSessions((prev) =>
      prev.map((session) =>
        session.id === sessionId && session.noteCard
          ? { ...session, noteCard: undefined }
          : session,
      ),
    );
  }, []);

  const onHandoffCardDismiss = useCallback((sessionId: string) => {
    setSessions((prev) =>
      prev.map((session) =>
        session.id === sessionId && session.handoffCard
          ? { ...session, handoffCard: undefined }
          : session,
      ),
    );
  }, []);

  const onSplit = useCallback(
    (dir: SplitDir) => {
      if (!activeTab || !canSplitWorkspaceTab(activeTab, sessionsRef.current))
        return;
      const cwd = sessionDefaults?.cwd ?? projectCwd;
      const session = newDefaultSession(cwd, sessionDefaults?.runtimeMode);
      if (workspaceSessionHost(session.id, cwd) !== "local") return;
      closeMonoView();
      setSessions((prev) => [...prev, session]);
      if (tabHasFleetSession(activeTab, sessionsRef.current)) {
        const tab = newTab(session.id);
        appendTab(tab, session.cwd);
        setActiveTabId(tab.id);
      } else {
        setTabs((prev) =>
          prev.map((t) => {
            if (t.id !== activeTab.id) return t;
            return {
              ...t,
              layout: splitPane(t.layout, t.focusedId, dir, session.id),
              focusedId: session.id,
            };
          }),
        );
      }
      setComposerFocused(true);
    },
    [
      activeTab,
      appendTab,
      projectCwd,
      sessionDefaults?.cwd,
      sessionDefaults?.runtimeMode,
    ],
  );

  const focusProjectTerminal = useCallback(() => {
    setProjectTerminalFocused(true);
    setComposerFocused(false);
  }, []);

  // Terminal panes type their launch command the moment their shell accepts
  // input; the map is drained on the first start report.
  const terminalInitialInputs = useRef(new Map<string, string>());

  const openProjectTerminal = useCallback(
    (cwd: string, options?: { title?: string; initialCommand?: string }) => {
      const workdir = cwd || projectCwdRef.current;
      const projectPath = projectCwdRef.current;
      if (!isLocalProject(projectPath)) return false;
      setProjectTerminals((prev) => {
        const existing = findProjectTerminal(prev, projectPath);
        const file = newTerminalFile(
          workdir,
          options?.title ??
            (existing ? nextDockTerminalTitle(existing, workdir) : undefined),
          projectPath,
        );
        if (options?.initialCommand) {
          terminalInitialInputs.current.set(
            file.id,
            projectActionTerminalInput(options.initialCommand),
          );
        }
        if (!existing) {
          return [
            ...prev,
            createProjectTerminal(
              projectPath,
              file,
              lastDockSideRef.current ?? "bottom",
            ),
          ];
        }
        return mapProjectTerminal(prev, projectPath, (dock) =>
          addTerminalToDock(dock, file),
        );
      });
      focusProjectTerminal();
      return true;
    },
    [focusProjectTerminal],
  );

  const onOpenTerminal = useCallback(
    (cwd: string, asWorkspaceTab = false, occupySessionId?: string) => {
      const workdir = cwd || terminalCwd;
      if (!isLocalProject(projectCwdRef.current) || !isLocalProject(workdir))
        return;
      trackFeatureAction("terminal", "terminal_open_requested");

      if (asWorkspaceTab || !activeTab) {
        const file = newTerminalFile(workdir, undefined, sidebarCwd);
        const tab = newTerminalWorkspaceTab(file);
        appendTab(tab, sidebarCwd);
        setActiveTabId(tab.id);
        setComposerFocused(false);
        return;
      }
      if (
        openSurfaceTabFromFleet(
          () => newTerminalWorkspaceTab(newTerminalFile(workdir)),
          workdir,
        )
      )
        return;
      if (openProjectTerminal(workdir)) return;

      const occupying = sessionsRef.current.find(
        (session) => session.id === (occupySessionId ?? activeTab.focusedId),
      );
      const occupyPaneId =
        occupying && isBlankSession(occupying) ? occupying.id : undefined;
      if (occupyPaneId && occupying) {
        lastPersisted.current.delete(occupyPaneId);
        void forgetHarnessSession(occupying.harness, occupyPaneId).catch(
          () => undefined,
        );
        setSessions((prev) =>
          prev.filter((session) => session.id !== occupyPaneId),
        );
      }

      const file = newTerminalFile(
        workdir,
        nextTerminalTitle(activeTab, workdir),
        sidebarCwd,
      );
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === activeTab.id
            ? openTerminalTab(tab, file, occupyPaneId)
            : tab,
        ),
      );
      setComposerFocused(false);
    },
    [
      terminalCwd,
      activeTab,
      appendTab,
      openProjectTerminal,
      openSurfaceTabFromFleet,
      sidebarCwd,
    ],
  );

  const onNewTerminal = useCallback(() => {
    onOpenTerminal(terminalCwd);
  }, [terminalCwd, onOpenTerminal]);

  // A saved project action runs in a fresh dock terminal labeled with its
  // name; the command is typed into the shell as soon as it accepts input.
  const onRunProjectAction = useCallback(
    (cwd: string, action: ProjectAction) => {
      if (!canRunProjectActions(cwd)) return;
      const opened = openProjectTerminal(cwd, {
        title: action.name,
        initialCommand: action.command,
      });
      if (opened) trackFeatureAction("terminal", "project_action_requested");
    },
    [openProjectTerminal],
  );

  const fleetTerminalInputs = useRef(new Map<string, string>());
  const getTerminalInitialInput = useCallback(
    (fileId: string) =>
      fleetTerminalInputs.current.get(fileId) ??
      terminalInitialInputs.current.get(fileId),
    [],
  );
  const onTerminalInputSent = useCallback(
    (fileId: string, outcome: "ready" | "failed") => {
      terminalInitialInputs.current.delete(fileId);
      fleetTerminalInputs.current.delete(fileId);
      setFleetTerminalStatus(
        fileId,
        outcome === "ready" ? "working" : "failed",
      );
    },
    [],
  );
  const onFleetTerminalExit = useCallback(
    (fileId: string, code: number | null) => {
      fleetTerminalInputs.current.delete(fileId);
      setFleetTerminalStatus(
        fileId,
        code === 0 ? "completed" : code == null ? "stopped" : "failed",
      );
    },
    [],
  );

  const lastFleetLaunch = useFleetLastLaunch();
  const savedTerminalAgentSessions = useTerminalAgentSessions();
  const [preparingTerminalFleets, setPreparingTerminalFleets] = useState(
    () => new Set<string>(),
  );
  const openingTerminalAgentSessions = useRef(new Set<string>());
  const fleetLaunchInFlight = useRef(new Set<string>());
  const onLaunchFleet = useCallback(
    async (request: {
      harnessId: HarnessId;
      paneCount: number;
      autonomous: boolean;
    }) => {
      const workdir = projectCwdRef.current;
      if (!isLocalProject(workdir)) {
        void message("Agent fleets launch in local projects only.", {
          title: "VibeGrid",
          kind: "error",
        });
        return;
      }
      const launchKey = JSON.stringify([
        workdir,
        request.harnessId,
        request.paneCount,
        request.autonomous,
      ]);
      if (fleetLaunchInFlight.current.has(launchKey)) return;
      fleetLaunchInFlight.current.add(launchKey);
      try {
        if (request.paneCount >= 12) {
          const proceed = await ask(
            `${request.paneCount} terminals will start ${request.paneCount} agent processes — roughly 4–6 GB of RAM. Launch the fleet?`,
            { title: "VibeGrid", kind: "warning" },
          );
          if (!proceed || !sameProjectPath(projectCwdRef.current, workdir))
            return;
        }
        let binaryPath: string;
        try {
          const resolved = await resolveHarnessBinaryFor(request.harnessId);
          binaryPath = resolved.path;
        } catch {
          void message(harnessUnavailableHint(request.harnessId), {
            title: "VibeGrid",
            kind: "error",
          });
          return;
        }
        if (!sameProjectPath(projectCwdRef.current, workdir)) return;
        if (
          request.harnessId === "antigravity" &&
          !/^agy(?:\.exe|\.cmd|\.bat)?$/i.test(basename(binaryPath))
        ) {
          void message(
            "Install the interactive Antigravity CLI (agy) to launch it in a terminal.",
            { title: "VibeGrid", kind: "error" },
          );
          return;
        }
        const command = fleetTerminalInput(
          binaryPath,
          request.harnessId,
          request.autonomous,
        );
        const { config, tab } = createTerminalFleet({
          ...request,
          cwd: workdir,
        });
        try {
          saveTerminalAgentSessions(
            config.panes.map((pane) => ({
              id: pane.paneId,
              cwd: pane.cwd,
              harnessId: config.harnessId,
              title: pane.title ?? HARNESS_TITLE[config.harnessId],
              autonomous: config.autonomous,
              launchGroupId: config.launchGroupId,
              ...((config.harnessId === "kimi" || config.harnessId === "commandcode")
                ? { conversationId: config.harnessId === "commandcode" ? `vibegrid-${pane.paneId}` : pane.paneId }
                : {}),
            })),
          );
        } catch {
          void message(
            "VibeGrid couldn’t save the CLI sessions. Check the app’s storage and try again.",
            {
              title: "VibeGrid",
              kind: "error",
            },
          ).catch(() => undefined);
          return;
        }
        beginFleetLaunch(config);
        const provisionConversations =
          config.harnessId === "antigravity" || config.harnessId === "minimax";
        if (provisionConversations) {
          setPreparingTerminalFleets((current) =>
            new Set(current).add(config.launchGroupId),
          );
        } else {
          for (const { paneId } of config.panes) {
            const identity = config.harnessId === "kimi" ? paneId
              : config.harnessId === "commandcode" ? `vibegrid-${paneId}` : undefined;
            fleetTerminalInputs.current.set(paneId, identity
              ? fleetTerminalInput(binaryPath, config.harnessId, config.autonomous, undefined, identity, true)
              : command);
          }
        }
        saveFleetLastLaunch({
          harnessId: request.harnessId,
          paneCount: request.paneCount,
          autonomous: request.autonomous,
        });
        setHubsViewOpen(false);
        setAgentsViewOpen(false);
        setTasksViewOpen(false);
        setBoardViewOpen(false);
        setPluginsViewOpen(false);
        setUsageViewOpen(false);
        appendTab(tab, workdir);
        setActiveTabId(tab.id);
        setComposerFocused(false);
        if (provisionConversations) {
          try {
            let conversationIds: Array<string | undefined> = [];
            try {
              const allocate =
                config.harnessId === "minimax"
                  ? createMinimaxTerminalConversations
                  : createAntigravityTerminalConversations;
              conversationIds = await allocate(
                binaryPath,
                workdir,
                config.panes.length,
                () => getFleet(config.launchGroupId)?.phase === "active",
              );
            } catch (error) {
              console.warn(
                `Unable to allocate ${config.harnessId === "minimax" ? "MiniMax" : "Antigravity"} conversations`,
                error,
              );
            }
            const registered = getFleet(config.launchGroupId);
            if (!registered || registered.phase === "aborted") return;

            const allocated = new Set<string>();
            const records: TerminalAgentSession[] = [];
            for (const [index, pane] of config.panes.entries()) {
              if (!registered.panes[pane.paneId]) continue;
              const id = conversationIds[index];
              if (isTerminalConversationId(config.harnessId, id) && !allocated.has(id)) {
                allocated.add(id);
                records.push({
                  id: pane.paneId,
                  cwd: pane.cwd,
                  harnessId: config.harnessId,
                  title: pane.title ?? HARNESS_TITLE[config.harnessId],
                  autonomous: config.autonomous,
                  launchGroupId: config.launchGroupId,
                  conversationId: id,
                });
                fleetTerminalInputs.current.set(
                  pane.paneId,
                  fleetTerminalInput(
                    binaryPath,
                    config.harnessId,
                    config.autonomous,
                    undefined,
                    id,
                  ),
                );
              } else {
                fleetTerminalInputs.current.set(pane.paneId, command);
              }
            }
            try {
              saveTerminalAgentSessions(records);
            } catch (error) {
              console.warn(
                `Unable to save ${config.harnessId === "minimax" ? "MiniMax" : "Antigravity"} conversation IDs`,
                error,
              );
            }
          } finally {
            setPreparingTerminalFleets((current) => {
              const next = new Set(current);
              next.delete(config.launchGroupId);
              return next;
            });
          }
        }
      } finally {
        fleetLaunchInFlight.current.delete(launchKey);
      }
    },
    [appendTab],
  );
  const onRelaunchLastFleet = useCallback(() => {
    if (lastFleetLaunch) void onLaunchFleet(lastFleetLaunch);
  }, [lastFleetLaunch, onLaunchFleet]);

  const fleetRevision = useSyncExternalStore(subscribeFleet, fleetVersion);
  const terminalFleetsByTab = useMemo(() => {
    const byTab = new Map<string, NonNullable<ReturnType<typeof getFleet>>>();
    for (const tab of tabs) {
      const groupId = fleetGroupForPanes(terminalFileIds(tab));
      const fleet = groupId ? getFleet(groupId) : undefined;
      if (fleet?.config.terminal) byTab.set(tab.id, fleet);
    }
    return byTab;
  }, [fleetRevision, tabs]);
  useEffect(() => {
    const liveTerminalIds = new Set(tabs.flatMap(terminalFileIds));
    syncFleetSessions(sessions, liveTerminalIds);
    for (const fileId of fleetTerminalInputs.current.keys()) {
      if (!liveTerminalIds.has(fileId)) {
        fleetTerminalInputs.current.delete(fileId);
      }
    }
  }, [sessions, tabs]);

  const selectTerminalAgentSession = useCallback(
    async (record: TerminalAgentSession) => {
      if (openingTerminalAgentSessions.current.has(record.id)) return;
      const findPane = () => {
        for (const tab of tabsRef.current) {
          for (const pane of tab.terminalPanes) {
            const file = pane.files.find(
              (entry) => entry.terminalAgentSessionId === record.id,
            );
            if (file) return { tab, pane, file };
          }
        }
      };
      const focus = (tabId: string, paneId?: string) => {
        workspaceNavigation.cancel();
        setFilePickerOpen(false);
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
        setProjectTerminalFocused(false);
        activateTab(tabId, paneId);
      };

      if (!isLocalProject(record.cwd)) return;
      openingTerminalAgentSessions.current.add(record.id);
      try {
        const existing = findPane();
        const group = existing
          ? fleetGroupForPanes([existing.file.id])
          : undefined;
        const status =
          existing && group
            ? getFleet(group)?.panes[existing.file.id]?.status
            : undefined;
        const pending = status === "ready";
        const running = !pending && (await savedPtyRunning(record.id));
        if (existing && (pending || running)) {
          const { tab, pane, file } = existing;
          setTabs((current) =>
            current.map((entry) =>
              entry.id === tab.id
                ? withSurfacePanes(
                    { ...entry, diffFocused: false },
                    "terminal",
                    entry.terminalPanes.map((item) =>
                      item.id === pane.id
                        ? { ...item, activeFileId: file.id }
                        : item,
                    ),
                  )
                : entry,
            ),
          );
          focus(tab.id, pane.id);
          return;
        }

        let input: string | undefined;
        if (!running) {
          if (!record.conversationId) {
            void message(
              "This CLI session has ended. Launch a new session to continue.",
              {
                title: "VibeGrid",
                kind: "info",
              },
            ).catch(() => undefined);
            return;
          }
          const { path } = await resolveHarnessBinaryFor(record.harnessId);
          if (record.harnessId === "antigravity" && !/^agy(?:\.exe|\.cmd|\.bat)?$/i.test(basename(path))) {
            throw new Error(
              "Install the interactive Antigravity CLI (agy) to resume this conversation.",
            );
          }
          input = fleetTerminalInput(
            path,
            record.harnessId,
            record.autonomous,
            undefined,
            record.conversationId,
          );
        }

        const { tab, config } = createTerminalFleet({
          ...record,
          paneCount: 1,
          resumeSession: record,
        });
        const file = tab.terminalPanes[0].files[0];
        beginFleetLaunch(config);
        if (input) fleetTerminalInputs.current.set(file.id, input);

        const restored = findPane();
        if (restored) {
          setTabs((current) =>
            current.map((entry) =>
              entry.id === restored.tab.id
                ? withSurfacePanes(
                    { ...entry, diffFocused: false },
                    "terminal",
                    entry.terminalPanes.map((pane) =>
                      pane.id !== restored.pane.id
                        ? pane
                        : {
                            ...pane,
                            files: pane.files.map((item) =>
                              item.id === restored.file.id ? file : item,
                            ),
                            activeFileId: file.id,
                          },
                    ),
                  )
                : entry,
            ),
          );
          focus(restored.tab.id, restored.pane.id);
        } else {
          appendTab(tab, record.cwd);
          focus(tab.id);
          if (!sameProjectPath(projectCwdRef.current, record.cwd)) {
            setProjectCwd(record.cwd);
            setRecents(rememberProject(record.cwd));
          }
        }
      } catch (error) {
        void message(
          error instanceof Error
            ? error.message
            : "VibeGrid couldn’t reconnect to this CLI session.",
          { title: "VibeGrid", kind: "error" },
        ).catch(() => undefined);
      } finally {
        openingTerminalAgentSessions.current.delete(record.id);
      }
    },
    [activateTab, appendTab, workspaceNavigation],
  );

  const terminalAgentSessions = useMemo(() => {
    const rows = new Map(
      savedTerminalAgentSessions.map((record) => [record.id, record]),
    );
    for (const tab of tabs) {
      for (const pane of tab.terminalPanes) {
        for (const file of pane.files) {
          const id = file.terminalAgentSessionId;
          if (!id || rows.has(id)) continue;
          const groupId = fleetGroupForPanes([file.id]);
          const fleet = groupId ? getFleet(groupId) : undefined;
          const plan = fleet?.config.panes.find(
            (entry) => entry.paneId === file.id,
          );
          if (!fleet || !plan) continue;
          rows.set(id, {
            id,
            cwd: plan.cwd,
            title: plan.title ?? HARNESS_TITLE[fleet.config.harnessId],
            harnessId: fleet.config.harnessId,
            autonomous: fleet.config.autonomous,
          });
        }
      }
    }
    return [...rows.values()];
  }, [fleetRevision, savedTerminalAgentSessions, tabs]);
  const activeTerminalAgentSessionId = activeTab
    ? focusedFileTab(activeTab)?.terminalAgentSessionId
    : undefined;

  const onNewTerminalInSession = useCallback(
    (sessionId: string) => {
      const session = sessionsRef.current.find(
        (entry) => entry.id === sessionId,
      );
      if (session?.worktreeRemoved) return;
      onOpenTerminal(
        session ? sessionWorkCwd(session) : projectCwd,
        false,
        sessionId,
      );
    },
    [onOpenTerminal, projectCwd],
  );

  const onToggleProjectTerminal = useCallback(() => {
    if (!isLocalProject(projectCwd)) return;
    leaveCoveringMono();
    const dock = findProjectTerminal(projectTerminalsRef.current, projectCwd);
    if (!dock) {
      openProjectTerminal(terminalCwd);
      return;
    }
    const nextOpen = !dock.open;
    setProjectTerminals((prev) =>
      mapProjectTerminal(prev, projectCwd, (entry) =>
        withDockOpen(entry, nextOpen),
      ),
    );
    if (nextOpen) focusProjectTerminal();
    else setProjectTerminalFocused(false);
  }, [
    terminalCwd,
    focusProjectTerminal,
    leaveCoveringMono,
    openProjectTerminal,
    projectCwd,
  ]);

  const onHideProjectTerminal = useCallback(() => {
    setProjectTerminals((prev) =>
      mapProjectTerminal(prev, projectCwdRef.current, (dock) =>
        withDockOpen(dock, false),
      ),
    );
    setProjectTerminalFocused(false);
  }, []);

  const onProjectTerminalSide = useCallback((side: DockSide) => {
    setLastDockSide(side);
    setProjectTerminals((prev) =>
      mapProjectTerminal(prev, projectCwdRef.current, (dock) =>
        withDockSide(dock, side, {
          width: window.innerWidth,
          height: window.innerHeight,
        }),
      ),
    );
  }, []);

  const onProjectTerminalSize = useCallback((size: number) => {
    setProjectTerminals((prev) =>
      mapProjectTerminal(prev, projectCwdRef.current, (dock) =>
        withDockSize(dock, size, {
          width: window.innerWidth,
          height: window.innerHeight,
        }),
      ),
    );
  }, []);

  const onSelectProjectTerminal = useCallback(
    (fileId: string) => {
      setProjectTerminals((prev) =>
        mapProjectTerminal(prev, projectCwdRef.current, (dock) =>
          selectDockTerminal(dock, fileId),
        ),
      );
      focusProjectTerminal();
    },
    [focusProjectTerminal],
  );

  const onReorderProjectTerminals = useCallback((ids: string[]) => {
    setProjectTerminals((prev) =>
      mapProjectTerminal(prev, projectCwdRef.current, (dock) =>
        reorderDockTerminals(dock, orderByIds(dock.pane.files, ids)),
      ),
    );
  }, []);

  const onCloseProjectTerminal = useCallback((fileId: string) => {
    const dock = findProjectTerminal(
      projectTerminalsRef.current,
      projectCwdRef.current,
    );
    if (!dock?.pane.files.some((entry) => entry.id === fileId)) return;
    setProjectTerminals((prev) =>
      mapProjectTerminal(prev, projectCwdRef.current, (entry) =>
        closeTerminalInDock(entry, fileId),
      ),
    );
  }, []);

  const onCloseOtherProjectTerminals = useCallback((fileId: string) => {
    const projectPath = projectCwdRef.current;
    const dock = findProjectTerminal(projectTerminalsRef.current, projectPath);
    if (!dock?.pane.files.some((file) => file.id === fileId)) return;
    const closingFiles = dock.pane.files.filter((file) => file.id !== fileId);
    if (closingFiles.length === 0) return;
    const closingIds = new Set(closingFiles.map((file) => file.id));

    const finishClose = () => {
      setProjectTerminals((prev) =>
        mapProjectTerminal(prev, projectPath, (entry) => {
          if (!entry.pane.files.some((file) => file.id === fileId)) {
            return entry;
          }
          const files = entry.pane.files.filter(
            (file) => !closingIds.has(file.id),
          );
          return {
            ...entry,
            pane: { ...entry.pane, files, activeFileId: fileId },
          };
        }),
      );
    };

    finishClose();
  }, []);

  const onTerminalMetaChange = useCallback(
    (fileId: string, patch: TerminalMetaPatch) => {
      setProjectTerminals((prev) => patchProjectTerminals(prev, fileId, patch));
      setTabs((prev) =>
        prev.map((tab) => updateTerminalTab(tab, fileId, patch)),
      );
    },
    [],
  );

  const onNewTerminalTab = useCallback(() => {
    onOpenTerminal(terminalCwd, true);
  }, [terminalCwd, onOpenTerminal]);

  const onCloseTab = useCallback(
    (id: string) => {
      const current = tabsRef.current;
      const index = current.findIndex((t) => t.id === id);
      if (index < 0) return;
      const closePlan = planWorkspaceTabClose({
        tabs: current,
        sessions: sessionsRef.current,
        closingTabId: id,
        scope: tabCloseScope,
        worktreeOf: tabWorktreeOf,
      });
      if (closePlan.action === "keep") return;
      const closing = current[index];
      const closingFiles = [
        ...closing.editorPanes.flatMap((pane) => pane.files),
        ...(closing.terminalPanes ?? []).flatMap((pane) => pane.files),
      ];
      const unsaved = closingFiles.filter(
        (file) => isFilesystemTab(file) && dirtyFilesRef.current.has(file.id),
      );

      const finishClose = () => {
        const nextActiveTabId = closePlan.nextActiveTabId;
        const next = current.filter((t) => t.id !== id);
        const gone = new Set(
          leafIds(closing.layout).filter((paneId) =>
            sessionsRef.current.some((session) => session.id === paneId),
          ),
        );
        for (const sessionId of gone) {
          persistSession(sessionsRef.current.find((s) => s.id === sessionId));
          rememberRemoteSession(sessionId);
          rememberRemotePendingWorktree(sessionId);
        }
        setDirtyFiles((prev) => {
          const updated = new Set(prev);
          for (const file of closingFiles) updated.delete(file.id);
          return updated;
        });
        if (id !== activeTabIdRef.current) {
          setTabs(next);
          void refreshHistory(sidebarCwd);
          return;
        }
        setTabs(next);
        if (nextActiveTabId) activateTab(nextActiveTabId);
        void refreshHistory(sidebarCwd);
      };

      void (async () => {
        if (unsaved.length > 0) {
          const ok = await confirmDiscardUnsaved(
            "Close this tab with unsaved files?",
          );
          if (!ok) return;
        }
        finishClose();
      })();
    },
    [activateTab, persistSession, refreshHistory, sidebarCwd, tabCloseScope],
  );

  const onCloseTabs = useCallback(
    (ids: string[], fallbackId: string, opts?: { confirmed?: boolean }) => {
      const current = tabsRef.current;
      const closingIds = new Set(ids);
      const closing = current.filter((tab) => closingIds.has(tab.id));
      const fallback = current.find(
        (tab) => tab.id === fallbackId && !closingIds.has(tab.id),
      );
      if (!fallback || closing.length === 0) return;

      const closingFiles = closing.flatMap((tab) => [
        ...tab.editorPanes.flatMap((pane) => pane.files),
        ...(tab.terminalPanes ?? []).flatMap((pane) => pane.files),
      ]);
      const unsaved = closingFiles.filter(
        (file) => isFilesystemTab(file) && dirtyFilesRef.current.has(file.id),
      );

      const finishClose = () => {
        const sessionIds = new Set(
          closing.flatMap((tab) =>
            leafIds(tab.layout).filter((paneId) =>
              sessionsRef.current.some((session) => session.id === paneId),
            ),
          ),
        );
        for (const sessionId of sessionIds) {
          persistSession(
            sessionsRef.current.find((session) => session.id === sessionId),
          );
          rememberRemoteSession(sessionId);
          rememberRemotePendingWorktree(sessionId);
        }
        setDirtyFiles((prev) => {
          const next = new Set(prev);
          for (const file of closingFiles) next.delete(file.id);
          return next;
        });
        setTabs((prev) => prev.filter((tab) => !closingIds.has(tab.id)));
        if (closingIds.has(activeTabIdRef.current)) activateTab(fallback.id);
        void refreshHistory(sidebarCwd);
      };

      // The caller already confirmed unsaved files.
      if (opts?.confirmed) {
        finishClose();
        return;
      }

      void (async () => {
        if (unsaved.length > 0) {
          const ok = await confirmDiscardUnsaved(
            "Close these tabs with unsaved files?",
          );
          if (!ok) return;
        }
        finishClose();
      })();
    },
    [activateTab, persistSession, refreshHistory, sidebarCwd],
  );

  const onCloseOtherTabs = useCallback(() => {
    const current = tabsRef.current;
    const activeId = activeTabIdRef.current;
    if (!current.some((tab) => tab.id === activeId)) return;
    onCloseTabs(
      current.filter((tab) => tab.id !== activeId).map((tab) => tab.id),
      activeId,
    );
  }, [onCloseTabs]);

  const onCloseFile = useCallback(
    (paneId: string, fileId: string) => {
      const tab = tabsRef.current.find((entry) =>
        findSurfacePane(entry, paneId),
      );
      if (!tab) return;
      const found = findSurfacePane(tab, paneId);
      if (!found) return;
      const { kind, pane } = found;
      const index = pane.files.findIndex((file) => file.id === fileId);
      if (index < 0) return;
      const file = pane.files[index];
      const needsUnsavedConfirm =
        isFilesystemTab(file) && dirtyFilesRef.current.has(fileId);

      const finishClose = () => {
        const files = pane.files.filter((entry) => entry.id !== fileId);
        let nextFocus = tab.focusedId;
        let nextLayout = tab.layout;
        let nextPanes = surfacePanes(tab, kind);
        if (files.length > 0) {
          nextFocus = paneId;
          const activeFileId =
            pane.activeFileId === fileId
              ? files[Math.min(index, files.length - 1)].id
              : pane.activeFileId;
          nextPanes = nextPanes.map((entry) =>
            entry.id === paneId ? { ...entry, files, activeFileId } : entry,
          );
        } else {
          const sibling = siblingLeafId(tab.layout, paneId);
          const withoutPane = removePane(tab.layout, paneId);
          if (!withoutPane) {
            setDirtyFiles((prev) => {
              const next = new Set(prev);
              next.delete(fileId);
              return next;
            });
            const closePlan = planWorkspaceTabClose({
              tabs: tabsRef.current,
              sessions: sessionsRef.current,
              closingTabId: tab.id,
              scope: tabCloseScope,
              worktreeOf: tabWorktreeOf,
            });
            if (closePlan.action === "close") {
              onCloseTab(tab.id);
              return;
            }
            const seed = sessionsRef.current[0];
            const session = newSession(
              seed?.harness ?? "claude",
              file.cwd || projectCwd,
              seed?.model,
              seed?.runtimeMode,
              seed?.modelSettings,
            );
            setSessions((prev) => [...prev, session]);
            setTabs((prev) =>
              prev.map((entry) =>
                entry.id === tab.id
                  ? {
                      ...entry,
                      layout: leaf(session.id),
                      focusedId: session.id,
                      editorPanes: [],
                      terminalPanes: [],
                      diffOpen: false,
                      diffFocused: false,
                    }
                  : entry,
              ),
            );
            setComposerFocused(true);
            return;
          }
          nextLayout = withoutPane;
          nextFocus =
            tab.focusedId === paneId
              ? (sibling ?? firstLeafId(withoutPane))
              : tab.focusedId;
          nextPanes = nextPanes.filter((entry) => entry.id !== paneId);
        }

        setTabs((prev) =>
          prev.map((entry) =>
            entry.id === tab.id
              ? withSurfacePanes(
                  {
                    ...entry,
                    layout: nextLayout,
                    focusedId: nextFocus,
                  },
                  kind,
                  nextPanes,
                )
              : entry,
          ),
        );
        setDirtyFiles((prev) => {
          const next = new Set(prev);
          next.delete(fileId);
          return next;
        });
        if (tab.id === activeTabId && files.length === 0) {
          setComposerFocused(
            sessionsRef.current.some((session) => session.id === nextFocus),
          );
        }
      };

      void (async () => {
        if (needsUnsavedConfirm) {
          const ok = await confirmDiscardUnsaved(
            `Close ${basename(file.path)} without saving?`,
          );
          if (!ok) return;
        }
        finishClose();
      })();
    },
    [activeTabId, onCloseTab, projectCwd, tabCloseScope],
  );

  const onCloseOtherFiles = useCallback((paneId: string, fileId: string) => {
    const tab = tabsRef.current.find((entry) => findSurfacePane(entry, paneId));
    if (!tab) return;
    const found = findSurfacePane(tab, paneId);
    if (!found?.pane.files.some((file) => file.id === fileId)) return;
    const closingFiles = found.pane.files.filter((file) => file.id !== fileId);
    if (closingFiles.length === 0) return;
    const closingIds = new Set(closingFiles.map((file) => file.id));
    const unsaved = closingFiles.filter(
      (file) => isFilesystemTab(file) && dirtyFilesRef.current.has(file.id),
    );

    const finishClose = () => {
      setTabs((prev) =>
        prev.map((entry) => {
          if (entry.id !== tab.id) return entry;
          const current = findSurfacePane(entry, paneId);
          if (!current?.pane.files.some((file) => file.id === fileId)) {
            return entry;
          }
          return withSurfacePanes(
            { ...entry, focusedId: paneId },
            current.kind,
            surfacePanes(entry, current.kind).map((pane) =>
              pane.id === paneId
                ? {
                    ...pane,
                    files: pane.files.filter(
                      (file) => !closingIds.has(file.id),
                    ),
                    activeFileId: fileId,
                  }
                : pane,
            ),
          );
        }),
      );
      setDirtyFiles((prev) => {
        const next = new Set(prev);
        for (const id of closingIds) next.delete(id);
        return next;
      });
    };

    void (async () => {
      if (unsaved.length > 0) {
        const ok = await confirmDiscardUnsaved(
          "Close other tabs with unsaved files?",
        );
        if (!ok) return;
      }
      finishClose();
    })();
  }, []);

  const onClearTabSession = useCallback(
    (id: string, opts?: { confirmed?: boolean }) => {
      const tab = tabs.find((entry) => entry.id === id);
      if (!tab) return;
      if (isBlankWorkspaceTab(tab, sessionsRef.current)) return;

      const closingFiles = [
        ...tab.editorPanes.flatMap((pane) => pane.files),
        ...(tab.terminalPanes ?? []).flatMap((pane) => pane.files),
      ];
      const unsaved = closingFiles.filter(
        (file) => isFilesystemTab(file) && dirtyFilesRef.current.has(file.id),
      );

      const oldSessionId = leafIds(tab.layout).find((paneId) =>
        sessionsRef.current.some((session) => session.id === paneId),
      );
      const oldSession = sessionsRef.current.find(
        (session) => session.id === oldSessionId,
      );
      if (!oldSession) return;

      const clear = () => {
        persistSession(oldSession);
        for (const shellId of leafIds(tab.layout)) {
          rememberRemoteSession(shellId);
          rememberRemotePendingWorktree(shellId);
        }

        // The blank replacement stays in the tab's worktree, so clearing the
        // last tab there does not switch the workspace back to the project.
        const workspace = tabWorkspace(tab, sessionsRef.current);
        const focus = worktreeFocus(oldSession.cwd);
        const session = {
          ...newSession(
            oldSession.harness,
            oldSession.cwd,
            oldSession.model,
            oldSession.runtimeMode,
            oldSession.modelSettings,
          ),
          ...(workspace && !sameProjectPath(workspace, oldSession.cwd)
            ? {
                worktreeCwd: workspace,
                branch:
                  (focus && sameProjectPath(focus.path, workspace)
                    ? focus.branch
                    : undefined) ??
                  (oldSession.worktreeCwd &&
                  sameProjectPath(oldSession.worktreeCwd, workspace)
                    ? oldSession.branch
                    : undefined) ??
                  undefined,
              }
            : {}),
        };

        setSessions((prev) => [...prev, session]);
        setDirtyFiles((prev) => {
          const updated = new Set(prev);
          for (const file of closingFiles) updated.delete(file.id);
          return updated;
        });
        setTabs((prev) =>
          prev.map((entry) =>
            entry.id === id
              ? {
                  ...entry,
                  layout: leaf(session.id),
                  focusedId: session.id,
                  editorPanes: [],
                  terminalPanes: [],
                  diffOpen: false,
                  diffFocused: false,
                }
              : entry,
          ),
        );
        setComposerFocused(true);
        void refreshHistory(sidebarCwd);
      };

      // The caller already confirmed unsaved files.
      if (unsaved.length === 0 || opts?.confirmed) {
        clear();
        return;
      }
      void confirmDiscardUnsaved(
        "Close this conversation with unsaved files?",
      ).then((ok) => ok && clear());
    },
    [tabs, persistSession, refreshHistory, sidebarCwd],
  );

  const closeManagedFleetTabs = useCallback(
    (memberTabs: WorkspaceTab[]) => {
      if (memberTabs.length === 0) return;
      const current = tabsRef.current;
      const closingIds = new Set(memberTabs.map((tab) => tab.id));
      const remaining = current.filter((tab) => !closingIds.has(tab.id));
      const reference = memberTabs[0];
      const referenceCwd = workspaceTabCwd(reference, sessionsRef.current);
      const referenceWorktree = tabWorktreeOf(reference);
      const fallback = referenceCwd
        ? remaining.find((tab) => {
            const cwd = workspaceTabCwd(tab, sessionsRef.current);
            if (!cwd || !sameProjectPath(cwd, referenceCwd)) return false;
            const worktree = referenceWorktree && tabWorktreeOf(tab);
            return !worktree || sameProjectPath(worktree, referenceWorktree);
          })
        : remaining[0];

      if (!fallback) {
        onClearTabSession(reference.id, { confirmed: true });
        onCloseTabs(
          memberTabs
            .filter((tab) => tab.id !== reference.id)
            .map((tab) => tab.id),
          reference.id,
          { confirmed: true },
        );
        return;
      }
      onCloseTabs([...closingIds], fallback.id, { confirmed: true });
    },
    [onClearTabSession, onCloseTabs, tabWorktreeOf],
  );

  const onRemoteSessionDeleted = useCallback(
    (remoteSessionId: string) => {
      const tab = tabsRef.current.find((entry) =>
        leafIds(entry.layout).some(
          (shellId) => remoteSessionFor(shellId) === remoteSessionId,
        ),
      );
      if (!tab) return;
      const closePlan = planWorkspaceTabClose({
        tabs: tabsRef.current,
        sessions: sessionsRef.current,
        closingTabId: tab.id,
        scope: tabCloseScope,
        worktreeOf: tabWorktreeOf,
      });
      if (closePlan.action === "keep") onClearTabSession(tab.id);
      else onCloseTab(tab.id);
    },
    [onClearTabSession, onCloseTab, tabCloseScope],
  );

  const seedSession = useCallback((cwd: string) => {
    const seed = sessionsRef.current[0];
    return newSession(
      seed?.harness ?? "claude",
      cwd,
      seed?.model,
      seed?.runtimeMode,
      seed?.modelSettings,
    );
  }, []);

  // The workspace always keeps one tab, so close every other tab and reset
  // the active one to a blank session. `scope` limits this to those tabs,
  // such as the ones the title bar shows. Every confirmation runs before
  // any tab changes, so a cancelled prompt leaves all tabs.
  const onCloseEveryTab = useCallback(
    (scope?: readonly string[]) => {
      const inScope = scope ? new Set(scope) : null;
      const tab = tabsRef.current.find(
        (entry) => entry.id === activeTabIdRef.current,
      );
      if (!tab || (inScope && !inScope.has(tab.id))) return;

      const otherIds = tabsRef.current
        .filter((entry) => entry.id !== tab.id)
        .filter((entry) => !inScope || inScope.has(entry.id))
        .map((entry) => entry.id);
      const keptFiles = [
        ...tab.editorPanes.flatMap((pane) => pane.files),
        ...(tab.terminalPanes ?? []).flatMap((pane) => pane.files),
      ];
      const closingFiles = [
        ...tabsRef.current
          .filter((entry) => otherIds.includes(entry.id))
          .flatMap((entry) => [
            ...entry.editorPanes.flatMap((pane) => pane.files),
            ...(entry.terminalPanes ?? []).flatMap((pane) => pane.files),
          ]),
        ...keptFiles,
      ];
      const unsaved = closingFiles.filter(
        (file) => isFilesystemTab(file) && dirtyFilesRef.current.has(file.id),
      );

      void (async () => {
        if (unsaved.length > 0) {
          const ok = await confirmDiscardUnsaved(
            "Close all tabs with unsaved files?",
          );
          if (!ok) return;
        }
        if (otherIds.length > 0) {
          onCloseTabs(otherIds, tab.id, { confirmed: true });
        }
        const hasSession = leafIds(tab.layout).some((paneId) =>
          sessionsRef.current.some((session) => session.id === paneId),
        );
        if (hasSession) {
          onClearTabSession(tab.id, { confirmed: true });
          return;
        }
        // The tab held no session: seed one so the workspace stays usable.
        const session = seedSession(keptFiles[0]?.cwd || projectCwd);
        setSessions((prev) => [...prev, session]);
        setDirtyFiles((prev) => {
          const updated = new Set(prev);
          for (const file of keptFiles) updated.delete(file.id);
          return updated;
        });
        setTabs((prev) =>
          prev.map((entry) =>
            entry.id === tab.id ? resetTabToSession(entry, session.id) : entry,
          ),
        );
        setComposerFocused(true);
      })();
    },
    [onCloseTabs, onClearTabSession, projectCwd, seedSession],
  );

  const onCloseAllTabs = useCallback(() => {
    closeMonoView();
    const tab = tabsRef.current.find(
      (entry) => entry.id === activeTabIdRef.current,
    );
    if (!tab) return;

    // Stage one: files open in the active tab's editor panes close first.
    // Only when none are open does the command close every workspace tab.
    const editorFiles = tab.editorPanes.flatMap((pane) => pane.files);
    if (editorFiles.length > 0) {
      const remaining = closeSurfacePanes(tab, "editor");
      if (!remaining) {
        const closePlan = planWorkspaceTabClose({
          tabs: tabsRef.current,
          sessions: sessionsRef.current,
          closingTabId: tab.id,
          scope: tabCloseScope,
          worktreeOf: tabWorktreeOf,
        });
        if (closePlan.action === "close") {
          onCloseTab(tab.id);
          return;
        }
      }
      const unsaved = editorFiles.filter(
        (file) => isFilesystemTab(file) && dirtyFilesRef.current.has(file.id),
      );

      const finishClose = () => {
        let nextTab: WorkspaceTab;
        let focusesSession: boolean;
        if (remaining) {
          nextTab = remaining;
          focusesSession = sessionsRef.current.some(
            (session) => session.id === remaining.focusedId,
          );
        } else {
          // The tab held only editor panes and must stay: seed a session.
          const session = seedSession(editorFiles[0].cwd || projectCwd);
          setSessions((prev) => [...prev, session]);
          nextTab = resetTabToSession(tab, session.id);
          focusesSession = true;
        }
        setTabs((prev) =>
          prev.map((entry) => (entry.id === tab.id ? nextTab : entry)),
        );
        setDirtyFiles((prev) => {
          const updated = new Set(prev);
          for (const file of editorFiles) updated.delete(file.id);
          return updated;
        });
        setComposerFocused(focusesSession);
      };

      void (async () => {
        if (unsaved.length > 0) {
          const ok = await confirmDiscardUnsaved(
            "Close all open files with unsaved changes?",
          );
          if (!ok) return;
        }
        finishClose();
      })();
      return;
    }

    // Stage two: no files are open, so close every workspace tab.
    onCloseEveryTab();
  }, [onCloseEveryTab, onCloseTab, projectCwd, seedSession, tabCloseScope]);

  const onClosePane = useCallback(
    (sessionId?: string) => {
      if (monoViewIdRef.current) {
        closeMonoView();
        setComposerFocused(true);
        return;
      }
      // The project terminal is shared by every workspace tab in the project,
      // so pane and title-bar close buttons stay scoped to workspace tabs and
      // panes. ⌘W / Ctrl+W goes through onCloseFocused to reach the dock.
      if (!activeTab) return;
      const focusedSurface = findSurfacePane(activeTab, activeTab.focusedId);
      if (sessionId === undefined && focusedSurface) {
        onCloseFile(focusedSurface.pane.id, focusedSurface.pane.activeFileId);
        return;
      }
      const closingId = sessionId ?? activeTab.focusedId;
      const ids = leafIds(activeTab.layout);
      const sessionIds = ids.filter((paneId) =>
        sessionsRef.current.some((session) => session.id === paneId),
      );
      if (!sessionIds.includes(closingId)) return;
      const nextTab = closeLeaf(activeTab, closingId);
      if (!nextTab) {
        const closePlan = planWorkspaceTabClose({
          tabs: tabsRef.current,
          sessions: sessionsRef.current,
          closingTabId: activeTab.id,
          scope: tabCloseScope,
          worktreeOf: tabWorktreeOf,
        });
        if (closePlan.action === "keep") {
          onClearTabSession(activeTab.id);
        } else {
          onCloseTab(activeTab.id);
        }
        return;
      }
      persistSession(sessionsRef.current.find((s) => s.id === closingId));
      setTabs((prev) =>
        prev.map((t) =>
          t.id === activeTab.id
            ? { ...t, layout: nextTab.layout, focusedId: nextTab.focusedId }
            : t,
        ),
      );
      if (closingId === activeTab.focusedId) {
        setComposerFocused(
          nextTab &&
            sessionsRef.current.some(
              (session) => session.id === nextTab.focusedId,
            ),
        );
      }
      void refreshHistory(sidebarCwd);
    },
    [
      activeTab,
      closeMonoView,
      onCloseFile,
      onCloseTab,
      onClearTabSession,
      persistSession,
      refreshHistory,
      sidebarCwd,
      tabCloseScope,
    ],
  );

  /** The dock terminal that ⌘T / ⌘W act on while the keyboard is in the dock. */
  const focusedDockTerminal = useCallback(() => {
    // Require DOM focus as well as the dock flag: the flag outlives clicks on
    // chrome that does not clear it, and the shortcuts must follow the keyboard.
    const dockFocused =
      projectTerminalFocusedRef.current &&
      Boolean(document.activeElement?.closest("[data-project-terminal-dock]"));
    return focusedDockTerminalId(
      findProjectTerminal(projectTerminalsRef.current, projectCwdRef.current),
      dockFocused,
    );
  }, []);

  /** ⌘T / Ctrl+T: add a dock terminal while the dock has focus, else a tab. */
  const onNewFocused = useCallback(() => {
    if (focusedDockTerminal()) onNewTerminal();
    else onNew();
  }, [focusedDockTerminal, onNew, onNewTerminal]);

  /** ⌘N / Ctrl+N: start a fresh chat session in the active project regardless of focus. */
  const onNewSession = useCallback(() => {
    closeMonoView();
    setSettingsOpen(false);
    setFilePickerOpen(false);
    setImportDialogOpen(false);
    setWhatsNewVersion(null);
    onNew();
  }, [closeMonoView, onNew]);

  /** ⌘W / Ctrl+W: close the focused dock terminal, else the focused pane. */
  const onCloseFocused = useCallback(() => {
    const fileId = focusedDockTerminal();
    if (fileId) onCloseProjectTerminal(fileId);
    else onClosePane();
  }, [focusedDockTerminal, onCloseProjectTerminal, onClosePane]);

  const onCloseTitleTab = useCallback(
    (id: string) => {
      closeMonoView();
      const closePlan = planWorkspaceTabClose({
        tabs: tabsRef.current,
        sessions: sessionsRef.current,
        closingTabId: id,
        scope: tabCloseScope,
        worktreeOf: tabWorktreeOf,
      });
      if (closePlan.action === "keep" && id === activeTabIdRef.current) {
        onClosePane();
        return;
      }
      onCloseTab(id);
    },
    [onClosePane, onCloseTab, tabCloseScope],
  );

  /** Open tabs per workspace in the sidebar's project, keyed by worktree
   * path, so the switcher can show what each worktree still has open. */
  const worktreeTabStats = useMemo(() => {
    const stats = new Map<string, { tabs: number; busy: boolean }>();
    if (!sidebarCwd || sidebarCwd === "~" || isRemoteProjectPath(sidebarCwd))
      return stats;
    for (const tab of filterTabsForProject(tabs, sessions, sidebarCwd)) {
      const workspace = tabWorkspace(tab, sessions) ?? sidebarCwd;
      const key = pathKey(workspace);
      const entry = stats.get(key) ?? { tabs: 0, busy: false };
      entry.tabs += 1;
      entry.busy ||= leafIds(tab.layout).some(
        (id) => sessions.find((session) => session.id === id)?.busy,
      );
      stats.set(key, entry);
    }
    return stats;
  }, [tabs, sessions, sidebarCwd, tabWorkspace, workspaceNavigation.revision]);
  const deckProjectTabs = useMemo(() => {
    // A projectless session belongs to no project, so it stands on its own
    // rather than trailing the last project's tabs.
    const active = tabs.find((tab) => tab.id === activeTabId);
    if (active && !workspaceTabCwd(active, sessions)) return [active];
    // Each worktree keeps its own tabs; the others stay open, just hidden.
    const worktree = projectWorktree?.path ?? projectCwd;
    return filterTabsForProject(tabs, sessions, projectCwd).filter((tab) => {
      if (tab.id === activeTabId) return true;
      const workspace = tabWorkspace(tab, sessions);
      return !workspace || sameProjectPath(workspace, worktree);
    });
  }, [
    activeTabId,
    tabs,
    sessions,
    projectCwd,
    projectWorktree?.path,
    tabWorkspace,
    workspaceNavigation.revision,
  ]);

  const onNext = useCallback(() => {
    if (monoViewIdRef.current) {
      activateTab(activeTabId);
      return;
    }
    const index = deckProjectTabs.findIndex((t) => t.id === activeTabId);
    if (index >= 0)
      activateTab(deckProjectTabs[(index + 1) % deckProjectTabs.length].id);
  }, [activateTab, activeTabId, deckProjectTabs]);

  const onPrev = useCallback(() => {
    if (monoViewIdRef.current) {
      activateTab(activeTabId);
      return;
    }
    const index = deckProjectTabs.findIndex((t) => t.id === activeTabId);
    if (index >= 0) {
      activateTab(
        deckProjectTabs[
          (index - 1 + deckProjectTabs.length) % deckProjectTabs.length
        ].id,
      );
    }
  }, [activateTab, activeTabId, deckProjectTabs]);

  const onVisitBack = useCallback(() => {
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
    const next = tabVisitBack(pruned);
    if (!next || !openIds.has(next.current)) return;
    tabVisitFromHistoryRef.current = true;
    commitTabVisit(next);
    activateTab(next.current);
  }, [activateTab, commitTabVisit]);
  return { appendTab, openSurfaceTabFromFleet, usageLimitAccountChangeRef, accountHandoffRef, onOpenWhatsNew, onOpenFeedback, createWorkspaceTab, onNew, onNewGeneralSession, onSelectRemoteSession, onStartInboxItem, onInboxCardDismiss, setLinkedWorkItemUpdateCard, onLinkedWorkItemUpdateCardDismiss, onNoteCardDismiss, onHandoffCardDismiss, onSplit, focusProjectTerminal, onOpenTerminal, onNewTerminal, onRunProjectAction, fleetTerminalInputs, getTerminalInitialInput, onTerminalInputSent, onFleetTerminalExit, lastFleetLaunch, savedTerminalAgentSessions, preparingTerminalFleets, onLaunchFleet, onRelaunchLastFleet, terminalFleetsByTab, selectTerminalAgentSession, terminalAgentSessions, activeTerminalAgentSessionId, onNewTerminalInSession, onToggleProjectTerminal, onHideProjectTerminal, onProjectTerminalSide, onProjectTerminalSize, onSelectProjectTerminal, onReorderProjectTerminals, onCloseProjectTerminal, onCloseOtherProjectTerminals, onTerminalMetaChange, onNewTerminalTab, onCloseTab, onCloseTabs, onCloseOtherTabs, onCloseFile, onCloseOtherFiles, closeManagedFleetTabs, onRemoteSessionDeleted, onCloseEveryTab, onCloseAllTabs, onClosePane, onNewFocused, onNewSession, onCloseFocused, onCloseTitleTab, worktreeTabStats, deckProjectTabs, onNext, onPrev, onVisitBack };
}

export type useWorkspaceTabsOutput = ReturnType<typeof useWorkspaceTabs>;
