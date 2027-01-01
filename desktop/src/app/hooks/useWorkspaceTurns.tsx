import {sideThreadOwner} from "../../features/teammates/model/teammateThreads";
import { trackSessionStarted, trackTurnOutcome } from "../../features/telemetry/telemetry";
import { acknowledgeVibeMessage, enqueueVibeMessage } from "../../features/vibes/model/vibeMessaging";
import { submitWithSettlement } from "../model/managedSubmission";
import { submitAfterProjectSync, type SubmissionAcceptance } from "../model/submissionAcceptance";
import { invoke } from "@tauri-apps/api/core";
import { orchestrator, shellPath, type ControlOutcome } from "../../features/orchestration/model/orchestration";
import { fleetEpoch, getFleet, resumeFleet } from "../../features/fleet/model/fleetLaunch";
import { completeOrchestrationProposal, completeOrRepairOrchestrationProposal, orchestrationPlanningPrompt, orchestrationRepairPrompt, orchestrationRevisionPrompt, revisedOrchestrationRequest, proposalBlock, withOrchestrationProposal, type OrchestrationProposal } from "../../features/orchestration/model/orchestrationPlan";
import { discoverOrchestrationSettings } from "../../features/orchestration/model/orchestrationCatalog";
import { flushSync } from "react-dom";import { useCallback, useRef } from "react";
import { isAutomaticSend, lastTurnEndedAt, shouldOfferColdResume } from "../../features/sessions/model/coldCache";
import { createTurnEventRouter, type TurnEventRouter } from "../model/harnessDispatch";
import type { Submit, SubmitOptions, WorkspacePropsInput } from "../model/workspaceTypes";
import { createWorktree, detachSessionWorktree, namedWorktreeBranch, renameWorktreeBranch, temporaryWorktreeBranchName, worktreeDeletedExternally } from "../../features/source-control/model/worktrees";
import { touchSessionInteraction } from "../../features/sessions/model/screenshotRouting";
import { displayAttachments, prepareAttachments } from "../../features/sessions/model/attachments";
import { notifyGitChanged } from "../../platform/tauri/fs";
import { leafIds } from "../../features/workspace/model/layout";
import { appendUser, appendSteerUser, cancelHarnessTurn, canRewindHarnessLastTurn, canSteerHarness, rewindHarnessLastTurn, forgetHarnessSession, generateHarnessTitle, generateHarnessBranchName, migrateVibeCodexSession, isLiveHarness, promoteLastAssistantToPlan, sendHarnessTurn, steerHarnessTurn, stopHarnessSession, stopStreaming, pickTextHarness } from "../../integrations/harness";
import { appendPreparingHandoff, chooseHandoffBrief, completeHandoff, consumeHandoff, handoffTurnCard, isPreparingHandoff, pendingHandoff, pendingComposerSwitch, restoreAccountAfterFailedHandoff, sessionChildHarnesses, shouldAskOutgoingAgent, userMessagesAfterHandoff, wrapHandoffPrompt } from "../../features/sessions/model/handoff";
import { requestOutgoingHandoff } from "../../features/sessions/model/handoffTurn";
import { sessionEditPaths } from "../../features/sessions/model/checkpointEdits";
import { createEditedResendAttempt, replaceEditedResend } from "../../features/sessions/model/editLastTurn";
import { beginSessionTurn, finishSessionTurn, flushSessionCheckpoint, notifyReviewChanged } from "../../features/sessions/model/checkpoint";
import { nudgeWatchedFiles } from "../../features/files/model/fileWatch";
import { resolveModel, saveRecentModelChoice } from "../../features/sessions/model/models";
import { buildPlanPrompt, isProviderFailureText, planTurnKey, planTurnPrompt } from "../../features/sessions/model/plan";
import { isEqualOrInside, pathKey } from "../../shared/lib/paths";
import { synchronizeProjectLocation } from "../../features/projects/model/projectLocation";
import { isLocalProject, looksLikeProject } from "../../features/projects/model/recents";
import { projectInstructionsContext } from "../../features/projects/model/projectInstructions";
import { buildProjectFoldersPreamble, loadProjectFolders, projectFoldersSessionIssue } from "../../features/projects/model/projectFolders";
import { CANVAS_INCLUDED } from "../../features/canvas/model/canvasFeature";
import { shouldGenerateSessionTitle } from "../../features/sessions/model/sessionTitle";
import { providerAccountExists, selectedProviderAccountId, supportsProviderAccounts } from "../../features/providers/model/providerAccounts";
import { HARNESS_LABEL, canReplaceSessionTitle, formatSessionTitle, sessionWorkCwd, titleFromPrompt, type Attachment, type Block, type Session } from "../../features/sessions/model/session";
import { canSteerQueuedHead, dequeueQueuedMessage, queuedMessageForSubmit } from "../../features/sessions/model/messageQueue";
import { deliverQueuedFollowUp } from "../../features/sessions/model/queuedFollowUp";
import { consumeCompactionBrief, wrapCompactionPrompt } from "../../features/sessions/model/contextCompaction";
import { deleteSession, upsertSession } from "../../features/sessions/data/sessionStore";
import { syncDockBadge } from "../../features/notifications/model/dockBadge";
import { chatWorkspaceCwd, needsChatWorkspace } from "../../features/sessions/model/chatWorkspace";
import { announceSessionFinished } from "../../features/notifications/model/notifications";
import { preparePrompt } from "../../features/sessions/model/promptPreparation";
import { renewsGoalBudget, resetGoalContinuations, sessionGoalContext } from "../../features/sessions/model/sessionGoal";
import { inlineVisualPrompt } from "../../features/sessions/model/inlineVisualPrompt";
import { taskListPrompt } from "../../features/sessions/model/taskListPrompt";
import { loadSessionGoal } from "../../features/sessions/model/sessionGoalStore";
import { hookRuntime } from "../../features/hooks/model/hookRuntime";
import { consumeOperatorCommand, operatorEnabledInThread } from "../../features/sessions/model/operatorCommand";
import { isVibeSession, vibeForSession, vibeLook } from "../../features/vibes/model/vibe";
import { getTeammatesState } from "../../features/teammates/model/teammatesStore";
import { buildTeammateContextSectionForTurn, buildWorkerContextSectionForTurn } from "../../features/teammates/model/teammateContextBuilder";
import { renderTeammateToolsGuide } from "../../features/teammates/model/teammatePrompts";
import { computeTurnAuthority, recordTurnAuthority, teammateTurnGetsFullAppAccess } from "../../features/teammates/model/turnAuthority";
import { syncTeammateOwnerForSession } from "../../features/teammates/model/approvalRulesRuntime";
import { gateTeammateTurn } from "../../features/teammates/model/teammateTurnGate";
import { loadVibeFiles, VIBE_PROMPT_VERSION, planAgentContext, vibeContext, vibeTurn, recordAgentContext } from "../../features/vibes/model/vibeFiles";
import { useMonoHabits } from "../hooks/useVibeHabits";
import { dropRelays, habitPostsContext, isHabitRun, relayApproval, unseenHabitPosts } from "../../features/vibes/model/vibeHabits";
import { finishVibeRun, startVibeRun } from "../../features/vibes/model/vibeRuns";
import { loadVibeRotation, planRotation, rotationReason, saveVibeRotation } from "../../features/vibes/model/vibeRotation";
import { isNativeCommandPrompt } from "../../features/skills/model/skills";
import { composeNoteMessage } from "../../features/notes";import { SECOND_OPINION_TITLE } from "../../features/sessions/model/secondOpinion";
import { remoteSessionActions } from "../../features/connections/model/remoteSessionActions";
import { remoteProjectFor } from "../../features/connections/model/remoteProjects";
import { inboxAskPrompt } from "../../features/inbox/model/inboxAsk";
import { resolveLinkedWorkItem } from "../../features/sessions/model/sessionWorkItem";
import { loadCanvasEnabled, loadColdResumeEnabled, loadFollowUpBehavior } from "../../features/settings/model/settings";
import { CONTINUE_PROMPT } from "../../features/sessions/model/inFlight";
import { withPlanStatus, lastAssistantTextInTurn, userTurnCards, withPlanBuildTarget, currentWorkspace, trackSessionEdits, nudgeWorkspace, nudgeOpenEditors } from "../workspaceHelpers";
import type { useWorkspaceCoreOutput } from "./useWorkspaceCore";
import type { useWorkspaceTabsOutput } from "./useWorkspaceTabs";
import type { useWorkspaceFilesOutput } from "./useWorkspaceFiles";
import type { useWorkspaceSessionsOutput } from "./useWorkspaceSessions";

export function useWorkspaceTurns(input: WorkspacePropsInput & useWorkspaceCoreOutput & useWorkspaceTabsOutput & useWorkspaceFilesOutput & useWorkspaceSessionsOutput) {
  const { sessionsRef, editedResends, flushHarnessEvents, setColdResumePrompt, enqueueHarnessEvent, removingSessionIds, switchingWorktrees, workspaceNavigation, removingWorktreePaths, setSessions, dismissNoticesForContinuedSession, turnGen, tabsRef, projectLocationSyncs, applyProjectLocationChange, submitAfterProjectSyncRef, workspacePins, activeSessionIdRef, settleSessionGoal, persistSession, ensureOpenSession, stopSessionForRemoval, monoReplies } = input;

  const submitSession = useCallback(
    async (
      sessionId: string,
      text: string,
      attachments: Attachment[] = [],
      options?: SubmitOptions,
    ): Promise<boolean> => {
      const remote = sessionsRef.current.find(
        (session) => session.id === sessionId,
      );
      if (remote && remoteProjectFor(remote.cwd))
        return await (remoteSessionActions(sessionId)?.submit(
          text,
          attachments,
          options,
        ) ?? false);
      if (editedResends.isActive(sessionId)) return false;
      const teammateGate =
        remote && syncTeammateOwnerForSession(sessionId)
          ? await gateTeammateTurn(remote)
          : undefined;
      if (teammateGate?.refused) {
        enqueueHarnessEvent(sessionId, {
          type: "status",
          key: "teammate-gate",
          text: teammateGate.refused,
        });
        flushHarnessEvents();
        return false;
      }
      flushHarnessEvents();
      if (!options?.coldCacheBypass) {
        const target = sessionsRef.current.find((s) => s.id === sessionId);
        const endedAt = target ? lastTurnEndedAt(target.blocks) : undefined;
        const now = Date.now();
        if (
          target &&
          endedAt !== undefined &&
          shouldOfferColdResume({
            provider: target.harness,
            enabled: loadColdResumeEnabled(),
            now,
            busy: !!target.busy,
            automatic: isAutomaticSend(options),
            text,
            contextUsed: target.context?.used,
            lastTurnEndedAt: endedAt,
          })
        ) {
          setColdResumePrompt((pending) => {
            if (pending) return pending;
            return {
              sessionId,
              text,
              attachments,
              options,
              contextTokens: target.context?.used ?? 0,
              idleMs: now - endedAt,
            };
          });
          return false;
        }
      }
      if (renewsGoalBudget(options)) resetGoalContinuations(sessionId);
      const controlError = orchestrator.submissionError(
        sessionId,
        options?.managed,
      );
      if (controlError) {
        enqueueHarnessEvent(sessionId, { type: "status", text: controlError });
        flushHarnessEvents();
        return false;
      }
      if (options?.managed) {
        const target = sessionsRef.current.find((s) => s.id === sessionId);
        if (
          !target ||
          target.busy ||
          target.pendingSwitch ||
          isPreparingHandoff(target) ||
          removingSessionIds.current.has(sessionId)
        ) {
          options.onSettled?.({
            status: "failed",
            text: "",
            error: "Session is unavailable or already running",
          });
          return false;
        }
      }
      if (
        removingSessionIds.current.has(sessionId) ||
        switchingWorktrees.current.has(sessionId) ||
        workspaceNavigation.isSwitching(sessionId)
      )
        return false;
      const storedCurrent = sessionsRef.current.find((s) => s.id === sessionId);
      if (options?.appRequestId && !options.followsUp && storedCurrent?.busy)
        return false;
      if (
        options?.ciRepair &&
        storedCurrent &&
        (storedCurrent.busy ||
          storedCurrent.pendingSwitch ||
          isPreparingHandoff(storedCurrent))
      )
        return false;
      if (
        !storedCurrent ||
        storedCurrent.worktreeRemoved ||
        [...removingWorktreePaths.current].some((path) =>
          isEqualOrInside(sessionWorkCwd(storedCurrent), path),
        )
      )
        return false;
      const draftBlock = options?.draftBlockId
        ? storedCurrent.blocks.find(
            (block) =>
              block.id === options.draftBlockId &&
              block.role === "user" &&
              block.draft,
          )
        : undefined;
      if (options?.draftBlockId && !draftBlock) return false;
      const draftCleared = draftBlock
        ? {
            ...storedCurrent,
            blocks: storedCurrent.blocks.filter(
              (block) => block.id !== draftBlock.id,
            ),
          }
        : storedCurrent;
      let current = options?.buildTarget
        ? withPlanBuildTarget(draftCleared, options.buildTarget)
        : draftCleared;
      const editedResend = options?.resendEdited
        ? createEditedResendAttempt(current, options.onResendRejected)
        : undefined;
      if (options?.resendEdited && !editedResend) return false;
      const editedProviderTurnId = editedResend?.providerTurnId;
      if (editedResend) {
        current = replaceEditedResend(current);
      }
      const intent = options?.intent ?? "default";
      if (intent === "orchestrate") {
        try {
          const run = orchestrator.forSession(sessionId);
          if (run && ["active", "paused"].includes(run.status))
            throw new Error(
              "Stop the current orchestration run before preparing another proposal.",
            );
        } catch (error) {
          enqueueHarnessEvent(sessionId, {
            type: "status",
            text: error instanceof Error ? error.message : String(error),
          });
          flushHarnessEvents();
          return false;
        }
      }
      const approvedPlan = options?.planBlockId
        ? current.blocks.find(
            (block) =>
              block.id === options.planBlockId && block.role === "plan",
          )
        : undefined;
      if (intent === "build" && !approvedPlan?.text.trim()) return false;
      if (options?.queuedMessageId) {
        const mode =
          options.followUpBehavior === "steer" ? "steer" : "dispatch";
        if (!queuedMessageForSubmit(current, options.queuedMessageId, mode)) {
          return false;
        }
      }
      const noteCard =
        options && "noteCard" in options ? options.noteCard : current.noteCard;
      const handoffCard =
        options && "handoffCard" in options
          ? options.handoffCard
          : current.handoffCard;
      if (
        !text.trim() &&
        attachments.length === 0 &&
        !noteCard &&
        !handoffCard
      ) {
        return false;
      }
      if (isPreparingHandoff(current)) return false;
      saveRecentModelChoice(current.harness, current.model);
      let initialWorkCwd = sessionWorkCwd(current);
      const createDraftWorktree =
        !current.worktreeCwd && current.workspaceMode === "worktree";
      if (needsChatWorkspace(current.cwd) && !createDraftWorktree) {
        const isolatedCwd = await chatWorkspaceCwd(sessionId);
        if (!isolatedCwd) {
          enqueueHarnessEvent(sessionId, {
            type: "session.error",
            message:
              "Could not create this chat's workspace. Check the app data directory and try again.",
          });
          flushHarnessEvents();
          return false;
        }
        initialWorkCwd = isolatedCwd;
      }
      const accountProvider = supportsProviderAccounts(current.harness)
        ? current.harness
        : undefined;
      const providerAccountId = accountProvider
        ? (current.providerAccountId ??
          selectedProviderAccountId(accountProvider, current.cwd))
        : undefined;
      if (
        accountProvider &&
        providerAccountId &&
        !providerAccountExists(accountProvider, providerAccountId)
      ) {
        enqueueHarnessEvent(sessionId, {
          type: "session.error",
          message:
            "This conversation uses a removed provider account. Switch accounts from the usage control to start a new conversation.",
        });
        flushHarnessEvents();
        return false;
      }
      const submittedText = intent === "build" ? "Build approved plan" : text;
      const operatorCommand = consumeOperatorCommand(submittedText);
      if (
        operatorCommand.matched &&
        (intent !== "default" ||
          current.orchestrationLeadId ||
          current.inboxAsk ||
          orchestrator.run(sessionId))
      ) {
        enqueueHarnessEvent(sessionId, {
          type: "status",
          text: "Use /operator from a regular session turn, outside an orchestration run.",
        });
        flushHarnessEvents();
        return false;
      }
      const mono = isVibeSession(sessionId);
      const queuedMonoMessage =
        mono && options?.queuedMessageId
          ? current.queuedMessages?.find(
              (message) => message.id === options.queuedMessageId,
            )
          : undefined;
      const isTeammateTurn = getTeammatesState().profiles.some(
        (p) => p.sessionId === sessionId || p.id===sideThreadOwner(sessionId),
      );
      const operatorAccess = isTeammateTurn
        ? teammateTurnGetsFullAppAccess({
            prompt: operatorCommand.text,
            operatorRequested: operatorCommand.matched,
            operatorEnabledInThread: operatorEnabledInThread(current.blocks),
            automated: Boolean(
              options?.hiddenPrompt ||
                options?.managed ||
                options?.appRequestId ||
                options?.goalContinuation ||
                options?.monoSessionCompletion ||
                options?.ciRepair,
            ),
          })
        : operatorCommand.matched ||
          mono ||
          operatorEnabledInThread(current.blocks);
      const monoFirstTurn =
        mono &&
        !current.blocks.some((block) => block.role === "user" && !block.draft);
      const operatorPrompt = operatorCommand.matched
        ? operatorCommand.text.trim() ||
          "Explain what you can do in VibeGrid with the app CLI."
        : submittedText;
      let designCommand: { text: string; matched: boolean } = {
        text: operatorPrompt,
        matched: false,
      };
      if (CANVAS_INCLUDED) {
        if (loadCanvasEnabled()) {
          designCommand = (
            await import("../../features/canvas/model/designCommand")
          ).consumeDesignCommand(operatorPrompt);
        }
      }
      const designTurn = designCommand.matched;
      const promptText = designCommand.matched
        ? designCommand.text.trim() ||
          "Create a polished design for this project in the canvas."
        : operatorPrompt;
      const rawCommand =
        !operatorCommand.matched &&
        isNativeCommandPrompt(submittedText, current.harness);
      const ciContext = options?.ciRepair?.prompt ?? options?.ciContext;
      let harnessText =
        options?.ciRepair?.prompt ??
        (rawCommand ? submittedText : composeNoteMessage(noteCard, promptText));

      if (!rawCommand) {
        const hookOutcome = await hookRuntime.runTurnBefore({
          cwd: initialWorkCwd,
          sessionId,
          provider: current.harness,
          prompt: harnessText,
          intent,
        });
        if (hookOutcome.blocked) {
          enqueueHarnessEvent(sessionId, {
            type: "status",
            key: "workspace-hook",
            text: `Blocked by workspace hook: ${hookOutcome.reason ?? "hook veto"}`,
          });
          flushHarnessEvents();
          return false;
        }
        if (hookOutcome.promptSuffix) {
          harnessText += hookOutcome.promptSuffix;
        }
      }

      const pendingSwitch = pendingComposerSwitch(current);

      if (
        mono &&
        !options?.queuedMessageId &&
        (current.busy || current.queuedMessages?.length)
      ) {
        const next = sessionsRef.current.map((session) =>
          session.id === sessionId
            ? enqueueVibeMessage(
                {
                  ...session,
                  inboxCard: rawCommand ? session.inboxCard : undefined,
                  noteCard: rawCommand ? session.noteCard : undefined,
                  handoffCard: rawCommand ? session.handoffCard : undefined,
                },
                {
                  id: crypto.randomUUID(),
                  text,
                  attachments,
                  noteCard,
                  handoffCard,
                  intent,
                  steerWhenReady:
                    (options?.followUpBehavior ?? loadFollowUpBehavior()) === "steer",
                },
                rawCommand ? undefined : userTurnCards(noteCard),
              )
            : session,
        );
        sessionsRef.current = next;
        setSessions(next);
        dismissNoticesForContinuedSession(sessionId);
        return true;
      }

      if (mono && current.busy && options?.queuedMessageId) {
        const message = current.queuedMessages?.find(
          (entry) => entry.id === options.queuedMessageId,
        );
        if (
          !message ||
          !canSteerQueuedHead(current) ||
          !canSteerHarness(current.harness) ||
          operatorCommand.matched
        )
          return false;
        const gen = turnGen.current.get(sessionId);
        const change = (update: (session: Session) => Session) => {
          const next = sessionsRef.current.map((session) =>
            session.id === sessionId ? update(session) : session,
          );
          sessionsRef.current = next;
          setSessions(next);
        };
        return deliverQueuedFollowUp({
          message,
          current: () =>
            sessionsRef.current.find((session) => session.id === sessionId),
          isCurrentTurn: () => turnGen.current.get(sessionId) === gen,
          prepare: async () => {
            const latest = sessionsRef.current.find(
              (session) => session.id === sessionId,
            );
            if (latest) await upsertSession(latest);
            return {
              attachments: await prepareAttachments(attachments),
              text: await preparePrompt(harnessText, {
                harness: current.harness,
                sessionId,
                cwd: initialWorkCwd,
              }),
            };
          },
          steer: (prepared) =>
            steerHarnessTurn({
              harness: current.harness,
              sessionId,
              cwd: initialWorkCwd,
              model: current.model,
              modelSettings: current.modelSettings,
              text: inboxAskPrompt(
                rawCommand ? undefined : current.inboxAsk,
                prepared.text,
              ),
              attachments: prepared.attachments,
              isCurrent: () => turnGen.current.get(sessionId) === gen,
            }),
          delivered: () => {
            change((session) =>
              acknowledgeVibeMessage(session, message, {
                mode: "follow-up",
                text: submittedText,
                attachments: displayAttachments(attachments),
                cards: userTurnCards(noteCard),
              }),
            );
            flushHarnessEvents();
          },
          deferred: () =>
            change((session) => ({ ...session, turnReady: false })),
          failed: (error) =>
            change((session) => ({
              ...session,
              queueStatus: "paused",
              queuedMessages: session.queuedMessages?.map((entry) =>
                entry.id === message.id ? { ...entry, error } : entry,
              ),
            })),
        });
      }

      if (current.busy && !pendingSwitch) {
        if (
          operatorCommand.matched &&
          options?.queuedMessageId &&
          options.followUpBehavior === "steer"
        ) {
          enqueueHarnessEvent(sessionId, {
            type: "status",
            text: "/operator starts a new turn after the current turn finishes.",
          });
          flushHarnessEvents();
          return false;
        }
        const steerable =
          isLiveHarness(current.harness) && canSteerHarness(current.harness);
        const followUpBehavior =
          current.worktreePreparing ||
          intent === "plan" ||
          intent === "orchestrate" ||
          operatorCommand.matched
            ? "queue"
            :
              current.backgroundTasks?.length &&
              options?.followUpBehavior !== "queue"
              ? "steer"
              :
                mono
                ? steerable && options?.followUpBehavior !== "queue"
                  ? "steer"
                  : "queue"
                : (options?.followUpBehavior ?? loadFollowUpBehavior());
        if (followUpBehavior === "queue") {
          setSessions((prev) =>
            prev.map((s) =>
              s.id === sessionId
                ? {
                    ...s,
                    inboxCard: rawCommand ? s.inboxCard : undefined,
                    noteCard: rawCommand ? s.noteCard : undefined,
                    handoffCard: rawCommand ? s.handoffCard : undefined,
                    queuedMessages: [
                      ...(s.queuedMessages ?? []),
                      {
                        id: options?.appRequestId ?? crypto.randomUUID(),
                        text,
                        attachments,
                        noteCard,
                        handoffCard,
                        intent,
                      },
                    ],
                    queueStatus:
                      s.queueStatus === "paused" ? "paused" : "active",
                  }
                : s,
            ),
          );
          dismissNoticesForContinuedSession(sessionId);
          return true;
        }
        if (!steerable) {
          enqueueHarnessEvent(sessionId, {
            type: "status",
            text: `${current.harness} cannot take a follow-up mid-turn — wait for this turn to finish, or stop it first.`,
          });
          flushHarnessEvents();
          return false;
        }
        dismissNoticesForContinuedSession(sessionId);
        const visible = displayAttachments(attachments);
        const cards = userTurnCards(noteCard);
        const nextSessions = sessionsRef.current.map((s) => {
          if (s.id !== sessionId) return s;
          let next: Session = {
            ...s,
            inboxCard: rawCommand ? s.inboxCard : undefined,
            noteCard: rawCommand ? s.noteCard : undefined,
            handoffCard: rawCommand ? s.handoffCard : undefined,
          };
          if (options?.queuedMessageId) {
            next = dequeueQueuedMessage(next, options.queuedMessageId);
          }
          return appendSteerUser(next, submittedText, visible, {
            ...cards,
            ...(options?.appRequestId
              ? { appRequestId: options.appRequestId }
              : {}),
          });
        });
        sessionsRef.current = nextSessions;
        setSessions(nextSessions);
        const steerGen = turnGen.current.get(sessionId);
        void (async () => {
          try {
            const prepared = await prepareAttachments(attachments);
            const prompt = await preparePrompt(harnessText, {
              harness: current.harness,
              sessionId,
              cwd: initialWorkCwd,
            });
            await steerHarnessTurn({
              harness: current.harness,
              sessionId,
              cwd: initialWorkCwd,
              model: current.model,
              modelSettings: current.modelSettings,
              text: inboxAskPrompt(
                rawCommand ? undefined : current.inboxAsk,
                prompt,
              ),
              attachments: prepared,
              isCurrent: () => turnGen.current.get(sessionId) === steerGen,
            });
          } catch (error: unknown) {
            const message =
              error instanceof Error
                ? error.message
                : `${current.harness} could not steer the active turn`;
            enqueueHarnessEvent(sessionId, {
              type: "session.error",
              message,
            });
            flushHarnessEvents();
          }
        })();
        return true;
      }

      if (
        !options?.projectLocationReady &&
        looksLikeProject(current.cwd) &&
        !current.worktreeCwd
      ) {
        const submissionTabId = tabsRef.current.find((tab) =>
          leafIds(tab.layout).includes(sessionId),
        )?.id;
        const fleetGroupId = current.fleet?.launchGroupId;
        const submittingToStoppedFleet =
          fleetGroupId != null && getFleet(fleetGroupId)?.phase === "aborted";
        const submissionFleetEpoch = fleetGroupId
          ? fleetEpoch(fleetGroupId)
          : undefined;
        const isCurrentSubmission = () => {
          if (!sessionsRef.current.some((session) => session.id === sessionId))
            return false;
          if (
            submissionTabId &&
            !tabsRef.current.some(
              (tab) =>
                tab.id === submissionTabId &&
                leafIds(tab.layout).includes(sessionId),
            )
          )
            return false;
          if (!fleetGroupId) return true;
          if (submittingToStoppedFleet)
            return (
              getFleet(fleetGroupId)?.phase === "aborted" &&
              fleetEpoch(fleetGroupId) === submissionFleetEpoch
            );
          return (
            getFleet(fleetGroupId)?.phase !== "aborted" &&
            fleetEpoch(fleetGroupId) === submissionFleetEpoch
          );
        };
        const key = pathKey(current.cwd);
        let sync = projectLocationSyncs.current.get(key);
        if (!sync) {
          sync = synchronizeProjectLocation(current.cwd);
          projectLocationSyncs.current.set(key, sync);
          void sync.then(
            () => projectLocationSyncs.current.delete(key),
            () => projectLocationSyncs.current.delete(key),
          );
        }
        return submitAfterProjectSync({
          cwd: current.cwd,
          sync,
          applyLocationChange: applyProjectLocationChange,
          isCurrent: isCurrentSubmission,
          submit: async () => {
            const accepted = await submitAfterProjectSyncRef.current(
              sessionId,
              text,
              attachments,
              { ...options, projectLocationReady: true },
            );
            if (!accepted) {
              editedResend?.reject();
              options?.onSettled?.({
                status: "failed",
                text: "",
                error:
                  "The chat became unavailable before the request could start. Try again when it is ready.",
              });
            }
            return accepted;
          },
          onError: (error: unknown) => {
            const message =
              error instanceof Error
                ? error.message
                : "The project folder could not be opened.";
            enqueueHarnessEvent(sessionId, {
              type: "session.error",
              message,
            });
            flushHarnessEvents();
            editedResend?.reject();
            options?.onSettled?.({
              status: "failed",
              text: "",
              error: message,
            });
          },
        });
      }

      const monoRotationReason =
        mono && !pendingSwitch && !editedResend
          ? rotationReason(current)
          : undefined;
      const monoRotation = monoRotationReason
        ? planRotation(
            current.blocks,
            loadVibeRotation(sessionId),
            monoRotationReason,
            Date.now(),
          )
        : undefined;

      const gen = (turnGen.current.get(sessionId) ?? 0) + 1;
      turnGen.current.set(sessionId, gen);
      const proposalId =
        intent === "orchestrate" ? crypto.randomUUID() : undefined;
      let proposalDraft: OrchestrationProposal | undefined = proposalId
        ? {
            version: 1,
            leadId: sessionId,
            cwd: current.cwd,
            checkoutCwd: initialWorkCwd,
            request: options?.orchestrationRevision
              ? revisedOrchestrationRequest(
                  options.orchestrationRevision.request,
                  harnessText,
                )
              : harnessText,
            author: {
              harness: current.harness,
              model: current.model,
              name: resolveModel(current.harness, current.model).name,
            },
            settings: { choices: [], maxWorkers: 2 },
            status: "planning",
            title: "Orchestration plan",
            summary: "",
            tasks: [],
          }
        : undefined;
      const isFirstTurn = current.blocks.length === 0;
      const placeholderTitle =
        canReplaceSessionTitle(
          current.title,
          current.harness,
          HARNESS_LABEL[current.harness],
        ) || !!draftBlock;
      const titleSeed =
        isFirstTurn &&
        !current.inboxCard &&
        !current.noteCard &&
        placeholderTitle
          ? titleFromPrompt(
              operatorCommand.matched || designCommand.matched
                ? promptText
                : submittedText,
              current.harness,
              attachments,
            )
          : current.title;
      const visible = displayAttachments(attachments);
      const card =
        options?.secondOpinion ??
        (handoffCard ? handoffTurnCard(handoffCard) : undefined);
      const visibleText = operatorCommand.matched || designCommand.matched
        ? promptText
        : card?.kind === "handoff"
          ? submittedText
          : card
            ? SECOND_OPINION_TITLE
            : submittedText;
      const cards = {
        ...(rawCommand ? undefined : userTurnCards(noteCard, card)),
        ...(ciContext ? { ciContext } : {}),
        ...(operatorCommand.matched ? { vibegrid: true } : {}),
        ...(intent === "plan" || intent === "orchestrate" ? { intent } : {}),
        ...(options?.appRequestId
          ? { appRequestId: options.appRequestId }
          : {}),
        ...(options?.managed || options?.monoSessionCompletion
          ? { internal: true }
          : {}),
        ...(options?.monoSessionCompletion
          ? { monoSessionCompletion: options.monoSessionCompletion }
          : {}),
      };
      const live = isLiveHarness(current.harness);
      if (current.fleet && live) resumeFleet(current.fleet.launchGroupId);
      const queuedHandoff =
        live && !pendingSwitch ? pendingHandoff(current) : null;

      if (pendingSwitch && current.busy) {
        void cancelHarnessTurn(pendingSwitch.from, sessionId).catch(
          () => undefined,
        );
      }

      dismissNoticesForContinuedSession(sessionId);
      const commitSubmittedTurn = () => {
        setSessions((prev) =>
          prev.map((s) => {
            if (s.id !== sessionId) return s;
            const draftRemoved = draftBlock
              ? {
                  ...s,
                  blocks: s.blocks.filter(
                    (block) => block.id !== draftBlock.id,
                  ),
                }
              : s;
            const selected = options?.buildTarget
              ? withPlanBuildTarget(draftRemoved, options.buildTarget)
              : draftRemoved;
            const titled = isFirstTurn ? titleSeed : selected.title;
            let next: Session = {
              ...selected,
              providerAccountId,
              usageLimit: undefined,
              turnState: "starting",
              turnStateAt: Date.now(),
              pendingRequest: text,
              worktreePreparing: createDraftWorktree
                ? true
                : selected.worktreePreparing,
              inboxCard:
                rawCommand || options?.ciRepair ? s.inboxCard : undefined,
              noteCard:
                rawCommand || options?.ciRepair ? s.noteCard : undefined,
              handoffCard:
                rawCommand || options?.ciRepair ? s.handoffCard : undefined,
            };
            if (editedResend) {
              next = editedResend.replace(next);
            }
            if (approvedPlan && intent === "build") {
              next = {
                ...next,
                blocks: next.blocks.map((block) =>
                  block.id === approvedPlan.id && block.role === "plan"
                    ? {
                        ...block,
                        plan: {
                          ...(block.plan ?? { status: "ready" as const }),
                          status: "building" as const,
                          approvedText: block.text,
                        },
                      }
                    : block,
                ),
              };
            }
            if (options?.queuedMessageId) {
              next = dequeueQueuedMessage(next, options.queuedMessageId);
            }
            if (!live) {
              return {
                ...next,
                title: titled,
                pendingSwitch: undefined,
                busy: false,
                turnState: "failed",
                pendingRequest: undefined,
                blocks: [
                  ...next.blocks,
                  ...(queuedMonoMessage?.blockId || options?.hiddenPrompt
                    ? []
                    : [
                        {
                          id: crypto.randomUUID(),
                          role: "user",
                          text: visibleText,
                          ...(visible.length > 0
                            ? { attachments: visible }
                            : {}),
                          ...cards,
                        } as Block,
                      ]),
                  {
                    id: crypto.randomUUID(),
                    role: "system",
                    text: `${next.harness} is not connected yet — install and sign in to that provider, then retry.`,
                    notice: "error",
                  },
                ],
              };
            }
            if (pendingSwitch) {
              const sealed = stopStreaming({
                ...next,
                title: titled,
                pendingSwitch: undefined,
              });
              const prepared = appendPreparingHandoff(
                sealed,
                pendingSwitch.from,
                next.harness,
                {
                  from: pendingSwitch.fromProviderAccountId,
                  to: next.providerAccountId,
                },
              );
              if (options?.hiddenPrompt) {
                return { ...prepared, busy: true, turnReady: false };
              }
              return queuedMonoMessage
                ? acknowledgeVibeMessage(prepared, queuedMonoMessage, {
                    mode: "new-turn",
                    text: visibleText,
                    attachments: visible,
                    cards,
                  })
                : appendUser(prepared, visibleText, visible, cards);
            }
            if (options?.hiddenPrompt) {
              return { ...next, title: titled, busy: true, turnReady: false };
            }
            return queuedMonoMessage
              ? acknowledgeVibeMessage(
                  { ...next, title: titled },
                  queuedMonoMessage,
                  {
                    mode: "new-turn",
                    text: visibleText,
                    attachments: visible,
                    cards,
                  },
                )
              : appendUser(
                  { ...next, title: titled },
                  visibleText,
                  visible,
                  cards,
                );
          }),
        );
      };
      if (!options?.resendEdited) {
        flushSync(commitSubmittedTurn);
      }
      recordTurnAuthority(
        computeTurnAuthority({
          sessionId,
          prompt: text,
          session: sessionsRef.current.find((s) => s.id === sessionId) ?? current,
          delegations: getTeammatesState().delegations,
        }),
      );

      const launchTitleGeneration = (workCwd: string) => {
        if (
          !live ||
          !shouldGenerateSessionTitle(
            isFirstTurn,
            placeholderTitle,
            options?.refreshTitle,
          )
        ) {
          return;
        }
        const titleMessage =
          harnessText || attachments.map((file) => file.name).join(", ");
        // EXTERNAL(OpenCode): OpenCode accounts may enforce a single concurrent request limit,
        // so generating an LLM title in parallel would compete with the first turn.
        const generatedTitle =
          current.harness === "opencode"
            ? Promise.resolve(null)
            : generateHarnessTitle(current.harness, {
                sessionId,
                cwd: workCwd,
                message: titleMessage,
                providerAccountId,
              });
        void generatedTitle
          .then(async (generated) => {
            if (
              options?.refreshTitle &&
              !isFirstTurn &&
              turnGen.current.get(sessionId) !== gen
            ) {
              return;
            }
            const linkedWorkItem = await resolveLinkedWorkItem(
              titleMessage,
              workCwd,
              generated?.workItem ?? null,
            );
            if (!generated && !linkedWorkItem) return;
            setSessions((prev) =>
              prev.map((s) => {
                if (s.id !== sessionId) return s;
                let next = s;
                if (
                  generated &&
                  (options?.refreshTitle ||
                    canReplaceSessionTitle(s.title, s.harness, titleSeed))
                ) {
                  next = {
                    ...next,
                    title: formatSessionTitle(s.harness, generated.title),
                  };
                }
                if (linkedWorkItem && !next.linkedWorkItem) {
                  next = { ...next, linkedWorkItem };
                }
                return next;
              }),
            );
          })
          .catch(() => undefined);
      };

      if (!live) {
        if (pendingSwitch) {
          void forgetHarnessSession(pendingSwitch.from, sessionId).catch(
            () => undefined,
          );
        }
        editedResend?.reject();
        options?.onSettled?.({
          status: "failed",
          text: "",
          error: "Harness is not connected",
        });
        return true;
      }
      if (editedResend && canRewindHarnessLastTurn(current.harness)) {
        editedResends.start(sessionId);
        const locked = sessionsRef.current.map((session) =>
          session.id === sessionId ? { ...session, busy: true } : session,
        );
        sessionsRef.current = locked;
        syncDockBadge(locked);
        setSessions(locked);
      } else if (editedResend) {
        await forgetHarnessSession(current.harness, sessionId).catch(
          () => undefined,
        );
        editedResend.markProviderRewound();
      }

      if (proposalId && proposalDraft) {
        const draft = proposalDraft;
        setSessions((prev) =>
          prev.map((session) =>
            session.id === sessionId
              ? {
                  ...session,
                  blocks: [...session.blocks, proposalBlock(proposalId, draft)],
                }
              : session,
          ),
        );
      }

      let controlOutcome: ControlOutcome = {
        status: "failed",
        text: "",
        error: "Turn did not complete",
      };
      let turnStarted = false;
      let canvasTurnId = "";
      let telemetryTurnStart: number | null = null;
      let monoRunId: string | undefined;
      let completedProposal: OrchestrationProposal | undefined;
      const turnEventRef: { current?: TurnEventRouter } = {};
      void (async () => {
        let workCwd = initialWorkCwd;
        if (createDraftWorktree) {
          const tree = await createWorktree(
            current.cwd,
            temporaryWorktreeBranchName(),
            current.worktreeBase || "HEAD",
            false,
          );
          workCwd = tree.path;
          workspacePins.current.set(sessionId, currentWorkspace(current.cwd));
          if (proposalDraft)
            proposalDraft = { ...proposalDraft, checkoutCwd: tree.path };
          setSessions((prev) =>
            prev.map((session) =>
              session.id === sessionId
                ? {
                    ...session,
                    worktreeCwd: tree.path,
                    branch: tree.branch ?? undefined,
                    workspaceMode: undefined,
                    worktreeBase: undefined,
                    worktreePreparing: undefined,
                  }
                : session,
            ),
          );
          notifyReviewChanged(sessionId);

          const branchMessage =
            harnessText || attachments.map((file) => file.name).join(", ");
          const branchHarness = pickTextHarness(current.harness);
          void generateHarnessBranchName(
            branchHarness,
            workCwd,
            branchMessage,
            branchHarness === current.harness ? providerAccountId : undefined,
          )
            .then(async (fragment) => {
              const branch = fragment ? namedWorktreeBranch(fragment) : null;
              if (!branch) return;
              const renamed = await renameWorktreeBranch(
                current.cwd,
                tree.path,
                branch,
              );
              setSessions((prev) =>
                prev.map((session) =>
                  session.id === sessionId &&
                  pathKey(sessionWorkCwd(session)) === pathKey(tree.path)
                    ? { ...session, branch: renamed.branch ?? undefined }
                    : session,
                ),
              );
            })
            .catch(() => undefined);
        }
        launchTitleGeneration(workCwd);
        if (turnGen.current.get(sessionId) !== gen) return;
        if (proposalDraft && proposalId) {
          const settings = await discoverOrchestrationSettings();
          if (turnGen.current.get(sessionId) !== gen) return;
          proposalDraft = { ...proposalDraft, settings };
          const discovering = proposalDraft;
          setSessions((prev) =>
            prev.map((session) =>
              session.id === sessionId
                ? withOrchestrationProposal(session, proposalId, discovering)
                : session,
            ),
          );
        }
        let wrap = handoffCard
          ? {
              from: handoffCard.from,
              to: current.harness,
              text: handoffCard.brief,
            }
          : queuedHandoff;
        if (pendingSwitch) {
          let agentText = "";
          if (
            shouldAskOutgoingAgent(current) &&
            isLiveHarness(pendingSwitch.from)
          ) {
            try {
              agentText = await requestOutgoingHandoff({
                harness: pendingSwitch.from,
                sessionId,
                cwd: workCwd,
                model: pendingSwitch.fromModel,
                modelSettings: pendingSwitch.fromSettings,
                providerAccountId: pendingSwitch.fromProviderAccountId,
                userRequest: text,
              });
            } catch {
              agentText = "";
            }
          }
          if (turnGen.current.get(sessionId) !== gen) return;
          const latest = sessionsRef.current.find((s) => s.id === sessionId);
          const brief = chooseHandoffBrief(agentText, latest ?? current, text);
          await forgetHarnessSession(pendingSwitch.from, sessionId).catch(
            () => undefined,
          );
          if (turnGen.current.get(sessionId) !== gen) return;
          wrap = { from: pendingSwitch.from, to: current.harness, text: brief };
        }

        const revealHandoff = (brief: string) => {
          setSessions((prev) =>
            prev.map((s) => {
              if (s.id !== sessionId || !isPreparingHandoff(s)) return s;
              return { ...completeHandoff(s, brief), busy: true };
            }),
          );
        };

        const planEventKey = planTurnKey(gen);
        let previewChunk: ((chunk: string | null) => string) | undefined;
        const turnEvents = createTurnEventRouter({
          previewChunk: (chunk) => previewChunk?.(chunk),
          sessionId,
          generation: gen,
          getGeneration: (id) => turnGen.current.get(id),
          intent,
          proposalDraft: !!proposalDraft,
          planKey: planEventKey,
          wrapText: wrap?.text,
          editedResend: editedResend ?? undefined,
          onSettled: !!options?.onSettled,
          workCwd,
          orchestration: {
            observe: (id, event) => orchestrator.observe(id, event),
            forSession: (id) => orchestrator.forSession(id),
          },
          nudgeOpenEditors,
          trackSessionEdits,
          revealHandoff,
          enqueue: enqueueHarnessEvent,
          flushCommit: () => flushSync(commitSubmittedTurn),
          applyRecoveredSession: (recovered) => {
            flushSync(() => {
              setSessions((prev) =>
                prev.map((session) =>
                  session.id === sessionId && recovered ? recovered : session,
                ),
              );
            });
          },
          readSession: (id) =>
            sessionsRef.current.find((session) => session.id === id),
        });
        turnEventRef.current = turnEvents;

        const checkpointTurnId =
          !current.inboxAsk && !orchestrator.forSession(sessionId)
            ? await beginSessionTurn(
                sessionId,
                workCwd,
                sessionEditPaths(current.blocks),
              )
            : undefined;
        if (turnGen.current.get(sessionId) !== gen) {
          if (checkpointTurnId) {
            await finishSessionTurn(sessionId, workCwd, {
              turnId: checkpointTurnId,
            });
          }
          return;
        }
        let buildSucceeded = false;
        try {
          const prepared = await prepareAttachments(attachments);
          const prompt =
            intent === "build" && approvedPlan
              ? buildPlanPrompt(approvedPlan.text)
              : await preparePrompt(harnessText, {
                  harness: current.harness,
                  sessionId,
                  cwd: workCwd,
                });
          const turnPrompt = proposalDraft
            ? options?.orchestrationRetry?.response
              ? orchestrationRepairPrompt({
                  ...proposalDraft,
                  error: options.orchestrationRetry.error,
                  response: options.orchestrationRetry.response,
                })
              : options?.orchestrationRevision
                ? orchestrationRevisionPrompt(
                    proposalDraft,
                    options.orchestrationRevision,
                  )
                : orchestrationPlanningPrompt(
                  prompt,
                  proposalDraft.settings,
                  proposalDraft.checkoutCwd ?? proposalDraft.cwd,
                )
            : intent === "plan" && !rawCommand
              ? planTurnPrompt(prompt)
              : prompt;
          const earlier = queuedHandoff
            ? userMessagesAfterHandoff(current)
            : [];
          if (editedResend && canRewindHarnessLastTurn(current.harness)) {
            try {
              await rewindHarnessLastTurn({
                harness: current.harness,
                sessionId,
                cwd: workCwd,
                model: current.model,
                modelSettings: current.modelSettings,
                providerAccountId,
                runtimeMode: teammateGate?.runtimeMode ?? current.runtimeMode,
                ephemeral: current.ephemeral === true,
                codexStore: mono ? "mono" : undefined,
                controlsAgents:
                  operatorAccess ||
                  isTeammateTurn ||
                  orchestrator.run(sessionId)?.status === "active",
                ...(editedProviderTurnId
                  ? { providerTurnId: editedProviderTurnId }
                  : {}),
                onEvent: (event) => {
                  if (turnGen.current.get(sessionId) !== gen) return;
                  enqueueHarnessEvent(sessionId, event);
                },
              });
            } catch (error) {
              flushHarnessEvents();
              editedResend.reject();
              throw error;
            }
            editedResend.markProviderRewound();
            flushHarnessEvents();
            if (turnGen.current.get(sessionId) !== gen) {
              const latest = sessionsRef.current.find(
                (session) => session.id === sessionId,
              );
              if (
                !latest ||
                (!latest.busy &&
                  latest.providerSessionId === current.providerSessionId)
              ) {
                await forgetHarnessSession(current.harness, sessionId).catch(
                  () => undefined,
                );
                if (latest) {
                  setSessions((prev) =>
                    prev.map((session) =>
                      session.id === sessionId &&
                      session.providerSessionId === current.providerSessionId
                        ? { ...session, providerSessionId: undefined }
                        : session,
                    ),
                  );
                }
              }
              turnEvents.recoverEditedResend();
              return;
            }
          }
          const sendTurn = (text: string, turnAttachments = prepared) =>
            sendHarnessTurn({
              harness: current.harness,
              sessionId,
              cwd: workCwd,
              model: options?.watchModel || current.model,
              modelSettings: current.modelSettings,
              providerAccountId,
              runtimeMode: teammateGate?.runtimeMode ?? current.runtimeMode,
              ephemeral: current.ephemeral === true,
              codexStore: mono ? "mono" : undefined,
              intent: intent === "orchestrate" ? "plan" : intent,
              controlsAgents:
                operatorAccess ||
                isTeammateTurn ||
                orchestrator.run(sessionId)?.status === "active",
              appAccess: operatorAccess,
              teammateTurn: isTeammateTurn,
              additionalFolders: isLocalProject(current.cwd)
                ? loadProjectFolders(current.cwd)
                : undefined,
              text,
              attachments: turnAttachments,
              ...(editedResend ? { onAccepted: turnEvents.acceptEditedResend } : {}),
              onEvent: turnEvents.route,
              isCurrent: () => turnGen.current.get(sessionId) === gen,
            });
          let sendText = orchestrator.prompt(
            sessionId,
            inboxAskPrompt(
              rawCommand ? undefined : current.inboxAsk,
              wrap && !rawCommand
                ? wrapHandoffPrompt(
                    wrap.text,
                    wrap.from,
                    turnPrompt.trim() || CONTINUE_PROMPT,
                    earlier,
                  )
                : turnPrompt,
            ),
          );
          if (current.compactionBrief && !rawCommand) {
            sendText = wrapCompactionPrompt(current.compactionBrief, sendText);
          }
          if (monoRotation) {
            if (current.harness === "codex" && current.providerSessionId) {
              await migrateVibeCodexSession({
                sessionId,
                threadId: current.providerSessionId,
                cwd: workCwd,
                providerAccountId,
              });
            }
            await forgetHarnessSession(current.harness, sessionId).catch(
              () => undefined,
            );
            const fresh = (session: Session) =>
              session.id === sessionId
                ? {
                    ...session,
                    providerSessionId: undefined,
                    context: undefined,
                  }
                : session;
            current = fresh(current);
            sessionsRef.current = sessionsRef.current.map(fresh);
            setSessions((prev) => prev.map(fresh));
            saveVibeRotation(sessionId, monoRotation.rotation);
          }
          const monoRecord = mono ? vibeForSession(sessionId) : undefined;
          const agentLook = monoRecord ? vibeLook(monoRecord) : undefined;
          const agentFiles = monoRecord
            ? await loadVibeFiles(monoRecord.id).catch(() => undefined)
            : undefined;
          const handedFiles = agentFiles &&
            agentLook && {
              ...agentFiles,
              soulHash: `${agentFiles.soulHash}:${agentLook.name}:${agentLook.projects
                .map((project) => project.path)
                .join("|")}:${VIBE_PROMPT_VERSION}`,
            };
          const agentPlan = handedFiles
            ? planAgentContext(
                sessionId,
                current.providerSessionId,
                handedFiles,
              )
            : undefined;
          const handAgent = agentPlan ? agentPlan.soul : monoFirstTurn;
          const appContext: string[] = [];
          if (monoRotation) {
            appContext.push(monoRotation.brief(sessionId));
          }
          const habitPosts = mono ? unseenHabitPosts(current.blocks) : [];
          if (habitPosts.length) {
            appContext.push(habitPostsContext(habitPosts));
          }
          if (
            agentFiles &&
            agentLook &&
            agentPlan &&
            (agentPlan.soul || agentPlan.memory)
          ) {
            appContext.push(vibeContext(agentLook, agentFiles, agentPlan, { identity: getTeammatesState().profiles.some((p) => p.sessionId === sessionId || p.id===sideThreadOwner(sessionId)) ? "teammate" : "vibe" }));
          }
          const goalContext = sessionGoalContext(
            await loadSessionGoal(sessionId),
          );
          if (goalContext) appContext.push(goalContext);
          const instructionsContext = projectInstructionsContext(current.cwd);
          if (instructionsContext) appContext.push(instructionsContext);
          const projectFolders = isLocalProject(current.cwd)
            ? loadProjectFolders(current.cwd)
            : [];
          if (projectFolders.length > 0) {
            const foldersIssue = projectFoldersSessionIssue({
              provider: current.harness,
            });
            if (foldersIssue) throw new Error(foldersIssue);
            const foldersContext = buildProjectFoldersPreamble({
              primaryFolder: workCwd,
              additionalFolders: projectFolders,
              worktreeOf: workCwd !== current.cwd ? current.cwd : undefined,
            });
            if (foldersContext) appContext.push(foldersContext);
          }
          appContext.push(inlineVisualPrompt());
          if (
            intent !== "plan" &&
            intent !== "orchestrate" &&
            !operatorCommand.matched
          ) {
            appContext.push(taskListPrompt());
          }
          const teammateTurnState = getTeammatesState();
          const teammateProfile = teammateTurnState.profiles.find(
            (p) => p.sessionId === sessionId || p.id===sideThreadOwner(sessionId),
          );
          const needsCliContext =
            operatorCommand.matched || handAgent || Boolean(teammateProfile);
          if (needsCliContext) {
            const cliPath = await invoke<string>("app_cli_path").catch(() => "vibegrid");
            const cli = `${shellPath(cliPath)} app`;
            const scopedTeammateOnly = Boolean(teammateProfile) && !operatorAccess;
            if (scopedTeammateOnly) {
              appContext.push(
                `<vibegrid_app>\nDuring this active teammate turn your local CLI credential is authorized for the Crew teammate tools (teammates.list, teammates.workspace, teammates.delegate, teammates.delegations, teammates.request_pr, teammates.propose, teammates.suggest, teammates.add_project), memory tools (memory.read, memory.search, memory.add), and sessions.list, sessions.read and sessions.send for running tasks. Pass arguments with --json '<JSON>'. Run \`${cli} --help\` for exact JSON fields. The credential is already in your environment; never print it, and do not call outside an active turn. Broader app actions (sessions.start, sessions.stop, worktrees.*, notes.*) require the user's explicit /operator command in a thread or an isolated task worktree.\n</vibegrid_app>`,
              );
            } else {
              appContext.push(
                `<vibegrid_app>\n${handAgent ? "App access is always enabled in this thread." : "The user's Operator command enables app access in this thread, including later turns without the command."} You can start sessions, list and create project worktrees, choose a new session's checkout, read, continue, stop, archive or delete other project sessions, save unsent drafts, organize session folders, and read or write saved notes through its local CLI. Run \`${cli} --help\` when you need the exact commands and JSON fields. When reading another session, start with its latest two or three user/assistant exchanges. Request older exchanges with nextBefore or a larger excerpt only if needed. The CLI uses a session credential already in your environment; never print it. New sessions inherit this session's permission mode unless runtimeMode is set explicitly. For a new session with a draft, call sessions.start with its prompt and draft:true; do not submit a seed prompt. Sessions you start appear in the user's sidebar under this session without opening; the user opens them when they want. Only set placement right or down, or reveal:true, when the user asks to see a session open or side by side. The returned ID can be used as besideSessionId to split its pane again or moved into a folder immediately. A normal sessions.start submits its prompt but returns after acceptance, so do not wait for that agent to finish before organizing it.\n</vibegrid_app>`,
              );
            }
            if (teammateProfile) {
              const section = await buildTeammateContextSectionForTurn({
                sessionId,
                profile: teammateProfile,
                promptText: turnPrompt,
                workCwd,
                cli,
                state: teammateTurnState,
                sessions: sessionsRef.current,
              }).catch(() => "");
              if (section) appContext.push(section);
              appContext.push(
                renderTeammateToolsGuide(cli, {
                  teammatesCliAvailable: true,
                  fullAppAccess: operatorAccess,
                }),
              );
            }
          }
          const workerTask = teammateProfile
            ? undefined
            : teammateTurnState.tasks.find((t) => t.workerSessionId === sessionId);
          const workerProfile = teammateTurnState.profiles.find(
            (p) => p.id === workerTask?.teammateId,
          );
          if (workerTask && workerProfile) {
            const section = await buildWorkerContextSectionForTurn({
              task: workerTask,
              profile: workerProfile,
              state: teammateTurnState,
              workCwd,
            }).catch(() => "");
            if (section) appContext.push(section);
          }
          if (CANVAS_INCLUDED) {
            if (!mono && loadCanvasEnabled()) {
              const { canvasBridgeStart, canvasBridgeStop, canvasMcpServer } =
                await import("../../features/canvas/model/canvasApi");
              const { buildCanvasToolsNotice, buildCanvasTurnContext } =
                await import("../../features/canvas/model/canvasTurnContext");
              const turnId = crypto.randomUUID();
              try {
                await canvasBridgeStart({
                  sessionId,
                  threadId: sessionId,
                  turnId,
                });
                canvasTurnId = turnId;
              } catch {
                try {
                  await canvasBridgeStop(sessionId);
                  await canvasBridgeStart({
                    sessionId,
                    threadId: sessionId,
                    turnId,
                  });
                  canvasTurnId = turnId;
                } catch {
                  canvasTurnId = "";
                }
              }
              if (canvasTurnId) {
                const canvasCli = await canvasMcpServer(sessionId)
                  .then((server) => server.command)
                  .catch(() => undefined);
                appContext.push(buildCanvasToolsNotice(canvasCli));
                if (designTurn) {
                  const { DESIGN_TURN_DIRECTIVE } = await import(
                    "../../features/canvas/model/designCommand"
                  );
                  appContext.push(DESIGN_TURN_DIRECTIVE);
                }
                const canvasContext = await buildCanvasTurnContext(
                  sessionId,
                  promptText,
                  workCwd,
                ).catch(() => null);
                if (canvasContext) appContext.push(canvasContext);
                if (designTurn || canvasContext) {
                  const { canvasMessageStream } = await import("../../features/canvas/model/canvasStream");
                  previewChunk = canvasMessageStream(turnId);
                  appContext.push("Only for Canvas design writes when tool arguments are buffered, stream a small layout preview in assistant text before each write. Enclose the exact JSON arguments in <<<canvas-preview>>> and <<<end-preview>>> with workId and pageId first, then title and html or frameId and operations. Use the real Canvas tool to commit. Skip previews for analysis and non-design tasks.");
                }
              }
            }
          }
          if (mono && !rawCommand) sendText = vibeTurn(sendText, appContext);
          else if (appContext.length)
            sendText += `\n\n${appContext.join("\n\n")}`;
          if (turnGen.current.get(sessionId) !== gen) return;
          if (
            mono &&
            monoRecord &&
            checkpointTurnId &&
            !isHabitRun(sessionId) &&
            !current.automationId
          ) {
            monoRunId = checkpointTurnId;
            startVibeRun({
              id: checkpointTurnId,
              kind: "conversation",
              monoId: monoRecord.id,
              sessionId,
              startedAt: Date.now(),
              actor: agentLook?.name,
              branch:
                sessionsRef.current.find((session) => session.id === sessionId)
                  ?.branch ?? current.branch,
            });
          }
          turnStarted = true;
          telemetryTurnStart = performance.now();
          const dispatch = await sendTurn(sendText);
          if (!dispatch.dispatched) {
            turnEvents.recoverEditedResend();
            return;
          }
          if (!current.blocks.some((block) => block.role === "user" && !block.draft)) {
            trackSessionStarted(current.harness);
          }
          if (agentFiles) {
            recordAgentContext(
              sessionId,
              sessionsRef.current.find((session) => session.id === sessionId)
                ?.providerSessionId ?? current.providerSessionId,
              handedFiles ?? agentFiles,
            );
          }
          turnEvents.acceptEditedResend();
          if (proposalDraft && !turnEvents.providerFailureSeen) {
            completedProposal = await completeOrRepairOrchestrationProposal(
              proposalDraft,
              turnEvents.nativeProposalText || turnEvents.proposalText,
              async (repairPrompt) => {
                turnEvents.proposalText = "";
                turnEvents.nativeProposalText = "";
                const repaired = await sendTurn(repairPrompt, []);
                if (!repaired.dispatched)
                  throw new Error(
                    "The lead could not dispatch the repair turn.",
                  );
                if (turnEvents.providerFailureSeen)
                  throw new Error(
                    (turnEvents.controlOutcomeError ?? controlOutcome.error) ??
                      "The lead could not repair the proposal.",
                  );
                return turnEvents.nativeProposalText || turnEvents.proposalText;
              },
              () =>
                turnGen.current.get(sessionId) === gen &&
                !isProviderFailureText(turnEvents.nativeProposalText || turnEvents.proposalText),
            );
          }
          if (turnGen.current.get(sessionId) !== gen) return;
          if (wrap) {
            sessionsRef.current = sessionsRef.current.map((s) => {
              if (s.id !== sessionId) return s;
              const ready = isPreparingHandoff(s)
                ? completeHandoff(s, wrap.text)
                : s;
              return rawCommand ? ready : consumeHandoff(ready);
            });
            setSessions(sessionsRef.current);
          }
          if (current.compactionBrief && !rawCommand) {
            sessionsRef.current = sessionsRef.current.map((s) =>
              s.id === sessionId ? consumeCompactionBrief(s) : s,
            );
            setSessions(sessionsRef.current);
          }
          buildSucceeded = true;
        } catch (error: unknown) {
          turnEvents.recoverEditedResend();
          if (turnGen.current.get(sessionId) !== gen) return;
          if (wrap) revealHandoff(wrap.text);
          const message =
            error instanceof Error
              ? error.message
              : String(error) || `${current.harness} adapter failed`;
          controlOutcome.error = message;
          turnEvents.controlOutcomeError = message;
          if (!turnEvents.providerFailureSeen) {
            enqueueHarnessEvent(sessionId, {
              type: "session.error",
              message,
            });
          }
          turnEvents.providerFailureSeen = true;
        } finally {
          if (turnEvents.providerFailureSeen && turnGen.current.get(sessionId) === gen) {
            await stopHarnessSession(current.harness, sessionId).catch(
              () => undefined,
            );
          }
          if (checkpointTurnId) {
            await finishSessionTurn(sessionId, workCwd, {
              turnId: checkpointTurnId,
            });
          }
          if (turnGen.current.get(sessionId) !== gen) return;
          flushHarnessEvents();
          controlOutcome = {
            status:
              turnEvents.providerFailureSeen ||
              isProviderFailureText(turnEvents.controlText) ||
              !buildSucceeded
                ? "failed"
                : "completed",
            text: turnEvents.controlText.trim(),
            ...(turnEvents.providerFailureSeen ? { error: (turnEvents.controlOutcomeError ?? controlOutcome.error) } : {}),
          };
          await flushSessionCheckpoint(sessionId);
          if (turnGen.current.get(sessionId) !== gen) return;
          setSessions((prev) =>
            prev.map((s) => {
              if (s.id !== sessionId) return s;
              const settled = stopStreaming(s);
              const providerFailed =
                turnEvents.providerFailureSeen ||
                isProviderFailureText(lastAssistantTextInTurn(settled));
              const stopped: Session = {
                ...settled,
                turnState: providerFailed ? "failed" : "completed",
                turnStateAt: Date.now(),
                pendingRequest: undefined,
              };
              const restoredAccount = providerFailed
                ? restoreAccountAfterFailedHandoff(
                    stopped,
                    pendingSwitch ?? stopped.accountHandoffRollback,
                  )
                : null;
              const finalized =
                proposalDraft && proposalId
                  ? withOrchestrationProposal(
                      stopped,
                      proposalId,
                      completedProposal && !providerFailed && buildSucceeded
                        ? completedProposal
                        : completeOrchestrationProposal(
                            proposalDraft,
                            turnEvents.nativeProposalText || turnEvents.proposalText,
                            providerFailed || !buildSucceeded
                              ? ((turnEvents.controlOutcomeError ?? controlOutcome.error) ??
                                  "The lead could not finish planning.")
                              : undefined,
                          ),
                    )
                  : intent === "plan" && !turnEvents.nativePlanSeen && !providerFailed
                    ? promoteLastAssistantToPlan(stopped, planEventKey)
                    : stopped;
              const withPlan =
                approvedPlan && intent === "build"
                  ? withPlanStatus(
                      finalized,
                      approvedPlan.id,
                      buildSucceeded && !providerFailed ? "built" : "ready",
                    )
                  : finalized;
              return restoredAccount && !withPlan.busy
                ? {
                    ...withPlan,
                    providerAccountId: restoredAccount.providerAccountId,
                    providerSessionId: restoredAccount.providerSessionId,
                    blocks: restoredAccount.blocks,
                    pendingSwitch: undefined,
                    accountHandoffRollback: undefined,
                  }
                : {
                    ...withPlan,
                    accountHandoffRollback: undefined,
                  };
            }),
          );
          const worktreePath = current.worktreeCwd;
          if (turnEvents.providerFailureSeen && worktreePath) {
            void worktreeDeletedExternally(worktreePath)
              .then((deleted) => {
                if (!deleted || switchingWorktrees.current.has(sessionId))
                  return;
                sessionsRef.current = sessionsRef.current.map((s) =>
                  s.id === sessionId &&
                  !s.busy &&
                  !s.worktreeRemoved &&
                  s.worktreeCwd === worktreePath
                    ? detachSessionWorktree(s, s.cwd, worktreePath)
                    : s,
                );
                setSessions(sessionsRef.current);
              })
              .catch(() => undefined);
          }
          window.setTimeout(() => {
            const finished = sessionsRef.current.find(
              (s) => s.id === sessionId,
            );
            const visible = sessionId === activeSessionIdRef.current;
            if (finished && !isHabitRun(sessionId))
              void announceSessionFinished(finished, visible);
          }, 0);
          notifyReviewChanged(sessionId);
          notifyGitChanged();
          nudgeWorkspace(workCwd);
          nudgeWatchedFiles();
          window.setTimeout(() => nudgeWatchedFiles(), 150);
        }
      })()
        .catch((error: unknown) => {
          controlOutcome = {
            status: "failed",
            text: turnEventRef.current?.controlText ?? "",
            error: error instanceof Error ? error.message : String(error),
          };
          if (turnGen.current.get(sessionId) === gen) {
            enqueueHarnessEvent(sessionId, {
              type: "session.error",
              message:
                (turnEventRef.current?.controlOutcomeError ??
                  controlOutcome.error)!,
            });
            flushHarnessEvents();
            const failedSession = sessionsRef.current.find((s) => s.id === sessionId);
            if (failedSession && !isHabitRun(sessionId)) {
              void announceSessionFinished(
                { ...failedSession, turnState: "failed" },
                sessionId === activeSessionIdRef.current,
              );
            }
            setSessions((prev) =>
              prev.map((session) => {
                if (session.id !== sessionId) return session;
                const stopped = {
                  ...stopStreaming(session),
                  worktreePreparing: undefined,
                  turnState: "failed" as const,
                  turnStateAt: Date.now(),
                  pendingRequest: undefined,
                };
                return proposalId && proposalDraft
                  ? withOrchestrationProposal(
                      stopped,
                      proposalId,
                      completeOrchestrationProposal(
                        proposalDraft,
                        "",
                        (turnEventRef.current?.controlOutcomeError ??
                          controlOutcome.error),
                      ),
                    )
                  : stopped;
              }),
            );
          }
        })
        .finally(() => {
          editedResend?.reject();
          if (editedResend) editedResends.finish(sessionId);
          const settled: ControlOutcome =
            turnGen.current.get(sessionId) !== gen
              ? {
                  status: "cancelled",
                  text: turnEventRef.current?.controlText ?? "",
                }
              : controlOutcome;
          if (telemetryTurnStart !== null) trackTurnOutcome(current.harness, settled.status, performance.now() - telemetryTurnStart);
          if (monoRunId) {
            finishVibeRun(monoRunId, {
              status:
                settled.status === "completed"
                  ? "finished"
                  : settled.status === "cancelled"
                    ? "stopped"
                    : "failed",
            });
          }
          void hookRuntime
            .runTurnAfter({
              cwd: current.worktreeCwd ?? initialWorkCwd,
              sessionId,
              provider: current.harness,
              status: settled.status,
              text: settled.text,
              error: settled.error,
            })
            .catch(() => undefined);
          options?.onSettled?.(settled);
          if (turnStarted) void settleSessionGoal(sessionId, settled.status);
          if (CANVAS_INCLUDED) {
            if (canvasTurnId) {
              const turnId = canvasTurnId;
              void (async () => {
                const { canvasBridgeStop, canvasTurnActivity } = await import(
                  "../../features/canvas/model/canvasApi"
                );
                await canvasBridgeStop(sessionId).catch(() => undefined);
                const cards = await canvasTurnActivity({
                  threadId: sessionId,
                  limit: 20,
                }).catch(() => []);
                const mine = cards.filter((card) => card.turnId === turnId);
                if (!mine.length) return;
                const attach = (session: Session): Session => {
                  let index = -1;
                  for (let i = session.blocks.length - 1; i >= 0; i -= 1) {
                    const block = session.blocks[i];
                    if (block.role === "user" && !block.draft) {
                      index = i;
                      break;
                    }
                  }
                  if (index < 0) return session;
                  return {
                    ...session,
                    blocks: session.blocks.map((block, i) =>
                      i === index ? { ...block, canvasCards: mine } : block,
                    ),
                  };
                };
                sessionsRef.current = sessionsRef.current.map((session) =>
                  session.id === sessionId ? attach(session) : session,
                );
                setSessions(sessionsRef.current);
              })().catch(() => undefined);
            }
          }
        });
      return true;
    },
    [
      applyProjectLocationChange,
      dismissNoticesForContinuedSession,
      enqueueHarnessEvent,
      flushHarnessEvents,
      settleSessionGoal,
    ],
  );
  submitAfterProjectSyncRef.current = submitSession;
  const onSubmit = useCallback(
    (...args: Parameters<Submit>): SubmissionAcceptance => {
      if (workspaceNavigation.isSwitching(args[0])) return false;
      touchSessionInteraction(args[0], "send");
      return submitSession(...args);
    },
    [submitSession],
  );

  const decideMonoBlockRef = useRef<
    (
      monoId: string,
      blockId: string,
      decided: "allow" | "deny" | "cancelled",
    ) => void
  >(() => {});
  const appendToMono = (
    monoId: string,
    block: Block,
    then?: (mono: Session) => void,
    attempt = 0,
  ) => {
    const mono = sessionsRef.current.find((session) => session.id === monoId);
    if (!mono) return;
    if (mono.busy && attempt < 120) {
      window.setTimeout(
        () => appendToMono(monoId, block, then, attempt + 1),
        5_000,
      );
      return;
    }
    const next: Session = { ...mono, blocks: [...mono.blocks, block] };
    sessionsRef.current = sessionsRef.current.map((session) =>
      session.id === monoId ? next : session,
    );
    setSessions(sessionsRef.current);
    persistSession(next);
    then?.(next);
  };
  const decideMonoBlock = (
    monoId: string,
    blockId: string,
    decided: "allow" | "deny" | "cancelled",
  ) => {
    const decide = (session: Session) =>
      session.id === monoId
        ? {
            ...session,
            blocks: session.blocks.map((block) =>
              block.id === blockId && block.approval
                ? { ...block, approval: { ...block.approval, decided } }
                : block,
            ),
          }
        : session;
    sessionsRef.current = sessionsRef.current.map(decide);
    setSessions(sessionsRef.current);
    persistSession(
      sessionsRef.current.find((session) => session.id === monoId),
    );
  };
  decideMonoBlockRef.current = decideMonoBlock;

  useMonoHabits({
    sessions: () => sessionsRef.current,
    open: async (id) => (await ensureOpenSession(id)) ?? undefined,
    add: (session) => {
      sessionsRef.current = [...sessionsRef.current, session];
      setSessions(sessionsRef.current);
    },
    run: (id, prompt) =>
      new Promise((resolve) => {
        void submitWithSettlement({
          submit: (onSettled) =>
            submitSession(id, prompt, [], {
              onSettled,
              coldCacheBypass: true,
            }),
          onSettled: resolve,
          rejectionMessage: "The habit's run could not start.",
        });
      }),
    remove: async (id) => {
      const open = await stopSessionForRemoval(id);
      if (open)
        await Promise.all(
          sessionChildHarnesses(open).map((harness) =>
            forgetHarnessSession(harness, id),
          ),
        );
      await deleteSession(id, []);
      sessionsRef.current = sessionsRef.current.filter(
        (session) => session.id !== id,
      );
      setSessions(sessionsRef.current);
    },
    post: (monoId, habit, text, name, artifacts, launches) =>
      appendToMono(
        monoId,
        {
          id: crypto.randomUUID(),
          role: "assistant",
          text,
          monoHabit: { id: habit.id, name: habit.name, at: Date.now() },
          ...(artifacts?.length ? { artifactCards: artifacts } : {}),
          ...(launches?.length ? { monoSpawnedSessions: launches } : {}),
        },
        (posted) => {
          monoReplies.noteReply(monoId);
          void announceSessionFinished(
            { ...posted, title: name },
            monoId === activeSessionIdRef.current,
          );
        },
      ),
    askApproval: (monoId, habit, runId, block) => {
      const blockId = crypto.randomUUID();
      const requestId = relayApproval({
        monoId,
        runId,
        requestId: block.approval!.requestId,
        blockId,
      });
      appendToMono(monoId, {
        id: blockId,
        role: "approval",
        text: block.text,
        ...(block.tool ? { tool: block.tool } : {}),
        approval: { requestId },
        monoHabit: { id: habit.id, name: habit.name, at: Date.now() },
      });
    },
    endApprovals: (runId) => {
      for (const relay of dropRelays(runId))
        decideMonoBlock(relay.monoId, relay.blockId, "cancelled");
    },
  });

  const automationSessionReservations = useRef(new Set<string>());
  const automationRecoveryRef = useRef<Promise<void> | null>(null);
  return { submitSession, onSubmit, decideMonoBlockRef, automationSessionReservations, automationRecoveryRef };
}

export type useWorkspaceTurnsOutput = ReturnType<typeof useWorkspaceTurns>;
